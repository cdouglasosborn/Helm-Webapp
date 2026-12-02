import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import { INTEGRATIONS } from '../data/integrations.js';
import { createIntegrationsRouter } from '../routes/integrations.js';
import { createOAuthRouter } from '../routes/oauth.js';
import { OAuthUpstreamError, classifyRefreshFailure } from '../services/oauthExchange.js';

async function withServer(
  router: express.Router,
  mountPath: string,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(mountPath, router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Helm Website integration buckets & refresh codes (APO-43)', () => {
  it('classifies all 37 integrations into 11 Tier 1, 13 Tier 2, and 13 Tier 3 with accurate twoWaySync flags', () => {
    assert.equal(INTEGRATIONS.length, 37);
    const tier1 = INTEGRATIONS.filter((i) => i.tier === 1);
    const tier2 = INTEGRATIONS.filter((i) => i.tier === 2);
    const tier3 = INTEGRATIONS.filter((i) => i.tier === 3);

    assert.equal(tier1.length, 11);
    assert.equal(tier2.length, 13);
    assert.equal(tier3.length, 13);

    for (const item of [...tier2, ...tier3]) {
      assert.equal(item.capabilities.twoWaySync, false, `${item.id} must not claim 2-way sync`);
      assert.notEqual(item.capabilityBadge, '2-Way Sync', `${item.id} badge must not say 2-Way Sync`);
    }
  });

  it('renders Search · Calendar (Read) instead of 2-Way Sync on Tier 2 integration pages', async () => {
    await withServer(createIntegrationsRouter(), '/integrations', async (baseUrl) => {
      for (const slug of ['notion', 'clickup', 'trello']) {
        const res = await fetch(`${baseUrl}/integrations/${slug}`);
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.ok(html.includes('Search · Calendar (Read)'), `${slug} should advertise Search · Calendar (Read)`);
        assert.ok(!html.includes('>2-Way Sync On<'), `${slug} must not render 2-Way Sync On`);
      }

      const gmailRes = await fetch(`${baseUrl}/integrations/gmail`);
      assert.equal(gmailRes.status, 200);
      const gmailHtml = await gmailRes.text();
      assert.ok(gmailHtml.includes('v1.1 (CASA-gated)'));
    });
  });

  it('maps upstream OAuth refresh errors into structured reason codes', () => {
    assert.deepEqual(
      classifyRefreshFailure(
        new OAuthUpstreamError('invalid_grant', 400, { error: 'invalid_grant' }, 400, 'invalid_grant'),
      ),
      { errorCode: 'token_expired', httpStatus: 401 },
    );

    assert.deepEqual(
      classifyRefreshFailure(
        new OAuthUpstreamError(
          'insufficient_scope',
          400,
          { error: 'insufficient_scope' },
          403,
          'insufficient_scope',
        ),
      ),
      { errorCode: 'scope_changed', httpStatus: 401 },
    );

    assert.deepEqual(
      classifyRefreshFailure(
        new OAuthUpstreamError(
          'Token revoked by workspace admin',
          400,
          { error: 'access_denied' },
          403,
          'access_denied',
        ),
      ),
      { errorCode: 'access_revoked', httpStatus: 401 },
    );

    assert.deepEqual(
      classifyRefreshFailure(new OAuthUpstreamError('HTTP 503', 502, {}, 503)),
      { errorCode: 'refresh_failed', httpStatus: 502 },
    );
  });

  it('blocks restricted Google providers on /oauth/start and /oauth/refresh when ENABLE_RESTRICTED_GOOGLE_SCOPES is false', async () => {
    await withServer(createOAuthRouter(), '/oauth', async (baseUrl) => {
      const startGmail = await fetch(`${baseUrl}/oauth/start?provider=gmail&port=13791`);
      assert.equal(startGmail.status, 403);
      const startBody = (await startGmail.json()) as { error?: string };
      assert.equal(startBody.error, 'restricted_scope_disabled');

      const refreshDrive = await fetch(`${baseUrl}/oauth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'google_drive', refresh_token: 'rt-123' }),
      });
      assert.equal(refreshDrive.status, 403);
      const refreshBody = (await refreshDrive.json()) as { error?: string };
      assert.equal(refreshBody.error, 'restricted_scope_disabled');
    });
  });
});
