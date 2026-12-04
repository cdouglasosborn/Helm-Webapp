import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createAuthApiRouter } from '../routes/auth.js';
import { buildDesktopCallbackRedirect, createOAuthRouter } from '../routes/oauth.js';
import {
  decryptBrokerJson,
  decryptBrokerString,
  decryptProviderClientSecret,
  encryptBrokerJson,
  encryptBrokerString,
  encryptProviderClientSecret,
  isEncryptedBrokerValue,
} from '../services/brokerTokenCrypto.js';
import { OAuthUpstreamError, revokeProviderTokens } from '../services/oauthExchange.js';
import { formatSafeError, redactSecrets } from '../services/safeLogger.js';
import type { NormalizedTokens, OAuthProviderConfig, UserDocument } from '../types.js';

function httpRequest(options: {
  port: number;
  method: 'GET' | 'POST' | 'DELETE';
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
            ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) }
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

describe('Broker encryption at rest (AES-256-GCM + HKDF + AAD)', () => {
  const testKeyHex = crypto.randomBytes(32).toString('hex');
  const otherKeyHex = crypto.randomBytes(32).toString('hex');

  it('encrypts claim_code token payloads at rest and rejects AAD/purpose tampering or wrong keys', () => {
    const tokens: NormalizedTokens = {
      access_token: 'ya29.a0AfH6SMC_fake_google_access_token_123456',
      refresh_token: '1//0g_fake_google_refresh_token_abcdef',
      expires_in: 3600,
      raw: { scope: 'https://www.googleapis.com/auth/calendar.events' },
    };

    const encrypted = encryptBrokerJson('claim_code', 'claim-123:google_calendar', tokens, {
      rawKey: testKeyHex,
      isProd: true,
    });

    assert.equal(isEncryptedBrokerValue(encrypted), true);
    assert.equal(encrypted.includes(tokens.access_token), false);
    assert.equal(encrypted.includes(tokens.refresh_token!), false);

    const decrypted = decryptBrokerJson<NormalizedTokens>(
      'claim_code',
      'claim-123:google_calendar',
      encrypted,
      { rawKey: testKeyHex, isProd: true },
    );
    assert.deepEqual(decrypted, tokens);

    // Wrong AAD (cross-claim or cross-provider replay) must fail authentication
    assert.throws(() =>
      decryptBrokerJson('claim_code', 'claim-999:google_calendar', encrypted, {
        rawKey: testKeyHex,
        isProd: true,
      }),
    );

    // Wrong purpose (cross-collection HKDF domain separation) must fail
    assert.throws(() =>
      decryptBrokerJson('desktop_auth_claim', 'claim-123:google_calendar', encrypted, {
        rawKey: testKeyHex,
        isProd: true,
      }),
    );

    // Wrong master key must fail
    assert.throws(() =>
      decryptBrokerJson('claim_code', 'claim-123:google_calendar', encrypted, {
        rawKey: otherKeyHex,
        isProd: true,
      }),
    );
  });

  it('encrypts PKCE verifiers, desktop auth claims, and provider clientSecret with zero-downtime legacy read', () => {
    const verifier = 'pkce-verifier-secret-value-0123456789abcdef';
    const encVerifier = encryptBrokerString('pkce_verifier', 'pkce-1:google_calendar', verifier, {
      rawKey: testKeyHex,
      isProd: true,
    });
    assert.equal(encVerifier.includes(verifier), false);
    assert.equal(
      decryptBrokerString('pkce_verifier', 'pkce-1:google_calendar', encVerifier, {
        rawKey: testKeyHex,
        isProd: true,
      }),
      verifier,
    );

    const secret = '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t123';
    const encSecret = encryptProviderClientSecret('google_calendar', secret, {
      rawKey: testKeyHex,
      isProd: true,
    });
    assert.equal(isEncryptedBrokerValue(encSecret), true);
    assert.equal(encSecret.includes(secret), false);
    assert.equal(
      decryptProviderClientSecret('google_calendar', encSecret, {
        rawKey: testKeyHex,
        isProd: true,
      }),
      secret,
    );

    // Legacy unencrypted provider secret still decrypts transparently until re-saved
    assert.equal(
      decryptProviderClientSecret('google_calendar', 'legacy-plaintext-secret', {
        rawKey: testKeyHex,
        isProd: true,
      }),
      'legacy-plaintext-secret',
    );
  });

  it('fails closed in production when neither OAUTH_TOKEN_ENCRYPTION_KEY nor CLOUD_SYNC_ENCRYPTION_KEY is set', () => {
    assert.throws(
      () =>
        encryptBrokerString('claim_code', 'claim-prod:google_calendar', 'secret', {
          rawKey: '',
          isProd: true,
        }),
      /must be configured in production/i,
    );
  });
});

