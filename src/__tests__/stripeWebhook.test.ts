import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, describe, it } from 'node:test';
import Stripe from 'stripe';
import { createApp, STRIPE_WEBHOOK_PATH, type CreateAppOptions } from '../app.js';
import type { StripeWebhookDependencies } from '../routes/billing.js';
import type { LicenseDocument } from '../types.js';

const TEST_WEBHOOK_SECRET = 'whsec_test_helm_webhook_signing_secret_0123456789abcdef';
const TEST_STRIPE_KEY = 'sk_test_helm_unit_test_key_0123456789';

interface HttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function sendRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
  },
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const payload =
      options.body === undefined
        ? undefined
        : Buffer.isBuffer(options.body)
          ? options.body
          : Buffer.from(options.body, 'utf8');

    const headers: Record<string, string | number> = {
      ...(options.headers ?? {}),
    };
    if (payload !== undefined && headers['content-length'] === undefined) {
      headers['content-length'] = payload.length;
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path,
        method: options.method,
        headers,
      },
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
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

function signPayload(payload: string, secret: string = TEST_WEBHOOK_SECRET): string {
  return Stripe.webhooks.generateTestHeaderString({
    payload,
    secret,
  });
}

function makeFakeLicense(overrides: Partial<LicenseDocument> = {}): LicenseDocument {
  const now = new Date().toISOString();
  return {
    licenseKey: 'HELM-TEST-1234-ABCD',
    userId: 'uid_test_1',
    email: 'customer@example.com',
    plan: 'pro_annual',
    status: 'active',
    stripeCustomerId: 'cus_test_123',
    stripeSubscriptionId: 'sub_test_123',
    stripeCheckoutSessionId: 'cs_test_123',
    currentPeriodEnd: '2027-12-01T00:00:00.000Z',
    trialEndsAt: null,
    promoCode: null,
    promoExpiresAt: null,
    maxDevices: 5,
    devices: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

let activeServers: http.Server[] = [];

async function startTestApp(options: CreateAppOptions = {}): Promise<{ port: number; server: http.Server }> {
  const app = createApp(options);
  const server = http.createServer(app);
  activeServers.push(server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port for test server.');
  }

  return { port: address.port, server };
}

afterEach(async () => {
  const toClose = activeServers;
  activeServers = [];
  await Promise.all(
    toClose.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

describe('Stripe webhook Express middleware & delivery handling (APO-53)', () => {
  it('preserves exact unmodified raw Buffer bytes through Express 5 middleware before express.json()', async () => {
    const stripe = new Stripe(TEST_STRIPE_KEY);
    const originalConstructEvent = stripe.webhooks.constructEvent.bind(stripe.webhooks);
    let capturedPayload: unknown = null;

    stripe.webhooks.constructEvent = ((payload: string | Buffer, header: string | Buffer | string[], secret: string) => {
      capturedPayload = payload;
      return originalConstructEvent(payload, header, secret);
    }) as typeof stripe.webhooks.constructEvent;

    // Deliberately non-canonical formatting (extra spaces & newlines) that JSON.stringify(JSON.parse()) would alter
    const rawJson = '{\n  "id": "evt_raw_buffer_1",\n  "object": "event",\n  "type":   "payout.paid",\n  "data": { "object": { "id": "po_raw_1" } }\n}';
    const signature = signPayload(rawJson);

    const { port } = await startTestApp({
      isProd: false,
      webhookDeps: {
        getStripe: () => stripe,
        webhookSecret: TEST_WEBHOOK_SECRET,
      },
    });

    const res = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'stripe-signature': signature,
      },
      body: rawJson,
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { received: true });
    assert.equal(Buffer.isBuffer(capturedPayload), true, 'req.body must reach constructEvent as a Buffer');
    assert.equal(
      (capturedPayload as Buffer).equals(Buffer.from(rawJson, 'utf8')),
      true,
      'Raw Buffer bytes must match the exact incoming HTTP payload byte-for-byte',
    );
  });

  it('keeps express.json() working on non-webhook API routes', async () => {
    const { port } = await startTestApp({ isProd: false });

    const res = await sendRequest(port, {
      method: 'POST',
      path: '/api/billing/promo/validate',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code: '' }),
    });

    assert.equal(res.statusCode, 400);
    const body = JSON.parse(res.body) as { error: string };
    assert.equal(body.error, 'invalid_request');
  });

  it('verifies valid signature and processes checkout.session.completed idempotently', async () => {
    const stripe = new Stripe(TEST_STRIPE_KEY);
    const upserts: Array<Parameters<NonNullable<StripeWebhookDependencies['upsertStripeLicense']>>[0]> = [];
    const linkedUsers: Array<{ uid: string; licenseKey?: string | null; stripeCustomerId?: string | null }> = [];
    const promoRedemptions: Array<{ code: string; checkoutSessionId: string; email: string }> = [];

    const periodEndSec = Math.floor(new Date('2027-12-01T00:00:00.000Z').getTime() / 1000);
    const trialEndSec = Math.floor(new Date('2026-12-31T00:00:00.000Z').getTime() / 1000);

    stripe.subscriptions.retrieve = (async () =>
      ({
        id: 'sub_live_101',
        status: 'trialing',
        trial_end: trialEndSec,
        items: {
          data: [
            {
              current_period_end: periodEndSec,
              price: { recurring: { interval: 'year' } },
            },
          ],
        },
      }) as unknown as Stripe.Response<Stripe.Subscription>) as typeof stripe.subscriptions.retrieve;

    const { port } = await startTestApp({
      isProd: true,
      webhookDeps: {
        getStripe: () => stripe,
        webhookSecret: TEST_WEBHOOK_SECRET,
        upsertStripeLicense: async (input) => {
          upserts.push(input);
          return makeFakeLicense({
            email: input.email,
            userId: input.userId ?? null,
            plan: input.plan ?? 'pro_annual',
            status: input.status,
            stripeCustomerId: input.stripeCustomerId,
            stripeSubscriptionId: input.stripeSubscriptionId,
            stripeCheckoutSessionId: input.stripeCheckoutSessionId,
          });
        },
        updateUserLicenseLink: async (uid, data) => {
          linkedUsers.push({ uid, ...data });
        },
        recordStripePromoRedemption: async (input) => {
          promoRedemptions.push(input);
        },
      },
    });

    const payload = JSON.stringify({
      id: 'evt_checkout_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_live_101',
          customer: 'cus_live_101',
          subscription: 'sub_live_101',
          customer_details: { email: 'pro.user@example.com' },
          metadata: {
            interval: 'annual',
            userId: 'uid_abc_123',
            promoCode: 'LAUNCH20',
          },
        },
      },
    });

    const signature = signPayload(payload);

    // Deliver twice to verify idempotent HTTP 200 handling
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await sendRequest(port, {
        method: 'POST',
        path: STRIPE_WEBHOOK_PATH,
        headers: {
          host: 'www.helmplanner.com',
          'x-forwarded-proto': 'https',
          'content-type': 'application/json',
          'stripe-signature': signature,
        },
        body: payload,
      });

      assert.equal(res.statusCode, 200);
      assert.deepEqual(JSON.parse(res.body), { received: true });
    }

    assert.equal(upserts.length, 2);
    assert.equal(upserts[0]?.email, 'pro.user@example.com');
    assert.equal(upserts[0]?.userId, 'uid_abc_123');
    assert.equal(upserts[0]?.plan, 'pro_annual');
    assert.equal(upserts[0]?.status, 'trialing');
    assert.equal(upserts[0]?.stripeCustomerId, 'cus_live_101');
    assert.equal(upserts[0]?.stripeSubscriptionId, 'sub_live_101');
    assert.equal(upserts[0]?.stripeCheckoutSessionId, 'cs_live_101');
    assert.equal(upserts[0]?.promoCode, 'LAUNCH20');
    assert.equal(upserts[0]?.currentPeriodEnd, '2027-12-01T00:00:00.000Z');
    assert.equal(upserts[0]?.trialEndsAt, '2026-12-31T00:00:00.000Z');
    assert.equal(linkedUsers.length, 2);
    assert.equal(promoRedemptions.length, 2);
  });

  it('processes customer.subscription.updated (including legacy current_period_end) and invoice.payment_failed', async () => {
    const stripe = new Stripe(TEST_STRIPE_KEY);
    const upserts: Array<Parameters<NonNullable<StripeWebhookDependencies['upsertStripeLicense']>>[0]> = [];

    stripe.customers.retrieve = (async () =>
      ({
        id: 'cus_sub_202',
        deleted: false,
        email: 'monthly.user@example.com',
      }) as unknown as Stripe.Response<Stripe.Customer>) as typeof stripe.customers.retrieve;

    const { port } = await startTestApp({
      isProd: true,
      webhookDeps: {
        getStripe: () => stripe,
        webhookSecret: TEST_WEBHOOK_SECRET,
        upsertStripeLicense: async (input) => {
          upserts.push(input);
          return makeFakeLicense();
        },
        updateUserLicenseLink: async () => {},
      },
    });

    const legacyEndSec = Math.floor(new Date('2027-01-15T00:00:00.000Z').getTime() / 1000);
    const subPayload = JSON.stringify({
      id: 'evt_sub_updated_1',
      object: 'event',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_monthly_202',
          customer: 'cus_sub_202',
          status: 'active',
          current_period_end: legacyEndSec,
          trial_end: null,
          metadata: { userId: 'uid_monthly_202' },
          items: {
            data: [{ price: { recurring: { interval: 'month' } } }],
          },
        },
      },
    });

    const subRes = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        'stripe-signature': signPayload(subPayload),
      },
      body: subPayload,
    });

    assert.equal(subRes.statusCode, 200);
    assert.deepEqual(JSON.parse(subRes.body), { received: true });
    assert.equal(upserts[0]?.plan, 'pro_monthly');
    assert.equal(upserts[0]?.status, 'active');
    assert.equal(upserts[0]?.currentPeriodEnd, '2027-01-15T00:00:00.000Z');

    const invoicePayload = JSON.stringify({
      id: 'evt_inv_failed_1',
      object: 'event',
      type: 'invoice.payment_failed',
      data: {
        object: {
          id: 'in_failed_1',
          customer: 'cus_sub_202',
          customer_email: 'monthly.user@example.com',
          parent: {
            subscription_details: {
              subscription: 'sub_monthly_202',
            },
          },
        },
      },
    });

    const invRes = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        'stripe-signature': signPayload(invoicePayload),
      },
      body: invoicePayload,
    });

    assert.equal(invRes.statusCode, 200);
    assert.deepEqual(JSON.parse(invRes.body), { received: true });
    assert.equal(upserts.length, 2);
    assert.equal(upserts[1]?.status, 'past_due');
    assert.equal(upserts[1]?.stripeSubscriptionId, 'sub_monthly_202');
    // Preserves existing plan & period instead of clobbering them on payment failure
    assert.equal(upserts[1]?.plan, undefined);
    assert.equal(upserts[1]?.currentPeriodEnd, undefined);
  });

  it('returns HTTP 400 on missing or invalid stripe-signature without leaking secrets or raw headers in response or logs', async () => {
    const stripe = new Stripe(TEST_STRIPE_KEY);
    const errorLogs: string[] = [];

    const { port } = await startTestApp({
      isProd: true,
      webhookDeps: {
        getStripe: () => stripe,
        webhookSecret: TEST_WEBHOOK_SECRET,
        logger: {
          error: (...args: unknown[]) => errorLogs.push(args.map(String).join(' ')),
          warn: () => {},
        },
      },
    });

    const payload = JSON.stringify({
      id: 'evt_bad_sig_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { customer_email: 'sensitive-pii@example.com' } },
    });

    // 1. Missing stripe-signature header
    const missingSigRes = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
      },
      body: payload,
    });
    assert.equal(missingSigRes.statusCode, 400);
    assert.equal(missingSigRes.body.includes(TEST_WEBHOOK_SECRET), false);

    // 2. Invalid stripe-signature header
    const fakeSigValue = 'deadbeefcafebabe0123456789abcdef0123456789abcdef0123456789abcdef';
    const invalidSigRes = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        'stripe-signature': `t=1700000000,v1=${fakeSigValue}`,
      },
      body: payload,
    });
    assert.equal(invalidSigRes.statusCode, 400);
    const invalidBody = JSON.parse(invalidSigRes.body) as { error: string; message: string };
    assert.equal(invalidBody.error, 'invalid_signature');
    assert.equal(invalidSigRes.body.includes(TEST_WEBHOOK_SECRET), false);
    assert.equal(invalidSigRes.body.includes(fakeSigValue), false);

    // Verify logs do NOT leak the webhook secret, raw signature hex, or customer PII payload
    const joinedLogs = errorLogs.join('\n');
    assert.ok(joinedLogs.length > 0, 'Expected sanitized signature failure log');
    assert.equal(joinedLogs.includes(TEST_WEBHOOK_SECRET), false, 'Logs must never contain STRIPE_WEBHOOK_SECRET');
    assert.equal(joinedLogs.includes(fakeSigValue), false, 'Logs must never contain raw stripe-signature');
    assert.equal(joinedLogs.includes('sensitive-pii@example.com'), false, 'Logs must never dump raw webhook payload');

    // 3. Valid signature for one body, tampered body sent
    const tamperedRes = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        'stripe-signature': signPayload(payload),
      },
      body: `${payload} `,
    });
    assert.equal(tamperedRes.statusCode, 400);

    // 4. Empty body with stripe-signature header
    const emptyRes = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        'stripe-signature': signPayload(payload),
      },
      body: '',
    });
    assert.equal(emptyRes.statusCode, 400);
  });

  it('returns HTTP 200 cleanly for valid, signature-verified unhandled Stripe event types (e.g., payout.paid)', async () => {
    const stripe = new Stripe(TEST_STRIPE_KEY);
    let upsertCalled = false;

    const { port } = await startTestApp({
      isProd: true,
      webhookDeps: {
        getStripe: () => stripe,
        webhookSecret: TEST_WEBHOOK_SECRET,
        upsertStripeLicense: async () => {
          upsertCalled = true;
          return makeFakeLicense();
        },
      },
    });

    for (const eventType of ['payout.paid', 'charge.succeeded', 'customer.created']) {
      const payload = JSON.stringify({
        id: `evt_unhandled_${eventType.replace('.', '_')}`,
        object: 'event',
        type: eventType,
        data: { object: { id: 'obj_123' } },
      });

      const res = await sendRequest(port, {
        method: 'POST',
        path: STRIPE_WEBHOOK_PATH,
        headers: {
          host: 'www.helmplanner.com',
          'x-forwarded-proto': 'https',
          'content-type': 'application/json',
          'stripe-signature': signPayload(payload),
        },
        body: payload,
      });

      assert.equal(res.statusCode, 200, `${eventType} should return HTTP 200`);
      assert.deepEqual(JSON.parse(res.body), { received: true });
    }

    assert.equal(upsertCalled, false, 'Unhandled Stripe events must not mutate licenses');
  });

  it('does not redirect POST webhook deliveries on apex helmplanner.com while redirecting GET apex/HTTP requests to https://www.helmplanner.com', async () => {
    const stripe = new Stripe(TEST_STRIPE_KEY);
    const { port } = await startTestApp({
      isProd: true,
      webhookDeps: {
        getStripe: () => stripe,
        webhookSecret: TEST_WEBHOOK_SECRET,
      },
    });

    const payload = JSON.stringify({
      id: 'evt_apex_host_1',
      object: 'event',
      type: 'payout.paid',
      data: { object: { id: 'po_apex_1' } },
    });
    const signature = signPayload(payload);

    // 1. POST webhook to apex domain over HTTPS must NOT redirect (Stripe fails on 3xx)
    const apexHttpsPost = await sendRequest(port, {
      method: 'POST',
      path: STRIPE_WEBHOOK_PATH,
      headers: {
        host: 'helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        'stripe-signature': signature,
      },
      body: payload,
    });
    assert.equal(apexHttpsPost.statusCode, 200);
    assert.equal(apexHttpsPost.headers.location, undefined);
    assert.deepEqual(JSON.parse(apexHttpsPost.body), { received: true });

    // 2. POST webhook to apex domain with trailing slash & x-forwarded-proto: http must NOT 301/302
    const apexHttpPost = await sendRequest(port, {
      method: 'POST',
      path: `${STRIPE_WEBHOOK_PATH}/`,
      headers: {
        host: 'helmplanner.com',
        'x-forwarded-proto': 'http',
        'content-type': 'application/json',
        'stripe-signature': signature,
      },
      body: payload,
    });
    assert.equal(apexHttpPost.statusCode, 200);
    assert.equal(apexHttpPost.headers.location, undefined);
    assert.deepEqual(JSON.parse(apexHttpPost.body), { received: true });

    // 3. GET to apex helmplanner.com redirects 301 -> https://www.helmplanner.com
    const apexGet = await sendRequest(port, {
      method: 'GET',
      path: '/pricing?plan=annual',
      headers: {
        host: 'helmplanner.com',
        'x-forwarded-proto': 'https',
      },
    });
    assert.equal(apexGet.statusCode, 301);
    assert.equal(apexGet.headers.location, 'https://www.helmplanner.com/pricing?plan=annual');

    // 4. GET to http://www.helmplanner.com redirects 301 -> https://www.helmplanner.com
    const wwwHttpGet = await sendRequest(port, {
      method: 'GET',
      path: '/billing',
      headers: {
        host: 'www.helmplanner.com',
        'x-forwarded-proto': 'http',
      },
    });
    assert.equal(wwwHttpGet.statusCode, 301);
    assert.equal(wwwHttpGet.headers.location, 'https://www.helmplanner.com/billing');

    // 5. GET to http://auth.helmplanner.com keeps auth subdomain (never rewritten to www.)
    const authHttpGet = await sendRequest(port, {
      method: 'GET',
      path: '/oauth/start',
      headers: {
        host: 'auth.helmplanner.com',
        'x-forwarded-proto': 'http',
      },
    });
    assert.equal(authHttpGet.statusCode, 301);
    assert.equal(authHttpGet.headers.location, 'https://auth.helmplanner.com/oauth/start');

    // 6. Non-webhook POST to apex uses 308 (preserves POST method/body instead of 301/302)
    const apexOtherPost = await sendRequest(port, {
      method: 'POST',
      path: '/api/billing/promo/validate',
      headers: {
        host: 'helmplanner.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code: 'TEST' }),
    });
    assert.equal(apexOtherPost.statusCode, 308);
    assert.equal(apexOtherPost.headers.location, 'https://www.helmplanner.com/api/billing/promo/validate');
  });
});
