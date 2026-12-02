import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, describe, it } from 'node:test';
import express, { type NextFunction, type Response } from 'express';
import type Stripe from 'stripe';
import { createApp } from '../app.js';
import { buildAppConfig } from '../config.js';
import { COMPETITOR_ORDER } from '../data/comparisons.js';
import { INTEGRATIONS } from '../data/integrations.js';
import type { AuthenticatedRequest } from '../middleware/requireAuth.js';
import { createBillingApiRouter } from '../routes/billing.js';
import type { LicenseDocument } from '../types.js';

interface RawHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function sendHttpRequest(
  port: number,
  method: string,
  reqPath: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<RawHttpResponse> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
    const reqHeaders: Record<string, string | number> = { ...headers };
    if (payload) {
      reqHeaders['content-type'] = 'application/json';
      reqHeaders['content-length'] = payload.length;
    }

    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers: reqHeaders },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('APO-41 Crawler/AI-Search Visibility & Canonical Redirects', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (!server) continue;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  async function startApp(isProd: boolean): Promise<number> {
    const server = createApp({ isProd }).listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    return addr.port;
  }

  it('redirects http://helmplanner.com and https://helmplanner.com to https://www.helmplanner.com in a single 301 hop', async () => {
    const port = await startApp(true);

    const httpApex = await sendHttpRequest(port, 'GET', '/pricing?currency=GBP', {
      host: 'helmplanner.com',
      'x-forwarded-proto': 'http',
    });
    assert.equal(httpApex.statusCode, 301);
    assert.equal(httpApex.headers.location, 'https://www.helmplanner.com/pricing?currency=GBP');

    const httpsApex = await sendHttpRequest(port, 'GET', '/integrations/linear', {
      host: 'helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(httpsApex.statusCode, 301);
    assert.equal(httpsApex.headers.location, 'https://www.helmplanner.com/integrations/linear');

    // Multi-value x-forwarded-proto header behind chained proxies
    const httpWww = await sendHttpRequest(port, 'GET', '/', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'http, https',
    });
    assert.equal(httpWww.statusCode, 301);
    assert.equal(httpWww.headers.location, 'https://www.helmplanner.com/');

    // Prevents protocol-relative open redirect (//evil.com)
    const openRedirectAttempt = await sendHttpRequest(port, 'GET', '//evil.com/phish', {
      host: 'helmplanner.com',
      'x-forwarded-proto': 'http',
    });
    assert.equal(openRedirectAttempt.statusCode, 301);
    assert.equal(openRedirectAttempt.headers.location, 'https://www.helmplanner.com/evil.com/phish');

    // Preserves non-GET method via 308 and bypasses Stripe webhook POST deliveries completely
    const postWebhook = await sendHttpRequest(
      port,
      'POST',
      '/api/billing/webhook',
      {
        host: 'helmplanner.com',
        'x-forwarded-proto': 'http',
      },
      { id: 'evt_test' },
    );
    assert.notEqual(postWebhook.statusCode, 301);
    assert.notEqual(postWebhook.statusCode, 302);
    assert.notEqual(postWebhook.statusCode, 308);
  });

  it('serves clean robots.txt allowing AI search crawlers on www and disallowing everything on auth.*', async () => {
    const port = await startApp(true);

    const wwwRobots = await sendHttpRequest(port, 'GET', '/robots.txt', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(wwwRobots.statusCode, 200);
    assert.match(String(wwwRobots.headers['content-type'] ?? ''), /^text\/plain/i);
    assert.match(wwwRobots.body, /User-agent:\s*\*\nAllow:\s*\//);
    assert.match(wwwRobots.body, /User-agent:\s*Google-Extended\nAllow:\s*\//);
    assert.match(wwwRobots.body, /User-agent:\s*OAI-SearchBot\nAllow:\s*\//);
    assert.match(wwwRobots.body, /User-agent:\s*GPTBot\nAllow:\s*\//);
    assert.match(wwwRobots.body, /User-agent:\s*ClaudeBot\nAllow:\s*\//);
    assert.match(wwwRobots.body, /User-agent:\s*PerplexityBot\nAllow:\s*\//);
    assert.match(wwwRobots.body, /Disallow:\s*\/admin/);
    assert.match(wwwRobots.body, /Disallow:\s*\/api\//);
    assert.match(wwwRobots.body, /Disallow:\s*\/oauth\//);
    assert.match(wwwRobots.body, /Sitemap:\s*https:\/\/www\.helmplanner\.com\/sitemap\.xml/);
    assert.equal(wwwRobots.headers['x-robots-tag'], undefined);

    const authRobots = await sendHttpRequest(port, 'GET', '/robots.txt', {
      host: 'auth.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(authRobots.statusCode, 200);
    assert.match(String(authRobots.headers['content-type'] ?? ''), /^text\/plain/i);
    assert.equal(authRobots.body, 'User-agent: *\nDisallow: /\n');
    assert.equal(authRobots.headers['x-robots-tag'], 'noindex, nofollow');
  });

  it('serves valid XML sitemap with canonical marketing, pricing, 37 integration, and 5 compare URLs', async () => {
    const port = await startApp(true);

    const sitemap = await sendHttpRequest(port, 'GET', '/sitemap.xml', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(sitemap.statusCode, 200);
    assert.match(String(sitemap.headers['content-type'] ?? ''), /^application\/xml/i);
    assert.match(sitemap.body, /<loc>https:\/\/www\.helmplanner\.com\/<\/loc>/);
    assert.match(sitemap.body, /<loc>https:\/\/www\.helmplanner\.com\/pricing<\/loc>/);
    assert.match(sitemap.body, /<loc>https:\/\/www\.helmplanner\.com\/integrations<\/loc>/);
    assert.match(sitemap.body, /<loc>https:\/\/www\.helmplanner\.com\/compare<\/loc>/);
    assert.match(sitemap.body, /<loc>https:\/\/www\.helmplanner\.com\/privacy\.html<\/loc>/);
    assert.match(sitemap.body, /<loc>https:\/\/www\.helmplanner\.com\/terms\.html<\/loc>/);

    for (const item of INTEGRATIONS) {
      assert.ok(
        sitemap.body.includes(`<loc>https://www.helmplanner.com/integrations/${item.slug}</loc>`),
        `Missing integration slug in sitemap: ${item.slug}`,
      );
    }
    for (const slug of COMPETITOR_ORDER) {
      assert.ok(
        sitemap.body.includes(`<loc>https://www.helmplanner.com/compare/${slug}</loc>`),
        `Missing compare slug in sitemap: ${slug}`,
      );
    }

    // Must never list private/auth/admin/api routes
    assert.doesNotMatch(sitemap.body, /\/admin|\/api\/|\/oauth\/|\/login|\/billing/);
  });

  it('keeps public pages indexable with canonical tags and marks private/API/404 routes noindex', async () => {
    const port = await startApp(true);

    const publicPages = [
      { path: '/', canonical: 'https://www.helmplanner.com/' },
      { path: '/pricing', canonical: 'https://www.helmplanner.com/pricing' },
      { path: '/integrations', canonical: 'https://www.helmplanner.com/integrations' },
      { path: '/integrations/linear', canonical: 'https://www.helmplanner.com/integrations/linear' },
      { path: '/compare', canonical: 'https://www.helmplanner.com/compare' },
      { path: '/compare/sunsama', canonical: 'https://www.helmplanner.com/compare/sunsama' },
      { path: '/privacy.html', canonical: 'https://www.helmplanner.com/privacy.html' },
      { path: '/terms.html', canonical: 'https://www.helmplanner.com/terms.html' },
    ];

    for (const page of publicPages) {
      const res = await sendHttpRequest(port, 'GET', page.path, {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
        'user-agent': 'Google-Extended',
      });
      assert.equal(res.statusCode, 200, `Expected 200 on ${page.path}`);
      assert.equal(res.headers['x-robots-tag'], undefined, `Unexpected X-Robots-Tag on ${page.path}`);
      assert.match(res.body, /<meta\s+name="robots"\s+content="index, follow"\s*\/>/);
      assert.ok(
        res.body.includes(`<link rel="canonical" href="${page.canonical}" />`),
        `Expected canonical ${page.canonical} on ${page.path}`,
      );
      assert.doesNotMatch(res.body, /support@helm\.app/i, `Stale support@helm.app email on ${page.path}`);
      assert.doesNotMatch(res.body, /\$144\/year/i, `Stale $144/year pricing on ${page.path}`);
      assert.doesNotMatch(
        res.body,
        /3 (?:connected )?apps.*2-way sync/i,
        `Stale 3-apps free copy on ${page.path}`,
      );
    }

    const privatePages = ['/login', '/billing', '/billing/success'];
    for (const pagePath of privatePages) {
      const res = await sendHttpRequest(port, 'GET', pagePath, {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
      });
      assert.equal(res.statusCode, 200, `Expected 200 on ${pagePath}`);
      assert.equal(res.headers['x-robots-tag'], 'noindex, nofollow', `Missing X-Robots-Tag on ${pagePath}`);
      assert.match(res.body, /<meta\s+name="robots"\s+content="noindex, nofollow"\s*\/>/);
    }

    // API responses carry X-Robots-Tag: noindex, nofollow
    const apiRes = await sendHttpRequest(port, 'GET', '/api/billing/pricing', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(apiRes.statusCode, 200);
    assert.equal(apiRes.headers['x-robots-tag'], 'noindex, nofollow');

    // Unknown public routes return 404 with X-Robots-Tag: noindex, nofollow
    const notFoundRes = await sendHttpRequest(port, 'GET', '/does-not-exist-404', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(notFoundRes.statusCode, 404);
    assert.equal(notFoundRes.headers['x-robots-tag'], 'noindex, nofollow');
  });
});

describe('APO-41 Zero-Trap Billing Verification', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (!server) continue;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  function buildTestConfig() {
    return buildAppConfig({
      NODE_ENV: 'test',
      APP_BASE_URL: 'https://www.helmplanner.com',
      STRIPE_SECRET_KEY: 'sk_test_fake',
      STRIPE_PRICE_PRO_USD_MONTHLY: 'price_usd_monthly',
      STRIPE_PRICE_PRO_USD_ANNUAL: 'price_usd_annual',
      STRIPE_PRICE_PRO_USD_FOUNDING: 'price_usd_founding',
      TRIAL_DAYS: '30',
    });
  }

  it('starts 30-day Pro trial via Stripe Checkout with zero credit card required (payment_method_collection=if_required)', async () => {
    const capturedCheckoutParams: Stripe.Checkout.SessionCreateParams[] = [];
    const fakeStripe = {
      checkout: {
        sessions: {
          create: async (params: Stripe.Checkout.SessionCreateParams) => {
            capturedCheckoutParams.push(params);
            return {
              id: 'cs_test_123',
              url: 'https://checkout.stripe.com/c/pay/cs_test_123',
              client_secret: null,
            };
          },
        },
      },
    } as unknown as Stripe;

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createBillingApiRouter(buildTestConfig(), {
        stripeClient: fakeStripe,
        optionalAuthMiddleware: async (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
          next();
        },
      }),
    );

    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');

    // Default checkout (includeTrial: true) must NOT force card collection up front
    const trialRes = await sendHttpRequest(
      addr.port,
      'POST',
      '/api/billing/checkout',
      {},
      { interval: 'annual', currency: 'USD', email: 'trial@example.com' },
    );
    assert.equal(trialRes.statusCode, 200);
    assert.equal(capturedCheckoutParams.length, 1);
    const trialParams = capturedCheckoutParams[0]!;
    assert.equal(trialParams.payment_method_collection, 'if_required');
    assert.equal(trialParams.subscription_data?.trial_period_days, 30);
    assert.equal(
      trialParams.subscription_data?.trial_settings?.end_behavior?.missing_payment_method,
      'cancel',
    );

    // Explicit includeTrial: false skips trial and collects payment normally
    const paidNowRes = await sendHttpRequest(
      addr.port,
      'POST',
      '/api/billing/checkout',
      {},
      { interval: 'monthly', currency: 'USD', includeTrial: false, email: 'paid@example.com' },
    );
    assert.equal(paidNowRes.statusCode, 200);
    assert.equal(capturedCheckoutParams.length, 2);
    const paidParams = capturedCheckoutParams[1]!;
    assert.equal(paidParams.payment_method_collection, undefined);
    assert.equal(paidParams.subscription_data?.trial_period_days, undefined);
  });

  it('opens direct 1-click Stripe Billing Portal subscription_cancel flow with zero retention loops', async () => {
    const capturedPortalParams: Stripe.BillingPortal.SessionCreateParams[] = [];
    const fakeStripe = {
      billingPortal: {
        sessions: {
          create: async (params: Stripe.BillingPortal.SessionCreateParams) => {
            capturedPortalParams.push(params);
            return {
              id: 'bps_test_cancel',
              url: 'https://billing.stripe.com/p/session/test_cancel',
            };
          },
        },
      },
    } as unknown as Stripe;

    const activeLicense: LicenseDocument = {
      licenseKey: 'HELM-TEST-CANCEL-1234',
      userId: 'uid_pro_1',
      email: 'pro@example.com',
      plan: 'pro_annual',
      status: 'active',
      stripeCustomerId: 'cus_test_123',
      stripeSubscriptionId: 'sub_test_456',
      stripeCheckoutSessionId: null,
      currentPeriodEnd: '2027-12-01T00:00:00.000Z',
      trialEndsAt: null,
      maxDevices: 5,
      devices: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createBillingApiRouter(buildTestConfig(), {
        stripeClient: fakeStripe,
        optionalAuthMiddleware: async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
          req.authUser = {
            uid: 'uid_pro_1',
            email: 'pro@example.com',
            displayName: 'Pro User',
            photoURL: null,
            provider: 'google.com',
            cloudSyncEnabled: true,
            cloudBackupUpdatedAt: null,
            licenseKey: 'HELM-TEST-CANCEL-1234',
            stripeCustomerId: 'cus_test_123',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          };
          next();
        },
        getLicenseByUserId: async () => activeLicense,
      }),
    );

    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');

    const res = await sendHttpRequest(
      addr.port,
      'POST',
      '/api/billing/portal',
      {},
      { flow: 'subscription_cancel', returnPath: '/billing' },
    );
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body) as { url: string };
    assert.equal(body.url, 'https://billing.stripe.com/p/session/test_cancel');
    assert.equal(capturedPortalParams.length, 1);

    const portalArgs = capturedPortalParams[0]!;
    assert.equal(portalArgs.customer, 'cus_test_123');
    assert.equal(portalArgs.return_url, 'https://www.helmplanner.com/billing');
    assert.equal(portalArgs.flow_data?.type, 'subscription_cancel');
    assert.equal(portalArgs.flow_data?.subscription_cancel?.subscription, 'sub_test_456');
    assert.equal(portalArgs.flow_data?.subscription_cancel?.retention, undefined);
  });

  it('verifies public billing & login pages expose 1-click cancel button and consistent APO-44 pricing', async () => {
    const server = createApp({ isProd: false }).listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');

    const billingRes = await sendHttpRequest(addr.port, 'GET', '/billing');
    assert.equal(billingRes.statusCode, 200);
    assert.match(billingRes.body, /id="pro-cancel-sub-btn"/);
    assert.match(billingRes.body, /openBillingPortal\('subscription_cancel'/);
    assert.match(billingRes.body, /No credit card required/i);

    const loginRes = await sendHttpRequest(addr.port, 'GET', '/login');
    assert.equal(loginRes.statusCode, 200);
    assert.match(loginRes.body, /id="cancel-subscription-btn"/);
    assert.match(loginRes.body, /openBillingPortal\('subscription_cancel'/);
    assert.doesNotMatch(loginRes.body, /Billed \$144\/year/i);
    assert.match(loginRes.body, /Billed \$108\/year/i);

    const pricingCatalogRes = await sendHttpRequest(addr.port, 'GET', '/api/billing/pricing');
    assert.equal(pricingCatalogRes.statusCode, 200);
    const catalog = JSON.parse(pricingCatalogRes.body) as { trialDays: number; trialRequiresCard: boolean };
    assert.equal(catalog.trialDays, 30);
    assert.equal(catalog.trialRequiresCard, false);

    const siteJsRes = await sendHttpRequest(addr.port, 'GET', '/site.js');
    assert.equal(siteJsRes.statusCode, 200);
    assert.doesNotMatch(siteJsRes.body, /\$12\/mo billed annually/);
    assert.doesNotMatch(siteJsRes.body, /up to 3 integrations with 2-way sync/i);
    assert.match(siteJsRes.body, /\$9\/mo billed annually/);
  });
});