describe('Zero-secret Cloud Run logging & redirect invariants', () => {
  it('redacts OAuth access/refresh tokens, auth codes, JWTs, client secrets, and auth headers', () => {
    const dangerousMessage =
      'Failed POST https://oauth2.googleapis.com/token?code=4/0AeaYSH_secret_code&client_secret=GOCSPX-mySecret999 ' +
      'Authorization: Bearer ya29.a0AfH6SMC_live_access_token_xyz ' +
      '{"refresh_token":"1//0g_super_secret_refresh_token","id_token":"eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig_value_12345"}';

    const sanitized = redactSecrets(dangerousMessage, 1000);
    assert.equal(sanitized.includes('4/0AeaYSH_secret_code'), false);
    assert.equal(sanitized.includes('GOCSPX-mySecret999'), false);
    assert.equal(sanitized.includes('ya29.a0AfH6SMC_live_access_token_xyz'), false);
    assert.equal(sanitized.includes('1//0g_super_secret_refresh_token'), false);
    assert.equal(sanitized.includes('eyJhbGciOiJSUzI1NiJ9'), false);
    assert.match(sanitized, /\[REDACTED\]/);
  });

  it('never leaks raw OAuthUpstreamError details or tokens via formatSafeError', () => {
    const err = new OAuthUpstreamError(
      'OAuth token exchange failed for "google_calendar": invalid_grant for refresh_token=1//0g_leaked_token',
      400,
      'invalid_grant',
    );
    const formatted = formatSafeError(err);
    assert.equal(formatted.includes('1//0g_leaked_token'), false);
    assert.match(formatted, /status=400/);
    assert.match(formatted, /\[REDACTED\]/);
  });

  it('restricts desktop callback redirects strictly to 127.0.0.1 with claim_id only', () => {
    const redirect = buildDesktopCallbackRedirect(13791, {
      claimId: '550e8400-e29b-41d4-a716-446655440000',
      state: 'client-nonce-abc',
    });
    const parsed = new URL(redirect);
    assert.equal(parsed.protocol, 'http:');
    assert.equal(parsed.hostname, '127.0.0.1');
    assert.equal(parsed.port, '13791');
    assert.equal(parsed.pathname, '/callback');
    assert.deepEqual([...parsed.searchParams.keys()].sort(), ['claim_id', 'state']);

    assert.throws(() => buildDesktopCallbackRedirect(0, { claimId: 'abc' }));
    assert.throws(() => buildDesktopCallbackRedirect(70000, { claimId: 'abc' }));
  });
});

