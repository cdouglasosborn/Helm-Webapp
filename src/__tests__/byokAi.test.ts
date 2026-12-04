import assert from 'node:assert/strict';
import express, { type NextFunction, type Response } from 'express';
import http from 'node:http';
import { afterEach, describe, it } from 'node:test';
import type { PublicByokAiState } from '../db/byokKeys.js';
import { stripSnapshotSecrets } from '../db/users.js';
import type { AuthenticatedRequest } from '../middleware/requireAuth.js';
import { createByokAiApiRouter } from '../routes/byokAi.js';
import { createCloudSyncApiRouter } from '../routes/cloudSync.js';
import type { UserDocument } from '../types.js';

function requestJson(
  port: number,
  method: string,
  reqPath: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
          });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function fakeUser(uid = 'user-1'): UserDocument {
  return {
    uid,
    email: 'pro@helmplanner.com',
    displayName: 'Pro User',
    photoURL: null,
    provider: 'google.com',
    cloudSyncEnabled: true,
    cloudBackupUpdatedAt: null,
    licenseKey: null,
    stripeCustomerId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('ADR-003 Server Proxy & Secret Isolation', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) {
        await new Promise<void>((resolve) => s.close(() => resolve()));
      }
    }
  });

  async function listenApp(app: express.Express): Promise<number> {
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    return addr.port;
  }

  it('rejects unauthenticated requests (401) and Free users (403 pro_required) on /api/ai/byok/*', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/ai/byok',
      createByokAiApiRouter({
        requireAuthMiddleware: async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
          if (req.header('x-test-auth') !== 'ok') {
            res.status(401).json({ error: 'unauthorized' });
            return;
          }
          req.authUser = fakeUser('free-user');
          next();
        },
        isUserEntitled: async () => false,
      }),
    );

    const port = await listenApp(app);

    const unauth = await requestJson(port, 'GET', '/api/ai/byok/status');
    assert.equal(unauth.statusCode, 401);

    const freeGet = await requestJson(port, 'GET', '/api/ai/byok/status', undefined, {
      'x-test-auth': 'ok',
    });
    assert.equal(freeGet.statusCode, 403);
    assert.equal(freeGet.json['error'], 'pro_required');

    const freePost = await requestJson(
      port,
      'POST',
      '/api/ai/byok/complete',
      { prompt: 'Hello Pip' },
      { 'x-test-auth': 'ok' },
    );
    assert.equal(freePost.statusCode, 403);
    assert.equal(freePost.json['error'], 'pro_required');
  });

  it('keeps raw keys out of status/PUT responses, executes completion, and enforces rate limit', async () => {
    const storedKeys: Record<string, { apiKey: string; model: string }> = {};
    let state: PublicByokAiState = {
      activeAgentId: null,
      agents: [
        {
          id: 'gemini',
          name: 'Google Gemini',
          providerLabel: 'Google AI Studio',
          defaultModel: 'gemini-2.5-flash',
          model: 'gemini-2.5-flash',
          enabled: false,
          isActive: false,
          hasApiKey: false,
          keySuffix: null,
          envKeyDetected: false,
          lastError: null,
        },
      ],
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/api/ai/byok',
      createByokAiApiRouter({
        requireAuthMiddleware: async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
          req.authUser = fakeUser('pro-user');
          next();
        },
        isUserEntitled: async () => true,
        getUserByokAiState: async () => state,
        configureUserByokAgent: async (_uid, input) => {
          if (input.apiKey) {
            storedKeys[input.id] = {
              apiKey: input.apiKey,
              model: input.model ?? 'gemini-2.5-flash',
            };
          }
          state = {
            activeAgentId: input.setActive ? input.id : state.activeAgentId,
            agents: state.agents.map((a) =>
              a.id === input.id
                ? {
                    ...a,
                    hasApiKey: Boolean(storedKeys[input.id]),
                    keySuffix: storedKeys[input.id]?.apiKey.slice(-4) ?? null,
                    enabled: Boolean(input.setActive || input.enabled),
                    isActive: Boolean(input.setActive),
                  }
                : a,
            ),
          };
          return state;
        },
        resolveUserByokCredentials: async (_uid, requested) => {
          const id = requested ?? state.activeAgentId ?? 'gemini';
          const found = storedKeys[id];
          return found ? { agentId: id, apiKey: found.apiKey, model: found.model } : null;
        },
        callProvider: async (agentId, apiKey, model, prompt) => {
          assert.equal(apiKey, 'AIzaSuperSecretKey9876');
          return `Reply from ${agentId}/${model}: ${prompt}`;
        },
      }),
    );

    const port = await listenApp(app);

    const putRes = await requestJson(port, 'PUT', '/api/ai/byok/key', {
      id: 'gemini',
      apiKey: 'AIzaSuperSecretKey9876',
      setActive: true,
    });
    assert.equal(putRes.statusCode, 200);
    const serializedPut = JSON.stringify(putRes.json);
    assert.doesNotMatch(serializedPut, /AIzaSuperSecretKey9876/);
    assert.match(serializedPut, /"keySuffix":"9876"/);

    const completeRes = await requestJson(port, 'POST', '/api/ai/byok/complete', {
      prompt: 'Break down Q4 review',
    });
    assert.equal(completeRes.statusCode, 200);
    assert.equal(completeRes.json['agentId'], 'gemini');
    assert.match(String(completeRes.json['text']), /Reply from gemini/);
    assert.doesNotMatch(JSON.stringify(completeRes.json), /AIzaSuperSecretKey9876/);

    // Exhaust 30 req/60s budget -> 31st completion hits 429 (first completion already used 1 slot)
    for (let i = 0; i < 29; i += 1) {
      const res = await requestJson(port, 'POST', '/api/ai/byok/complete', { prompt: `hi ${i}` });
      assert.equal(res.statusCode, 200);
    }
    const limited = await requestJson(port, 'POST', '/api/ai/byok/complete', { prompt: 'over limit' });
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json['error'], 'rate_limited');
  });

  it('strips secrets and oauthConnections via stripSnapshotSecrets & ?stripSecrets=1 while passing preserveSecrets', async () => {
    const rawSnapshot: Record<string, unknown> = {
      version: 3,
      tasks: [{ id: 't1', title: 'Write ADR' }],
      icsFeeds: [{ id: 'f1', url: 'https://cal.example/a.ics' }],
      oauthConnections: [{ providerId: 'google_calendar', refreshToken: '1//secret' }],
      oauthConnectionStatuses: [{ providerId: 'google_calendar', accountLabel: 'me@example.com' }],
      secrets: { 'ai:gemini:key': 'AIzaDesktopSecret' },
    };

    const stripped = stripSnapshotSecrets(rawSnapshot);
    assert.deepEqual(stripped['secrets'], {});
    assert.deepEqual(stripped['oauthConnections'], []);
    assert.deepEqual(stripped['icsFeeds'], rawSnapshot['icsFeeds']);
    assert.deepEqual(stripped['oauthConnectionStatuses'], rawSnapshot['oauthConnectionStatuses']);

    let receivedPreserveSecrets = false;
    let receivedPreserveOAuth = false;

    const app = express();
    app.use(express.json());
    app.use(
      '/api/cloud',
      createCloudSyncApiRouter({
        requireAuthMiddleware: async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
          req.authUser = fakeUser('pro-user');
          next();
        },
        isUserEntitledToCloudSync: async () => true,
        loadCloudBackup: async () => ({
          meta: {
            hasBackup: true,
            updatedAt: '2026-12-02T12:00:00.000Z',
            deviceName: 'Helm Desktop',
            settingsCount: 1,
            integrationsCount: 1,
            icsFeedsCount: 1,
            aiAgentsCount: 1,
            tasksCount: 1,
            calendarBlocksCount: 0,
            goalsCount: 0,
            focusSessionsCount: 0,
            detourStatsCount: 0,
            snapshotVersion: 3,
          },
          snapshot: rawSnapshot,
        }),
        saveCloudBackup: async (input) => {
          receivedPreserveSecrets = Boolean(input.preserveSecrets);
          receivedPreserveOAuth = Boolean(input.preserveOAuthConnections);
          return {
            hasBackup: true,
            updatedAt: '2026-12-02T12:01:00.000Z',
            deviceName: input.deviceName,
            settingsCount: 1,
            integrationsCount: 1,
            icsFeedsCount: 1,
            aiAgentsCount: 1,
            tasksCount: 1,
            calendarBlocksCount: 0,
            goalsCount: 0,
            focusSessionsCount: 0,
            detourStatsCount: 0,
            snapshotVersion: 3,
          };
        },
      }),
    );

    const port = await listenApp(app);

    const getStripped = await requestJson(port, 'GET', '/api/cloud/backup?stripSecrets=1');
    assert.equal(getStripped.statusCode, 200);
    const snap = getStripped.json['snapshot'] as Record<string, unknown>;
    assert.deepEqual(snap['secrets'], {});
    assert.deepEqual(snap['oauthConnections'], []);
    assert.deepEqual(snap['icsFeeds'], rawSnapshot['icsFeeds']);

    const putRes = await requestJson(port, 'PUT', '/api/cloud/backup', {
      deviceName: 'Helm Web',
      expectedUpdatedAt: '2026-12-02T12:00:00.000Z',
      preserveOAuthConnections: true,
      preserveSecrets: true,
      snapshot: stripped,
    });
    assert.equal(putRes.statusCode, 200);
    assert.equal(receivedPreserveOAuth, true);
    assert.equal(receivedPreserveSecrets, true);
  });
});
