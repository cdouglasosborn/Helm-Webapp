import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Express, type NextFunction, type Request, type Response } from 'express';
import { config, renderEnvBadgeHtml } from './config.js';
import { COMPETITOR_ORDER } from './data/comparisons.js';
import { INTEGRATIONS } from './data/integrations.js';
import { injectSocialProofHtml } from './data/testimonials.js';
import { getProvider } from './db/firestore.js';
import { createCompressionMiddleware } from './middleware/compress.js';
import { createAdminRouter } from './routes/admin.js';
import { createAuthApiRouter } from './routes/auth.js';
import {
  createBillingApiRouter,
  createStripeWebhookHandler,
  type StripeWebhookDependencies,
} from './routes/billing.js';
import { createCloudSyncApiRouter } from './routes/cloudSync.js';
import { createByokAiApiRouter } from './routes/byokAi.js';
import { createCompareRouter } from './routes/compare.js';
import { createContactApiRouter, type ContactRouterDependencies } from './routes/contact.js';
import { createDownloadsRouter } from './routes/downloads.js';
import { createIntegrationsRouter } from './routes/integrations.js';
import { createOAuthRouter } from './routes/oauth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../public');

export const APEX_HOSTNAME = 'helmplanner.com';
export const CANONICAL_WWW_HOSTNAME = 'www.helmplanner.com';
export const CANONICAL_ORIGIN = `https://${CANONICAL_WWW_HOSTNAME}`;
export const STRIPE_WEBHOOK_PATH = '/api/billing/webhook';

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

const PUBLIC_ROBOTS_DISALLOW_RULES = [
  'Disallow: /admin',
  'Disallow: /admin/',
  'Disallow: /api/',
  'Disallow: /app',
  'Disallow: /app/',
  'Disallow: /oauth/',
  'Disallow: /login',
  'Disallow: /billing',
];

const AI_SEARCH_USER_AGENTS = [
  'Google-Extended',
  'OAI-SearchBot',
  'GPTBot',
  'ClaudeBot',
  'PerplexityBot',
];

export function renderPublicRobotsTxt(): string {
  const blocks = [
    ['User-agent: *', 'Allow: /', ...PUBLIC_ROBOTS_DISALLOW_RULES].join('\n'),
    ...AI_SEARCH_USER_AGENTS.map((agent) =>
      [`User-agent: ${agent}`, 'Allow: /', ...PUBLIC_ROBOTS_DISALLOW_RULES].join('\n'),
    ),
  ];

  return `${blocks.join('\n\n')}\n\nSitemap: ${CANONICAL_ORIGIN}/sitemap.xml\n`;
}