describe('Upstream OAuth token revocation & broker /oauth/callback + /oauth/revoke', () => {
  let server: http.Server;
  let port = 0;
  const revokedCalls: Array<{ providerId: string; refreshToken?: string | null; accessToken?: string | null }> = [];
  const capturedLogs: string[] = [];
  let origConsoleError: typeof console.error;

  const googleProvider: OAuthProviderConfig = {
    id: 'google_calendar',
    name: 'Google Calendar',
    authType: 'oauth2',
    clientId: 'helm-gcal-client.apps.googleusercontent.com',
    clientSecret: 'GOCSPX-test-secret-do-not-log',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
    scopeSeparator: ' ',
    authMethod: 'body',
    contentType: 'form',
    extraAuthParams: { access_type: 'offline', prompt: 'consent' },
    tokenPath: 'access_token',
    pkce: false,
    apiKeyDocsUrl: '',
    apiKeyHeader: '',
    enabled: true,
  };

  before(async () => {
    origConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(' '));
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/oauth',
      createOAuthRouter({
        getProvider: async (id) => (id === 'google_calendar' ? googleProvider : null),
        signOAuthState: (claims) => Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url'),
        verifyOAuthState: (token) => ({
          ...(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as {
            providerId: string;
            port?: number;
            clientState?: string;
          }),
          exp: Math.floor(Date.now() / 1000) + 600,
        }),
        exchangeAuthorizationCode: async () => ({
          access_token: 'ya29.secret_access_token_never_in_url',
          refresh_token: '1//0g_secret_refresh_token_never_in_url',
          expires_in: 3600,
          raw: {},
        }),
        createClaimCode: async () => ({
          claimId: 'opaque-claim-uuid-1234',
          expiresAt: new Date(Date.now() + 60_000),
        }),
        revokeProviderTokens: async (input) => {
          revokedCalls.push({
            providerId: input.providerId,
            refreshToken: input.refreshToken,
            accessToken: input.accessToken,
          });
          return { provider: input.providerId, supported: true, revoked: true };
        },
      }),
    );

    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    port = addr.port;
  });

  after(async () => {
    console.error = origConsoleError;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('passes only opaque claim_id to 127.0.0.1:13791/callback with no-store & no-referrer headers', async () => {
    const signedState = Buffer.from(
      JSON.stringify({ providerId: 'google_calendar', port: 13791, clientState: 'nonce-42' }),
      'utf8',
    ).toString('base64url');

    const res = await httpRequest({
      port,
      method: 'GET',
      path: `/oauth/callback?code=auth-code-secret&state=${encodeURIComponent(signedState)}`,
      headers: { Host: 'auth.helmplanner.com' },
    });

    assert.equal(res.statusCode, 302);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['referrer-policy'], 'no-referrer');

    const location = String(res.headers.location ?? '');
    assert.equal(location.includes('ya29.secret_access_token_never_in_url'), false);
    assert.equal(location.includes('1//0g_secret_refresh_token_never_in_url'), false);
    assert.equal(location.includes('auth-code-secret'), false);

    const parsed = new URL(location);
    assert.equal(parsed.origin, 'http://127.0.0.1:13791');
    assert.equal(parsed.pathname, '/callback');
    assert.equal(parsed.searchParams.get('claim_id'), 'opaque-claim-uuid-1234');
    assert.equal(parsed.searchParams.get('state'), 'nonce-42');
  });

  it('revokes upstream tokens via POST /oauth/revoke without logging or leaking secrets', async () => {
    const res = await httpRequest({
      port,
      method: 'POST',
      path: '/oauth/revoke',
      body: {
        provider: 'google_calendar',
        refresh_token: '1//0g_revoke_me_secret',
        access_token: 'ya29.revoke_me_access',
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    const json = JSON.parse(res.body) as { provider: string; supported: boolean; revoked: boolean };
    assert.deepEqual(json, { provider: 'google_calendar', supported: true, revoked: true });
    assert.equal(revokedCalls.length, 1);
    assert.equal(revokedCalls[0]?.providerId, 'google_calendar');
    assert.equal(revokedCalls[0]?.refreshToken, '1//0g_revoke_me_secret');
    assert.equal(capturedLogs.join('\n').includes('1//0g_revoke_me_secret'), false);
  });

  it('revokeProviderTokens calls Google revoke endpoint in POST body (never URL) and handles already-revoked tokens idempotently', async () => {
    const calls: Array<{ url: string; method: string; body: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: String(init?.body ?? ''),
      });
      if (calls.length === 1) {
        return new Response('', { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 400 });
    };

    const res1 = await revokeProviderTokens({
      providerId: 'google_calendar',
      refreshToken: '1//0g_google_refresh_token',
      accessToken: 'ya29.google_access_token',
      fetchImpl: mockFetch,
    });
    assert.equal(res1.supported, true);
    assert.equal(res1.revoked, true);
    assert.equal(calls[0]?.url, 'https://oauth2.googleapis.com/revoke');
    assert.equal(calls[0]?.url.includes('1//0g_google_refresh_token'), false);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.body, `token=${encodeURIComponent('1//0g_google_refresh_token')}`);

    const res2 = await revokeProviderTokens({
      providerId: 'google_calendar',
      refreshToken: '1//0g_already_revoked',
      fetchImpl: mockFetch,
    });
    assert.equal(res2.supported, true);
    assert.equal(res2.revoked, true);
    assert.equal(res2.alreadyRevoked, true);

    const resUnsupported = await revokeProviderTokens({
      providerId: 'notion',
      accessToken: 'secret_notion_token',
      fetchImpl: mockFetch,
    });
    assert.equal(resUnsupported.supported, false);
    assert.equal(resUnsupported.revoked, false);
  });
});

