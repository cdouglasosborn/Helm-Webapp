import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Express, type NextFunction, type Request, type Response } from 'express';
import { config, renderEnvBadgeHtml } from './config.js';
import { createAdminRouter } from './routes/admin.js';
import { createAuthApiRouter } from './routes/auth.js';
import {
  createBillingApiRouter,
  createStripeWebhookHandler,
  type StripeWebhookDependencies,
} from './routes/billing.js';
import { createCloudSyncApiRouter } from './routes/cloudSync.js';
import { createCompareRouter } from './routes/compare.js';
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

export const STRIPE_WEBHOOK_PATH = '/api/billing/webhook';
const APEX_HOSTNAME = 'helmplanner.com';
const CANONICAL_WWW_HOSTNAME = 'www.helmplanner.com';

export function isStripeWebhookPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '');
  return normalized === STRIPE_WEBHOOK_PATH;
}

function isApexHost(hostHeader: string): boolean {
  const hostWithoutPort = hostHeader.trim().toLowerCase().split(':')[0] ?? '';
  return hostWithoutPort === APEX_HOSTNAME;
}

function isHttpForwardedProto(req: Request): boolean {
  const forwardedProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return forwardedProto === 'http';
}

function normalizeRedirectPath(originalUrl: string): string {
  const stripped = originalUrl.replace(/^\/+/, '');
  return `/${stripped}`;
}

export interface CreateAppOptions {
  isProd?: boolean;
  webhookDeps?: StripeWebhookDependencies;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const isProd = options.isProd ?? config.isProd;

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

  // Enforce HTTPS and canonical www.helmplanner.com host in production behind Cloud Run / GCP LB.
  // Bypass redirects for Stripe webhook POST deliveries so 301/302 never drops POST bodies or
  // converts POST to GET (and Stripe treats any 3xx redirect as a failed delivery).
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!isProd) {
      next();
      return;
    }

    if (req.method === 'POST' && isStripeWebhookPath(req.path)) {
      next();
      return;
    }

    const rawHost = req.get('host');
    if (!rawHost) {
      next();
      return;
    }

    const needsHttps = isHttpForwardedProto(req);
    const needsCanonicalWww = isApexHost(rawHost);
    if (!needsHttps && !needsCanonicalWww) {
      next();
      return;
    }

    const targetHost = needsCanonicalWww
      ? rawHost.replace(/^helmplanner\.com/i, CANONICAL_WWW_HOSTNAME)
      : rawHost;
    const isSafeMethod = req.method === 'GET' || req.method === 'HEAD';
    const statusCode = isSafeMethod ? 301 : 308;
    res.redirect(statusCode, `https://${targetHost}${normalizeRedirectPath(req.originalUrl)}`);
  });

  // Stripe Webhook MUST receive exact raw body bytes before express.json() parses anything
  app.post(
    STRIPE_WEBHOOK_PATH,
    express.raw({ type: 'application/json', limit: '1mb' }),
    createStripeWebhookHandler(options.webhookDeps),
  );

  // Encrypted Cloud Sync & Backup API (allow larger JSON payload for tasks, calendar blocks, goals, focus/detour stats, settings & integrations)
  app.use('/api/cloud', express.json({ limit: '10mb' }), createCloudSyncApiRouter());

  const defaultJsonParser = express.json({ limit: '64kb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isStripeWebhookPath(req.path)) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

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

  // Helper to serve static HTML with non-production env badge injected into .brand-lockup logos
  const sendHtmlPage = (res: Response, filePath: string, statusCode = 200): void => {
    const badgeHtml = renderEnvBadgeHtml(config.appEnv);
    if (!badgeHtml) {
      res.status(statusCode).sendFile(filePath);
      return;
    }
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const injected = raw.replace(
        /(<span class="brand-wordmark-text">helm<\/span>)/g,
        `$1${badgeHtml}`,
      );
      res.setHeader('Cache-Control', 'no-cache');
      res.status(statusCode).type('html').send(injected);
    } catch {
      res.status(statusCode).sendFile(filePath);
    }
  };

  // Public marketing landing page, login, pricing, billing return pages, comparisons & 37 integration pages
  const landingRouter = Router();
  landingRouter.use('/integrations', createIntegrationsRouter());
  landingRouter.use('/compare', createCompareRouter());
  landingRouter.get('/', (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'index.html'));
  });
  landingRouter.get('/login', (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'login.html'));
  });
  landingRouter.get('/billing', (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'billing.html'));
  });
  landingRouter.get('/billing/success', (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'billing-success.html'));
  });
  // Inject env badge on any other static HTML pages (pricing, privacy, terms, etc.) when non-prod
  landingRouter.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || config.appEnv === 'production') {
      next();
      return;
    }
    const cleanPath = req.path.replace(/^\/+/, '');
    if (!cleanPath || cleanPath.includes('..')) {
      next();
      return;
    }
    const candidates = cleanPath.endsWith('.html')
      ? [path.join(publicDir, cleanPath)]
      : [path.join(publicDir, `${cleanPath}.html`)];
    for (const candidate of candidates) {
      if (candidate.startsWith(publicDir + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        sendHtmlPage(res, candidate);
        return;
      }
    }
    next();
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
