import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createApp } from '../app.js';
import { config } from '../config.js';
import { createAdminCsrfToken, createAdminRouter, verifyAdminCsrfToken } from '../routes/admin.js';
import { createAuthApiRouter } from '../routes/auth.js';
import { createOAuthRouter } from '../routes/oauth.js';
import { BoundedSlidingWindow, createIpRateLimiter } from '../middleware/rateLimit.js';
import { decryptCloudSnapshot, encryptCloudSnapshot } from '../services/cloudSnapshotCrypto.js';
import { verifyS256Challenge } from '../services/stateJwt.js';
import type { OAuthProviderConfig, UserDocument } from '../types.js';

function httpRequest(options: {
  port: number;
  method: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const payload =
      options.body !== undefined
        ? typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body)
        : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: options.port,
        path: options.path,
        method: options.method,
        headers: {
          ...(payload !== undefined && !options.headers?.['Content-Type']
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(payload)),
              }
            : payload !== undefined
              ? { 'Content-Length': String(Buffer.byteLength(payload)) }
              : {}),
          ...(options.headers ?? {}),
        },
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

describe('Cloud snapshot encryption hardening (v3 per-user HKDF + legacy v2 compatibility)', () => {
  const prevKey = config.cloudSyncEncryptionKey;
  const prevSecret = config.stateSigningSecret;

  before(() => {
    config.cloudSyncEncryptionKey = crypto.randomBytes(32).toString('base64url');
    config.stateSigningSecret = 'test-signing-secret-for-security-hardening';
  });

  after(() => {
    config.cloudSyncEncryptionKey = prevKey;
    config.stateSigningSecret = prevSecret;
  });

  it('encrypts with v3 per-user HKDF subkey and rejects cross-UID or tampered IV/tag payloads', () => {
    const snapshot = { version: 3, tasks: [{ id: 't1', title: 'Focus' }] };
    const blob = encryptCloudSnapshot('user-alpha', snapshot);
    assert.ok(blob.startsWith('v3:'));

    const decrypted = decryptCloudSnapshot('user-alpha', blob);
    assert.deepEqual(decrypted, snapshot);

    // Different UID must fail authentication
    assert.throws(() => decryptCloudSnapshot('user-beta', blob));

    // Malformed IV length (< 12 bytes) or tag length (!= 16 bytes) must fail
    const parts = blob.split(':');
    assert.equal(parts.length, 4);
    const shortIvBlob = ['v3', Buffer.alloc(8).toString('base64url'), parts[2], parts[3]].join(':');
    assert.throws(() => decryptCloudSnapshot('user-alpha', shortIvBlob), /IV or authentication tag/i);
  });

  it('remains backward-compatible with legacy v2 blobs on decrypt', () => {
    const uid = 'legacy-user-1';
    const rawKey = Buffer.from(config.cloudSyncEncryptionKey, 'base64url');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', rawKey, iv, { authTagLength: 16 });
    cipher.setAAD(Buffer.from(`helm-cloud-backup:${uid}`, 'utf8'));
    const compressed = zlib.gzipSync(Buffer.from(JSON.stringify({ hello: 'legacy-v2' }), 'utf8'));
    const ct = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const tag = cipher.getAuthTag();
    const legacyV2Blob = ['v2', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join(':');

    const decoded = decryptCloudSnapshot<{ hello: string }>(uid, legacyV2Blob);
    assert.equal(decoded.hello, 'legacy-v2');
  });
});

describe('Bounded sliding-window rate limiter (maxKeys LRU cap)', () => {
  it('caps tracked keys at maxKeys and returns 429 with Retry-After once exceeded', async () => {
    const window = new BoundedSlidingWindow(60_000, 2, 3);
    assert.equal(window.consume('ip-1').limited, false);
    assert.equal(window.consume('ip-2').limited, false);
    assert.equal(window.consume('ip-3').limited, false);
    // Evicts ip-1 when ip-4 arrives
    assert.equal(window.consume('ip-4').limited, false);
    // ip-1 starts fresh again because maxKeys=3 evicted it, whereas ip-4 has 1/2
    assert.equal(window.consume('ip-4').limited, false);
    assert.equal(window.consume('ip-4').limited, true);

    const app = express();
    app.use('/limited', createIpRateLimiter({ windowMs: 60_000, max: 1 }));
    app.get('/limited', (_req, res) => res.status(200).json({ ok: true }));
    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => srv.once('listening', () => resolve()));
    const addr = srv.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      const first = await httpRequest({ port: addr.port, method: 'GET', path: '/limited' });
      const second = await httpRequest({ port: addr.port, method: 'GET', path: '/limited' });
      assert.equal(first.statusCode, 200);
      assert.equal(second.statusCode, 429);
      assert.ok(Number.parseInt(String(second.headers['retry-after'] ?? '0'), 10) >= 1);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});

describe('OAuth claim_challenge PKCE & production Host allowlist', () => {
  const provider: OAuthProviderConfig = {
    id: 'todoist',
    name: 'Todoist',
    authType: 'oauth2',
    clientId: 'todoist-client-id',
    clientSecret: 'todoist-client-secret',
    authorizeUrl: 'https://todoist.com/oauth/authorize',
    tokenUrl: 'https://todoist.com/oauth/access_token',
    scopes: ['data:read_write'],
    scopeSeparator: ',',
    authMethod: 'body',
    contentType: 'form',
    extraAuthParams: {},
    tokenPath: 'access_token',
    pkce: false,
    apiKeyDocsUrl: '',
    apiKeyHeader: '',
    enabled: true,
  };

  let server: http.Server;
  let port = 0;
  const claimStore = new Map<string, { providerId: string; claimChallenge?: string }>();

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/oauth',
      createOAuthRouter({
        isProd: true,
        getProvider: async (id) => (id === 'todoist' ? provider : null),
        signOAuthState: (claims) => Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url'),
        verifyOAuthState: (token) => ({
          ...(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Record<string, unknown>),
          providerId: 'todoist',
          exp: Math.floor(Date.now() / 1000) + 300,
        }),
        exchangeAuthorizationCode: async () => ({
          access_token: 'secret_access',
          refresh_token: null,
          expires_in: 3600,
          raw: {},
        }),
        createClaimCode: async (providerId, _tokens, _ttl, options) => {
          const claimId = crypto.randomUUID();
          claimStore.set(claimId, { providerId, claimChallenge: options?.claimChallenge });
          return { claimId, expiresAt: new Date(Date.now() + 60_000) };
        },
        consumeClaimCode: async (claimId, options) => {
          const entry = claimStore.get(claimId);
          claimStore.delete(claimId);
          if (!entry) return null;
          if (entry.claimChallenge && !verifyS256Challenge(options?.claimVerifier, entry.claimChallenge)) {
            return null;
          }
          return {
            providerId: entry.providerId,
            tokens: { access_token: 'secret_access', refresh_token: null, expires_in: 3600, raw: {} },
          };
        },
        recordProviderConnection: async () => {},
      }),
    );
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    port = addr.port;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects untrusted Host header on /oauth/start in production mode', async () => {
    const res = await httpRequest({
      port,
      method: 'GET',
      path: '/oauth/start?provider=todoist',
      headers: { Host: 'attacker.example.com' },
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body, /invalid_host/);
  });

  it('enforces single-use claim_challenge / claim_verifier binding across /start -> /callback -> /claim', async () => {
    const claimVerifier = crypto.randomBytes(32).toString('base64url');
    const claimChallenge = crypto.createHash('sha256').update(claimVerifier).digest('base64url');

    const startRes = await httpRequest({
      port,
      method: 'GET',
      path: `/oauth/start?provider=todoist&claim_challenge=${encodeURIComponent(claimChallenge)}&claim_challenge_method=S256`,
      headers: { Host: 'auth.helmplanner.com' },
    });
    assert.equal(startRes.statusCode, 302);
    const authorizeLoc = new URL(String(startRes.headers.location ?? ''));
    const signedState = authorizeLoc.searchParams.get('state') ?? '';
    assert.ok(signedState);

    const cbRes = await httpRequest({
      port,
      method: 'GET',
      path: `/oauth/callback?code=auth-code&state=${encodeURIComponent(signedState)}`,
      headers: { Host: 'auth.helmplanner.com' },
    });
    assert.equal(cbRes.statusCode, 302);
    const claimId = new URL(String(cbRes.headers.location ?? '')).searchParams.get('claim_id') ?? '';
    assert.ok(claimId);

    // Wrong verifier fails and burns the claim code
    const badClaim = await httpRequest({
      port,
      method: 'POST',
      path: '/oauth/claim',
      body: { claim_id: claimId, claim_verifier: crypto.randomBytes(32).toString('base64url') },
    });
    assert.equal(badClaim.statusCode, 404);

    // Repeating with correct verifier after burn also fails
    const replayClaim = await httpRequest({
      port,
      method: 'POST',
      path: '/oauth/claim',
      body: { claim_id: claimId, claim_verifier: claimVerifier },
    });
    assert.equal(replayClaim.statusCode, 404);

    // Fresh claim with matching verifier succeeds
    const cbRes2 = await httpRequest({
      port,
      method: 'GET',
      path: `/oauth/callback?code=auth-code&state=${encodeURIComponent(signedState)}`,
      headers: { Host: 'auth.helmplanner.com' },
    });
    const claimId2 = new URL(String(cbRes2.headers.location ?? '')).searchParams.get('claim_id') ?? '';
    const goodClaim = await httpRequest({
      port,
      method: 'POST',
      path: '/oauth/claim',
      body: { claim_id: claimId2, claim_verifier: claimVerifier },
    });
    assert.equal(goodClaim.statusCode, 200);
    assert.match(goodClaim.body, /secret_access/);
  });
});

