import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Express, type NextFunction, type Request, type Response } from 'express';
import { config, renderEnvBadgeHtml } from './config.js';
import { injectSocialProofHtml } from './data/testimonials.js';
import { getProvider } from './db/firestore.js';
import { createCompressionMiddleware } from './middleware/compress.js';
import { createAdminRouter } from './routes/admin.js';
import { createAuthApiRouter } from './routes/auth.js';
import { createBillingApiRouter, createStripeWebhookHandler } from './routes/billing.js';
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

const MICROSOFT_GRAPH_PROVIDER_IDS = [
  'outlook_calendar',
  'microsoft_to_do',
  'microsoft_planner',
  'microsoft_teams',
  'onedrive',
  'onenote',
  'outlook_contacts',
  'sharepoint',
] as const;

export interface CreateAppOptions {
  entraAssociatedAppIds?: string[];
  skipFirestoreEntraLookup?: boolean;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();

  // Trust Cloud Run / GCP Load Balancer proxy headers
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  // Baseline security headers
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (config.isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Cloud Run health check (accessible regardless of host or protocol)
  app.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  // Microsoft Entra ID Publisher Verification domain association JSON (must work on root, www, and auth subdomains)
  app.get('/.well-known/microsoft-identity-association.json', async (_req: Request, res: Response) => {
    const appIds = new Set<string>(
      (options.entraAssociatedAppIds ?? config.entraAssociatedAppIds).filter(Boolean),
    );

    if (appIds.size === 0 && !options.skipFirestoreEntraLookup) {
      try {
        const docs = await Promise.race([
          Promise.all(MICROSOFT_GRAPH_PROVIDER_IDS.map((id) => getProvider(id).catch(() => null))),
          new Promise<null[]>((resolve) => setTimeout(() => resolve([]), 2000)),
        ]);
        for (const doc of docs) {
          const cid = doc?.clientId?.trim();
          if (cid && !cid.startsWith('REPLACE_WITH_')) {
            appIds.add(cid);
          }
        }
      } catch {
        // Non-fatal fallback
      }
    }

    if (appIds.size === 0) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json({
        error: 'entra_not_configured',
        message:
          'No Microsoft Entra ID applicationId is configured yet. Set ENTRA_ASSOCIATED_APP_IDS or configure a Microsoft OAuth provider clientId in /admin.',
      });
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json({
      associatedApplications: Array.from(appIds).map((applicationId) => ({ applicationId })),
    });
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

  // Brotli/gzip compression for GET/HEAD text, HTML, CSS, JS, JSON, and SVG responses
  app.use(createCompressionMiddleware());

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

  // Helper to serve static HTML with dynamic homepage social-proof rendering and non-prod env badge injection
  const sendHtmlPage = (res: Response, filePath: string, statusCode = 200): void => {
    const isHomepage = path.basename(filePath) === 'index.html';
    const badgeHtml = renderEnvBadgeHtml(config.appEnv);
    if (!badgeHtml && !isHomepage) {
      res.status(statusCode).sendFile(filePath);
      return;
    }
    try {
      let html = fs.readFileSync(filePath, 'utf8');
      if (isHomepage) {
        html = injectSocialProofHtml(html);
      }
      if (badgeHtml) {
        html = html.replace(
          /(<span class="brand-wordmark-text">helm<\/span>)/g,
          `$1${badgeHtml}`,
        );
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.status(statusCode).type('html').send(html);
    } catch {
      res.status(statusCode).sendFile(filePath);
    }
  };

  // Public marketing landing page, login, pricing, billing return pages, comparisons & 37 integration pages
  const landingRouter = Router();
  landingRouter.use('/integrations', createIntegrationsRouter());
  landingRouter.use('/compare', createCompareRouter());
  landingRouter.get(['/', '/index.html'], (_req: Request, res: Response) => {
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
  landingRouter.get(['/privacy', '/privacy/extension'], (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'privacy.html'));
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
        if (/\.(css|js)$/i.test(filePath)) {
          const versionParam = res.req?.query?.v;
          const isVersioned = typeof versionParam === 'string' && versionParam.length > 0;
          if (config.isProd && isVersioned) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        } else if (/\.html$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (/\.svg$/i.test(filePath) && config.isProd) {
          res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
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
    res.status(404);
    sendHtmlPage(res, path.join(publicDir, 'index.html'), 404);
  });

  return app;
}
