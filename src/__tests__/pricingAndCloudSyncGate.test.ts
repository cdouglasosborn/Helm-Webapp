import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, describe, it } from 'node:test';
import express, { type NextFunction, type Response } from 'express';
import { buildAppConfig } from '../config.js';
import type { AuthenticatedRequest } from '../middleware/requireAuth.js';
import { createBillingApiRouter } from '../routes/billing.js';
import { createCloudSyncApiRouter, isLicenseEntitledForCloudSync } from '../routes/cloudSync.js';
import { ALL_PRO_FEATURES, type LicenseDocument } from '../types.js';

interface HttpResponse {
  statusCode: number;
  body: string;
}

function sendJsonRequest(
  port: number,
  method: string,
  path: string,
  body?: unknown,
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
    const headers: Record<string, string | number> = {};
    if (payload) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = payload.length;
    }

    const req = http.request(
      { hostname: '127.0.0.1', port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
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

let servers: http.Server[] = [];

async function listenApp(app: express.Express): Promise<number> {
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind test port');
  }
  return addr.port;
}

afterEach(async () => {
  const active = servers;
  servers = [];
  await Promise.all(
    active.map(
      (s) =>
        new Promise<void>((resolve) => {
          s.close(() => resolve());
        }),
    ),
  );
});

function makeLicense(overrides: Partial<LicenseDocument> = {}): LicenseDocument {
  const now = new Date().toISOString();
  return {
    licenseKey: 'HELM-TEST-1111-2222',
    userId: 'uid_1',
    email: 'user@helmplanner.com',
    plan: 'pro_annual',
    status: 'active',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    stripeCheckoutSessionId: 'cs_1',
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

describe('APO-44 Reworked Pricing & Cloud Sync V3 Pro Gate', () => {
  it('configures APO-44 currency pricing defaults with monthly-vs-annual markup under 35%', () => {
    const cleanConfig = buildAppConfig({});
    assert.equal(cleanConfig.pricing.USD.monthly, 12);
    assert.equal(cleanConfig.pricing.USD.annual, 108);
    assert.equal(cleanConfig.pricing.USD.foundingAnnual, 79);
    assert.equal(cleanConfig.pricing.USD.vatIncluded, false);

    assert.equal(cleanConfig.pricing.GBP.monthly, 9);
    assert.equal(cleanConfig.pricing.GBP.annual, 84);
    assert.equal(cleanConfig.pricing.GBP.foundingAnnual, 64);
    assert.equal(cleanConfig.pricing.GBP.vatIncluded, true);

    assert.equal(cleanConfig.pricing.EUR.monthly, 10);
    assert.equal(cleanConfig.pricing.EUR.annual, 96);
    assert.equal(cleanConfig.pricing.EUR.foundingAnnual, 72);
    assert.equal(cleanConfig.pricing.EUR.vatIncluded, false);

    assert.equal(cleanConfig.maxDevicesPerLicense, 5);
    assert.ok(ALL_PRO_FEATURES.includes('cloud_sync'));
    assert.ok(ALL_PRO_FEATURES.includes('local_mcp'));

    for (const tier of Object.values(cleanConfig.pricing)) {
      const annualMonthly = tier.annual / 12;
      const markupPct = ((tier.monthly - annualMonthly) / annualMonthly) * 100;
      assert.ok(
        markupPct < 35,
        `${tier.code} monthly markup ${markupPct.toFixed(1)}% must be under 35%`,
      );
    }
  });

  it('serves updated multi-currency catalog with Founding Member and VAT fields on GET /api/billing/pricing', async () => {
    const app = express();
    app.use('/api', createBillingApiRouter(buildAppConfig({})));
    const port = await listenApp(app);

    const res = await sendJsonRequest(port, 'GET', '/api/billing/pricing');
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body) as {
      maxDevices: number;
      foundingOfferEnabled: boolean;
      foundingMemberCap: number;
      currencies: Record<
        string,
        {
          monthly: number;
          annual: number;
          annualMonthly: number;
          foundingAnnual: number;
          foundingMonthly: number;
          vatIncluded: boolean;
          savePercent: number;
        }
      >;
    };

    assert.equal(data.maxDevices, 5);
    assert.equal(data.foundingOfferEnabled, true);
    assert.equal(data.foundingMemberCap, 500);
    assert.deepEqual(
      {
        monthly: data.currencies.USD?.monthly,
        annual: data.currencies.USD?.annual,
        annualMonthly: data.currencies.USD?.annualMonthly,
        foundingAnnual: data.currencies.USD?.foundingAnnual,
        vatIncluded: data.currencies.USD?.vatIncluded,
      },
      { monthly: 12, annual: 108, annualMonthly: 9, foundingAnnual: 79, vatIncluded: false },
    );
    assert.deepEqual(
      {
        monthly: data.currencies.GBP?.monthly,
        annual: data.currencies.GBP?.annual,
        annualMonthly: data.currencies.GBP?.annualMonthly,
        foundingAnnual: data.currencies.GBP?.foundingAnnual,
        vatIncluded: data.currencies.GBP?.vatIncluded,
      },
      { monthly: 9, annual: 84, annualMonthly: 7, foundingAnnual: 64, vatIncluded: true },
    );
  });

  it('evaluates license entitlement for Cloud Sync V3 accurately', () => {
    const nowMs = Date.parse('2026-12-01T12:00:00.000Z');
    assert.equal(isLicenseEntitledForCloudSync(null, nowMs), false);
    assert.equal(isLicenseEntitledForCloudSync(makeLicense({ plan: 'free' }), nowMs), false);
    assert.equal(isLicenseEntitledForCloudSync(makeLicense({ status: 'canceled' }), nowMs), false);
    assert.equal(
      isLicenseEntitledForCloudSync(
        makeLicense({
          plan: 'pro_trial',
          status: 'trialing',
          trialEndsAt: '2026-11-30T00:00:00.000Z',
        }),
        nowMs,
      ),
      false,
    );
    assert.equal(isLicenseEntitledForCloudSync(makeLicense({ plan: 'pro_annual' }), nowMs), true);
    assert.equal(
      isLicenseEntitledForCloudSync(
        makeLicense({
          plan: 'pro_trial',
          status: 'trialing',
          trialEndsAt: '2026-12-20T00:00:00.000Z',
        }),
        nowMs,
      ),
      true,
    );
  });

  it('gates Cloud Sync V3 routes with 403 pro_required for Free users while allowing Pro users and deletions', async () => {
    let entitled = false;
    let savedCount = 0;
    let deletedCount = 0;

    const fakeAuth = async (
      req: AuthenticatedRequest,
      _res: Response,
      next: NextFunction,
    ): Promise<void> => {
      req.authUser = {
        uid: 'uid_test_1',
        email: 'user@helmplanner.com',
        displayName: 'Test User',
        photoURL: null,
        provider: 'google.com',
        cloudSyncEnabled: false,
        cloudBackupUpdatedAt: null,
        licenseKey: null,
        stripeCustomerId: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      };
      next();
    };

    const emptyMeta = {
      hasBackup: false,
      updatedAt: null,
      deviceName: null,
      settingsCount: 0,
      integrationsCount: 0,
      icsFeedsCount: 0,
      aiAgentsCount: 0,
      tasksCount: 0,
      calendarBlocksCount: 0,
      goalsCount: 0,
      focusSessionsCount: 0,
      detourStatsCount: 0,
      snapshotVersion: 3,
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/api/cloud',
      createCloudSyncApiRouter({
        requireAuthMiddleware: fakeAuth,
        isUserEntitledToCloudSync: async () => entitled,
        getCloudBackupMeta: async () => emptyMeta,
        setUserCloudSyncPreference: async () => null,
        saveCloudBackup: async () => {
          savedCount += 1;
          return { ...emptyMeta, hasBackup: true, updatedAt: '2026-12-01T12:00:00.000Z' };
        },
        loadCloudBackup: async () => ({
          meta: { ...emptyMeta, hasBackup: true, updatedAt: '2026-12-01T12:00:00.000Z' },
          snapshot: { version: 3 },
        }),
        deleteCloudBackup: async () => {
          deletedCount += 1;
        },
      }),
    );

    const port = await listenApp(app);

    // 1. Free user blocked from enabling sync, uploading backup, or downloading backup
    const prefEnableFree = await sendJsonRequest(port, 'PUT', '/api/cloud/backup/preference', {
      enabled: true,
    });
    assert.equal(prefEnableFree.statusCode, 403);
    assert.equal((JSON.parse(prefEnableFree.body) as { error: string }).error, 'pro_required');

    const putFree = await sendJsonRequest(port, 'PUT', '/api/cloud/backup', {
      deviceName: 'Mac',
      snapshot: { version: 3 },
    });
    assert.equal(putFree.statusCode, 403);
    assert.equal((JSON.parse(putFree.body) as { feature: string }).feature, 'cloud_sync');

    const getFree = await sendJsonRequest(port, 'GET', '/api/cloud/backup');
    assert.equal(getFree.statusCode, 403);
    assert.equal(savedCount, 0);

    // 2. Free user CAN inspect meta, disable sync, and delete existing cloud backup
    const metaFree = await sendJsonRequest(port, 'GET', '/api/cloud/backup/meta');
    assert.equal(metaFree.statusCode, 200);
    assert.equal((JSON.parse(metaFree.body) as { requiresPro: boolean }).requiresPro, true);

    const prefDisableFree = await sendJsonRequest(port, 'PUT', '/api/cloud/backup/preference', {
      enabled: false,
    });
    assert.equal(prefDisableFree.statusCode, 200);

    const deleteFree = await sendJsonRequest(port, 'DELETE', '/api/cloud/backup');
    assert.equal(deleteFree.statusCode, 200);
    assert.equal(deletedCount, 1);

    // 3. Pro user succeeds on preference, PUT, and GET
    entitled = true;
    const prefPro = await sendJsonRequest(port, 'PUT', '/api/cloud/backup/preference', {
      enabled: true,
    });
    assert.equal(prefPro.statusCode, 200);

    const putPro = await sendJsonRequest(port, 'PUT', '/api/cloud/backup', {
      deviceName: 'Mac',
      snapshot: { version: 3 },
    });
    assert.equal(putPro.statusCode, 200);
    assert.equal(savedCount, 1);

    const getPro = await sendJsonRequest(port, 'GET', '/api/cloud/backup');
    assert.equal(getPro.statusCode, 200);
  });
});