describe('Desktop auth handoff PKCE & Admin CSRF / Basic Auth brute-force hardening', () => {
  let server: http.Server;
  let port = 0;
  const prevUser = config.adminUser;
  const prevPass = config.adminPassword;
  const prevSecret = config.stateSigningSecret;

  const mockUser: UserDocument = {
    uid: 'uid-pkce-1',
    email: 'pkce@helmplanner.com',
    displayName: 'PKCE User',
    photoURL: null,
    provider: 'google.com',
    cloudSyncEnabled: false,
    cloudBackupUpdatedAt: null,
    licenseKey: null,
    stripeCustomerId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  before(async () => {
    config.adminUser = 'helm-admin';
    config.adminPassword = 'super-strong-test-password';
    config.stateSigningSecret = 'admin-csrf-test-secret';

    const desktopClaims = new Map<string, { uid: string; codeChallenge?: string }>();
    const app = express();
    app.set('trust proxy', true);
    app.use(express.json());
    const baseApp = createApp({ skipFirestoreEntraLookup: true });
    app.use('/admin', createAdminRouter());
    app.use(
      '/api/test-auth',
      createAuthApiRouter({
        requireAuth: async (req, _res, next) => {
          req.authUser = mockUser;
          next();
        },
        verifyFirebaseIdToken: async () => ({
          uid: mockUser.uid,
          email: mockUser.email,
          displayName: mockUser.displayName,
          photoURL: null,
          provider: 'google.com',
        }),
        createDesktopAuthClaim: async (input) => {
          const claimCode = crypto.randomUUID();
          desktopClaims.set(claimCode, { uid: input.uid, codeChallenge: input.codeChallenge });
          return { claimCode, expiresAt: new Date(Date.now() + 60_000) };
        },
        consumeDesktopAuthClaim: async (claimCode, options) => {
          const item = desktopClaims.get(claimCode);
          desktopClaims.delete(claimCode);
          if (!item) return null;
          if (item.codeChallenge && !verifyS256Challenge(options?.codeVerifier, item.codeChallenge)) {
            return null;
          }
          return {
            uid: item.uid,
            idToken: 'firebase-id-token-placeholder-1234567890',
            refreshToken: 'firebase-refresh-token-1234567890',
            expiresIn: 3600,
          };
        },
        upsertUserProfile: async () => mockUser,
        getLicenseByUserId: async () => null,
        getLicenseByEmail: async () => null,
        getCloudBackupMeta: async () => ({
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
          snapshotVersion: 0,
        }),
      }),
    );
    app.use(baseApp);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    port = addr.port;
  });

  after(async () => {
    config.adminUser = prevUser;
    config.adminPassword = prevPass;
    config.stateSigningSecret = prevSecret;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sets CSP and Permissions-Policy security headers', async () => {
    const res = await httpRequest({ port, method: 'GET', path: '/healthz' });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-security-policy'] ?? ''), /frame-ancestors 'none'/);
    assert.match(String(res.headers['permissions-policy'] ?? ''), /geolocation=\(\)/);
  });

  it('requires valid S256 codeVerifier for desktop-exchange when codeChallenge was bound', async () => {
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    const claimRes = await httpRequest({
      port,
      method: 'POST',
      path: '/api/test-auth/desktop-claim',
      body: {
        idToken: 'x'.repeat(32),
        refreshToken: 'y'.repeat(16),
        codeChallenge,
      },
    });
    assert.equal(claimRes.statusCode, 200);
    const { claimCode } = JSON.parse(claimRes.body) as { claimCode: string };

    const wrongExchange = await httpRequest({
      port,
      method: 'POST',
      path: '/api/test-auth/desktop-exchange',
      body: {
        claimCode,
        deviceId: 'device-id-123456',
        codeVerifier: crypto.randomBytes(32).toString('base64url'),
      },
    });
    assert.equal(wrongExchange.statusCode, 404);

    // Re-issue and succeed with matching verifier
    const claimRes2 = await httpRequest({
      port,
      method: 'POST',
      path: '/api/test-auth/desktop-claim',
      body: {
        idToken: 'x'.repeat(32),
        refreshToken: 'y'.repeat(16),
        codeChallenge,
      },
    });
    const { claimCode: claimCode2 } = JSON.parse(claimRes2.body) as { claimCode: string };
    const goodExchange = await httpRequest({
      port,
      method: 'POST',
      path: '/api/test-auth/desktop-exchange',
      body: {
        claimCode: claimCode2,
        deviceId: 'device-id-123456',
        codeVerifier,
      },
    });
    assert.equal(goodExchange.statusCode, 200);
  });

  it('enforces CSRF tokens and Origin/Sec-Fetch-Site checks on /admin while keeping CLI raw CSV working', async () => {
    const validAuth = `Basic ${Buffer.from('helm-admin:super-strong-test-password').toString('base64')}`;

    const missingCsrf = await httpRequest({
      port,
      method: 'POST',
      path: '/admin/providers/todoist/toggle',
      headers: {
        Authorization: validAuth,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'enabled=true',
    });
    assert.equal(missingCsrf.statusCode, 403);

    const csrfToken = createAdminCsrfToken();
    assert.equal(verifyAdminCsrfToken(csrfToken), true);

    const crossSite = await httpRequest({
      port,
      method: 'POST',
      path: '/admin/providers/todoist/toggle',
      headers: {
        Authorization: validAuth,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: `_csrf=${encodeURIComponent(csrfToken)}&enabled=true`,
    });
    assert.equal(crossSite.statusCode, 403);

    // CLI raw CSV upload without Origin / Sec-Fetch-Site bypasses HTML CSRF form check and reaches CSV validation
    const cliCsv = await httpRequest({
      port,
      method: 'POST',
      path: '/admin/providers/import',
      headers: {
        Authorization: validAuth,
        'Content-Type': 'text/csv',
      },
      body: '   ',
    });
    assert.equal(cliCsv.statusCode, 400);
    assert.match(cliCsv.body, /empty_csv/);
  });

  it('locks out /admin Basic Auth after 10 failed attempts from the same IP', async () => {
    const badAuth = `Basic ${Buffer.from('helm-admin:wrong-password').toString('base64')}`;
    const spoofIpHeaders = {
      Authorization: badAuth,
      'X-Forwarded-For': '198.51.100.77',
    };

    for (let i = 0; i < 10; i += 1) {
      const attempt = await httpRequest({
        port,
        method: 'GET',
        path: '/admin',
        headers: spoofIpHeaders,
      });
      assert.equal(attempt.statusCode, 401);
    }

    const lockedOut = await httpRequest({
      port,
      method: 'GET',
      path: '/admin',
      headers: spoofIpHeaders,
    });
    assert.equal(lockedOut.statusCode, 429);
    assert.ok(Number.parseInt(String(lockedOut.headers['retry-after'] ?? '0'), 10) >= 1);
  });

  it('locks non-local /login desktop_port to 13791 and requires explicit handoff confirmation when session cookie already exists', () => {
    const loginHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/login.html'), 'utf8');
    assert.match(loginHtml, /desktopPort === 13791/);
    assert.match(loginHtml, /hasSessionHandoffConfirmation/);
    assert.match(loginHtml, /interactiveAuthInitiated/);
  });
});