describe('DELETE /api/auth/account upstream revocation & full Firestore purge', () => {
  let server: http.Server;
  let port = 0;

  const revokedProviders: Array<{ providerId: string; refreshToken?: string | null; accessToken?: string | null }> = [];
  const canceledStripeSubs: string[] = [];
  let revokedLicensesForUid: string | null = null;
  let purgedFirestoreUid: string | null = null;
  let deletedFirebaseUid: string | null = null;

  const mockUser: UserDocument = {
    uid: 'uid-delete-test-1',
    email: 'dougie@helmplanner.com',
    displayName: 'Dougie',
    photoURL: null,
    provider: 'google.com',
    cloudSyncEnabled: true,
    cloudBackupUpdatedAt: '2026-12-01T12:00:00.000Z',
    licenseKey: 'HELM-TEST-KEY',
    stripeCustomerId: 'cus_test_123',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
  };

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/auth',
      createAuthApiRouter({
        requireAuth: async (req, _res, next) => {
          req.authUser = mockUser;
          next();
        },
        loadCloudBackup: async (uid) => {
          assert.equal(uid, mockUser.uid);
          return {
            meta: {
              hasBackup: true,
              updatedAt: '2026-12-01T12:00:00.000Z',
              deviceName: 'MacBook Pro',
              settingsCount: 1,
              integrationsCount: 2,
              icsFeedsCount: 0,
              aiAgentsCount: 0,
              tasksCount: 0,
              calendarBlocksCount: 0,
              goalsCount: 0,
              focusSessionsCount: 0,
              detourStatsCount: 0,
              snapshotVersion: 3,
            },
            snapshot: {
              version: 3,
              oauthConnections: [
                {
                  id: 'google_calendar',
                  providerId: 'google_calendar',
                  accessToken: 'ya29.backup_gcal_access',
                  refreshToken: '1//0g_backup_gcal_refresh',
                },
                {
                  id: 'notion',
                  providerId: 'notion',
                  accessToken: 'secret_notion_access',
                  refreshToken: null,
                },
              ],
            },
          };
        },
        getProvider: async () => null,
        revokeProviderTokens: async (input) => {
          revokedProviders.push({
            providerId: input.providerId,
            refreshToken: input.refreshToken,
            accessToken: input.accessToken,
          });
          if (input.providerId === 'notion') {
            return { provider: 'notion', supported: false, revoked: false };
          }
          return { provider: input.providerId, supported: true, revoked: true };
        },
        revokeUserLicenses: async (uid) => {
          revokedLicensesForUid = uid;
          return [
            {
              licenseKey: 'HELM-TEST-KEY',
              userId: uid,
              email: mockUser.email,
              plan: 'pro_annual',
              status: 'active',
              stripeCustomerId: 'cus_test_123',
              stripeSubscriptionId: 'sub_test_456',
              stripeCheckoutSessionId: null,
              currentPeriodEnd: null,
              trialEndsAt: null,
              maxDevices: 5,
              devices: [],
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-12-01T12:00:00.000Z',
            },
          ];
        },
        cancelStripeSubscriptionIfActive: async (subId) => {
          if (subId) canceledStripeSubs.push(subId);
        },
        deleteUserAccountData: async (uid) => {
          purgedFirestoreUid = uid;
          return { deletedDesktopAuthClaims: 2 };
        },
        deleteFirebaseUser: async (uid) => {
          deletedFirebaseUid = uid;
        },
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

  it('revokes upstream OAuth tokens from cloud backup + body, cancels Stripe, purges Firestore records, and deletes Firebase user', async () => {
    const res = await httpRequest({
      port,
      method: 'DELETE',
      path: '/api/auth/account',
      body: {
        oauthTokensToRevoke: [
          {
            providerId: 'slack',
            accessToken: 'xoxp-local-only-slack-token',
          },
        ],
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    const json = JSON.parse(res.body) as {
      deleted: boolean;
      oauthRevocation: { attempted: number; revoked: number; unsupported: number; failed: number };
      purgedDesktopAuthClaims: number;
    };

    assert.equal(json.deleted, true);
    assert.deepEqual(json.oauthRevocation, {
      attempted: 3,
      revoked: 2, // google_calendar + slack
      unsupported: 1, // notion
      failed: 0,
    });
    assert.equal(json.purgedDesktopAuthClaims, 2);

    // Ensure response body contains zero token values
    assert.equal(res.body.includes('1//0g_backup_gcal_refresh'), false);
    assert.equal(res.body.includes('xoxp-local-only-slack-token'), false);

    assert.deepEqual(
      revokedProviders.map((r) => r.providerId).sort(),
      ['google_calendar', 'notion', 'slack'],
    );
    assert.equal(revokedLicensesForUid, mockUser.uid);
    assert.deepEqual(canceledStripeSubs, ['sub_test_456']);
    assert.equal(purgedFirestoreUid, mockUser.uid);
    assert.equal(deletedFirebaseUid, mockUser.uid);
  });
});

describe('Mobile & Desktop sign-in handoff invariants', () => {
  it('hides .plan-pill[hidden] and deduplicates mobile handoff in public/login.html', () => {
    const loginHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/login.html'), 'utf8');
    assert.match(loginHtml, /\.plan-pill\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
    assert.match(loginHtml, /\.sub-detail-row\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
    assert.match(loginHtml, /\.sub-actions-stack\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
    assert.match(loginHtml, /async function triggerAutoHandoff\(user\)/);
    assert.match(loginHtml, /pendingHandoffCallback/);
    assert.match(loginHtml, /parsed\.protocol === 'helm:' \|\| parsed\.protocol === 'exp:'/);
  });

  it('renders clean Helm Continue redirect view, button loader, secondary Open Helm Web rule, and outside Delete Account button', () => {
    const loginHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/login.html'), 'utf8');
    assert.match(loginHtml, /headingEl\.textContent = 'Helm Continue'/);
    assert.match(loginHtml, /<span id="continue-desktop-btn-label">Continue to Helm Desktop<\/span>/);
    assert.match(loginHtml, /continueAccountSub\.textContent = `As \$\{accountLabel\}`/);
    assert.match(loginHtml, /id="back-to-account-btn"[\s\S]*?Back to account/);
    assert.match(loginHtml, /<progress id="continue-btn-spinner" aria-label="Loading" class="btn-spinner" hidden><\/progress>/);
    assert.match(loginHtml, /function syncOpenWebButtonPriority\(\)/);
    assert.match(loginHtml, /window\.location\.replace\(targetUrl\)/);

    // Delete account button must live outside .auth-card
    const authCardEndIdx = loginHtml.indexOf('<div id="delete-account-outside-wrap"');
    const deleteBtnIdx = loginHtml.indexOf('id="delete-account-btn"');
    assert.ok(authCardEndIdx > 0 && deleteBtnIdx > authCardEndIdx);
  });
});
