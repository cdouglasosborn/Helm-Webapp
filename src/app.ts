import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Express, type NextFunction, type Request, type Response } from 'express';
import { config } from './config.js';
import { createAdminRouter } from './routes/admin.js';
import { createAuthApiRouter } from './routes/auth.js';
import { createBillingApiRouter, createStripeWebhookHandler } from './routes/billing.js';
import { createCloudSyncApiRouter } from './routes/cloudSync.js';
import { createDownloadsRouter } from './routes/downloads.js';
import { createIntegrationsRouter } from './routes/integrations.js';
import { createOAuthRouter } from './routes/oauth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../public');

function isAuthSubdomain(hostname: string): boolean {
  return hostname.toLowerCase().startsWith('auth.');
}

function isDirectServiceHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized.endsWith('.run.app')
  );
}

export function createApp(): Express {
  const app = express();

  // Trust Cloud Run / GCP Load Balancer proxy headers
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  // Baseline security headers
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Cloud Run health check (accessible regardless of host or protocol)
  app.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  // Enforce HTTPS in production behind load balancer / Cloud Run proxy
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (config.isProd && req.header('x-forwarded-proto') === 'http') {
      const host = req.get('host');
      if (host) {
        res.redirect(301, `https://${host}${req.originalUrl}`);
        return;
      }
    }
    next();
  });

  // Stripe Webhook MUST receive exact raw body bytes before express.json() parses anything
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json', limit: '256kb' }),
    createStripeWebhookHandler(),
  );

  // Encrypted Cloud Sync & Backup API (allow larger JSON payload for tasks, calendar blocks, goals, focus/detour stats, settings & integrations)
  app.use('/api/cloud', express.json({ limit: '10mb' }), createCloudSyncApiRouter());

  app.use(express.json({ limit: '64kb' }));

  // Firebase Account Auth & Desktop Handoff API
  app.use('/api/auth', createAuthApiRouter());

  // Billing & Tamper-Resistant License API (accessible from both web and desktop app)
  app.use('/api', createBillingApiRouter());

  // Desktop App Auto-Update Feed (/releases/*), Latest Manifest (/api/releases/latest) & OS Downloads (/downloads/latest/:platform)
  app.use(createDownloadsRouter());

  // OAuth Broker & Admin API router
  const brokerRouter = Router();
  brokerRouter.use('/oauth', createOAuthRouter());
  brokerRouter.use('/admin', createAdminRouter());
  brokerRouter.get('/', (_req: Request, res: Response) => {
    res.status(200).json({
      service: 'helm-oauth-broker',
      status: 'ok',
    });
  });

  // Public marketing landing page, login, pricing, billing return pages & 37 integration pages
  const landingRouter = Router();
  landingRouter.use('/integrations', createIntegrationsRouter());
  landingRouter.get('/login', (_req: Request, res: Response) => {
    res.sendFile(path.join(publicDir, 'login.html'));
  });
  landingRouter.get('/billing', (_req: Request, res: Response) => {
    res.sendFile(path.join(publicDir, 'billing.html'));
  });
  landingRouter.get('/billing/success', (_req: Request, res: Response) => {
    res.sendFile(path.join(publicDir, 'billing-success.html'));
  });
  landingRouter.use(
    express.static(publicDir, {
      extensions: ['html'],
      setHeaders: (res, filePath) => {
        if (/\.(html|css|js)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (config.isProd) {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    }),
  );

  // Host-based routing middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    const hostname = req.hostname ?? '';
    const isAuthHost = isAuthSubdomain(hostname);
    const isDirectBrokerPath =
      isDirectServiceHostname(hostname) &&
      (req.path === '/oauth' ||
        req.path.startsWith('/oauth/') ||
        req.path === '/admin' ||
        req.path.startsWith('/admin/'));

    if (isAuthHost || isDirectBrokerPath) {
      brokerRouter(req, res, next);
      return;
    }

    landingRouter(req, res, next);
  });

  // Fallback 404 handler
  app.use((req: Request, res: Response) => {
    if (
      isAuthSubdomain(req.hostname ?? '') ||
      req.path.startsWith('/oauth') ||
      req.path.startsWith('/admin') ||
      req.path.startsWith('/api')
    ) {
      res.status(404).json({ error: 'not_found', message: 'Route not found.' });
      return;
    }
    res.status(404).sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}