export function renderAuthRobotsTxt(): string {
  return 'User-agent: *\nDisallow: /\n';
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function renderSitemapXml(): string {
  const staticPaths = [
    { path: '/', priority: '1.0', changefreq: 'weekly' },
    { path: '/pricing', priority: '0.9', changefreq: 'weekly' },
    { path: '/integrations', priority: '0.9', changefreq: 'weekly' },
    { path: '/compare', priority: '0.8', changefreq: 'weekly' },
    { path: '/contact', priority: '0.6', changefreq: 'monthly' },
    { path: '/support.html', priority: '0.5', changefreq: 'monthly' },
    { path: '/privacy.html', priority: '0.3', changefreq: 'monthly' },
    { path: '/terms.html', priority: '0.3', changefreq: 'monthly' },
  ];

  const integrationPaths = INTEGRATIONS.map((item) => ({
    path: `/integrations/${item.slug}`,
    priority: '0.7',
    changefreq: 'monthly',
  }));

  const comparePaths = COMPETITOR_ORDER.map((slug) => ({
    path: `/compare/${slug}`,
    priority: '0.8',
    changefreq: 'monthly',
  }));

  const allEntries = [...staticPaths, ...comparePaths, ...integrationPaths];
  const urlsXml = allEntries
    .map(
      (entry) =>
        `  <url>\n    <loc>${escapeXml(`${CANONICAL_ORIGIN}${entry.path}`)}</loc>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}\n</urlset>\n`;
}

export interface CreateAppOptions {
  isProd?: boolean;
  entraAssociatedAppIds?: string[];
  skipFirestoreEntraLookup?: boolean;
  webhookDeps?: StripeWebhookDependencies;
  contactDeps?: ContactRouterDependencies;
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
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), usb=()');
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    );
    if (isProd) {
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

  // Prevent indexing of API endpoints across all hosts
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  // Stripe Webhook MUST receive exact raw body bytes before express.json() parses anything
  app.post(
    STRIPE_WEBHOOK_PATH,
    express.raw({ type: 'application/json', limit: '1mb' }),
    createStripeWebhookHandler(options.webhookDeps),
  );

  // Brotli/gzip compression for GET/HEAD text, HTML, CSS, JS, JSON, and SVG responses
  app.use(createCompressionMiddleware());

  // Encrypted Cloud Sync & Backup API (allow larger JSON payload for tasks, calendar blocks, goals, focus/detour stats, settings & integrations)
  app.use('/api/cloud', express.json({ limit: '10mb' }), createCloudSyncApiRouter());

  // Pro-gated server-side BYOK AI proxy (never exposes raw API keys to browser clients)
  app.use('/api/ai/byok', express.json({ limit: '128kb' }), createByokAiApiRouter());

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

  // Public Contact Us form API with hCaptcha verification
  app.use('/api', createContactApiRouter(options.contactDeps));

  // Desktop App Auto-Update Feed (/releases/*), Latest Manifest (/api/releases/latest) & OS Downloads (/downloads/latest/:platform)
  app.use(createDownloadsRouter());

  // OAuth Broker & Admin API router
  const brokerRouter = Router();
  brokerRouter.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  brokerRouter.get('/robots.txt', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).type('text/plain; charset=utf-8').send(renderAuthRobotsTxt());
  });
  brokerRouter.use('/oauth', createOAuthRouter());
  brokerRouter.use('/admin', createAdminRouter());
  brokerRouter.get('/', (_req: Request, res: Response) => {
    res.status(200).json({
      service: 'helm-oauth-broker',
      status: 'ok',
    });
  });

  // Helper to serve static HTML with dynamic homepage social-proof rendering, hCaptcha sitekey, and non-prod env badge injection
  const sendHtmlPage = (res: Response, filePath: string, statusCode = 200): void => {
    const resolvedPath = path.resolve(filePath);
    const isHomepage = resolvedPath === path.join(publicDir, 'index.html');
    const isContactPage = resolvedPath === path.join(publicDir, 'contact.html');
    const badgeHtml = renderEnvBadgeHtml(config.appEnv);
    if (!badgeHtml && !isHomepage && !isContactPage) {
      res.status(statusCode).sendFile(filePath);
      return;
    }
    try {
      let html = fs.readFileSync(filePath, 'utf8');
      if (isHomepage) {
        html = injectSocialProofHtml(html);
      }
      if (isContactPage) {
        const siteKey = options.contactDeps?.hcaptchaSiteKey ?? config.hcaptchaSiteKey;
        html = html.replaceAll('__HCAPTCHA_SITE_KEY__', escapeXml(siteKey));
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
  landingRouter.get('/robots.txt', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).type('text/plain; charset=utf-8').send(renderPublicRobotsTxt());
  });
  landingRouter.get('/sitemap.xml', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).type('application/xml; charset=utf-8').send(renderSitemapXml());
  });
  landingRouter.use('/integrations', createIntegrationsRouter());
  landingRouter.use('/compare', createCompareRouter());
  landingRouter.get(['/', '/index.html'], (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'index.html'));
  });
  landingRouter.get('/login', (_req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    sendHtmlPage(res, path.join(publicDir, 'login.html'));
  });
  landingRouter.get(['/app', '/app/'], (_req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    sendHtmlPage(res, path.join(publicDir, 'app', 'index.html'));
  });
  landingRouter.get('/billing', (_req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    sendHtmlPage(res, path.join(publicDir, 'billing.html'));
  });
  landingRouter.get('/billing/success', (_req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    sendHtmlPage(res, path.join(publicDir, 'billing-success.html'));
  });
  landingRouter.get(['/privacy', '/privacy/extension'], (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'privacy.html'));
  });
  landingRouter.get(['/contact', '/contact.html'], (_req: Request, res: Response) => {
    sendHtmlPage(res, path.join(publicDir, 'contact.html'));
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
        if (
          /(?:login|billing|billing-success)\.html$/i.test(filePath) ||
          path.resolve(filePath) === path.join(publicDir, 'app', 'index.html')
        ) {
          res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        }
        if (/\.(css|js)$/i.test(filePath)) {
          const versionParam = res.req?.query?.v;
          const isVersioned = typeof versionParam === 'string' && versionParam.length > 0;
          const isHashedAppAsset = path.resolve(filePath).startsWith(path.join(publicDir, 'app', 'assets') + path.sep);
          if (isProd && (isVersioned || isHashedAppAsset)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        } else if (/\.html$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (/\.svg$/i.test(filePath) && isProd) {
          res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
        } else if (isProd) {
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
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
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
