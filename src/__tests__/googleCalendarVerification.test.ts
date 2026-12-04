import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from '../app.js';
import { createOAuthRouter } from '../routes/oauth.js';
import { parseProvidersCsv } from '../services/csv.js';
import {
  GOOGLE_CALENDAR_MINIMAL_SCOPES,
  GOOGLE_OAUTH_VERIFICATION_URLS,
  buildOAuthCallbackRedirectUri,
  isUnderVerifiedDomain,
  resolveMinimalGoogleCalendarScopes,
  validateGoogleCalendarScopes,
} from '../services/googleCalendarPolicy.js';
import type { OAuthProviderConfig } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const websiteRoot = path.resolve(__dirname, '../..');
const csvPath = path.join(websiteRoot, 'data', 'providers.csv');

function rawHttpGet(
  port: number,
  urlPath: string,
  headers: Record<string, string>,
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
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
    req.end();
  });
}

describe('Google Calendar minimal OAuth scopes & domain verification (APO-28)', () => {
  it('locks data/providers.csv google_calendar to minimal scopes without broad calendar scope', () => {
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const parsed = parseProvidersCsv(csvContent);
    assert.equal(parsed.errors.length, 0);

    const gcalRow = parsed.rows.find((r) => r.providerId === 'google_calendar');
    assert.ok(gcalRow, 'Expected google_calendar row in data/providers.csv');
    const csvScopes: readonly string[] = gcalRow.data.scopes;
    assert.ok(
      !csvScopes.includes('https://www.googleapis.com/auth/calendar'),
      'Broad https://www.googleapis.com/auth/calendar scope must never be requested',
    );
    assert.deepEqual(csvScopes, [...GOOGLE_CALENDAR_MINIMAL_SCOPES]);
    assert.equal(validateGoogleCalendarScopes(csvScopes).ok, true);
  });

  it('rejects broad or unused Google Calendar scopes in policy validation and strips them at runtime', () => {
    const broadCheck = validateGoogleCalendarScopes([
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/calendar.events',
    ]);
    assert.equal(broadCheck.ok, false);
    assert.deepEqual(broadCheck.disallowedScopes, ['https://www.googleapis.com/auth/calendar']);

    const readonlyCheck = validateGoogleCalendarScopes([
      'https://www.googleapis.com/auth/calendar.readonly',
    ]);
    assert.equal(readonlyCheck.ok, false);
    assert.deepEqual(readonlyCheck.disallowedScopes, [
      'https://www.googleapis.com/auth/calendar.readonly',
    ]);
    assert.deepEqual(readonlyCheck.missingRequiredScopes, [
      'https://www.googleapis.com/auth/calendar.events',
    ]);

    const resolvedFromBroad = resolveMinimalGoogleCalendarScopes([
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/calendar.events',
    ]);
    assert.deepEqual(resolvedFromBroad.strippedScopes, [
      'https://www.googleapis.com/auth/calendar',
    ]);
    assert.deepEqual(resolvedFromBroad.scopes, [...GOOGLE_CALENDAR_MINIMAL_SCOPES]);

    const resolvedFromOnlyBroad = resolveMinimalGoogleCalendarScopes([
      'https://www.googleapis.com/auth/calendar',
    ]);
    assert.deepEqual(resolvedFromOnlyBroad.scopes, [...GOOGLE_CALENDAR_MINIMAL_SCOPES]);
  });

  it('uses query-free redirect_uri for Google OAuth providers and preserves query param for non-Google providers', () => {
    assert.equal(
      buildOAuthCallbackRedirectUri({
        protocol: 'https',
        host: 'auth.helmplanner.com',
        providerId: 'google_calendar',
        authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      }),
      'https://auth.helmplanner.com/oauth/callback',
    );
    assert.equal(
      buildOAuthCallbackRedirectUri({
        protocol: 'https',
        host: 'auth.helmplanner.com',
        providerId: 'notion',
        authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
      }),
      'https://auth.helmplanner.com/oauth/callback?provider=notion',
    );
  });

  it('verifies all Google OAuth consent, redirect, homepage, and policy URLs live under helmplanner.com', () => {
    for (const url of [
      GOOGLE_OAUTH_VERIFICATION_URLS.homepageUrl,
      GOOGLE_OAUTH_VERIFICATION_URLS.privacyPolicyUrl,
      GOOGLE_OAUTH_VERIFICATION_URLS.privacyPolicyHtmlUrl,
      GOOGLE_OAUTH_VERIFICATION_URLS.termsOfServiceUrl,
      GOOGLE_OAUTH_VERIFICATION_URLS.oauthRedirectUri,
    ]) {
      assert.equal(isUnderVerifiedDomain(url), true, `Expected ${url} to be under helmplanner.com`);
    }
    assert.equal(isUnderVerifiedDomain('https://helm.app/privacy'), false);
    assert.equal(isUnderVerifiedDomain('http://www.helmplanner.com'), false);
  });
});

describe('OAuth broker runtime enforcement & public verification endpoints (APO-28)', () => {
  let oauthServer: http.Server;
  let oauthPort = 0;
  let siteServer: http.Server;
  let sitePort = 0;
  let lastExchangedRedirectUri = '';

  const staleBroadGoogleCalendarProvider: OAuthProviderConfig = {
    id: 'google_calendar',
    name: 'Google Calendar',
    authType: 'oauth2',
    clientId: 'test-gcal-client-id.apps.googleusercontent.com',
    clientSecret: 'test-gcal-client-secret',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    // Simulate a legacy Firestore document that still has broad `calendar` scope
    scopes: [
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/calendar.events',
    ],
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

  const notionProvider: OAuthProviderConfig = {
    id: 'notion',
    name: 'Notion',
    authType: 'oauth2',
    clientId: 'test-notion-client',
    clientSecret: 'test-notion-secret',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scopes: [],
    scopeSeparator: ' ',
    authMethod: 'basic_header',
    contentType: 'json',
    extraAuthParams: { owner: 'user' },
    tokenPath: 'access_token',
    pkce: false,
    apiKeyDocsUrl: '',
    apiKeyHeader: '',
    enabled: true,
  };

  before(async () => {
    const oauthApp = express();
    oauthApp.set('trust proxy', true);
    oauthApp.use(
      '/oauth',
      createOAuthRouter({
        getProvider: async (id) => {
          if (id === 'google_calendar') return staleBroadGoogleCalendarProvider;
          if (id === 'notion') return notionProvider;
          return null;
        },
        signOAuthState: (claims) => Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url'),
        verifyOAuthState: (token) => {
          const parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as {
            providerId: string;
            port?: number;
            clientState?: string;
            pkceId?: string;
          };
          return {
            ...parsed,
            exp: Math.floor(Date.now() / 1000) + 600,
          };
        },
        exchangeAuthorizationCode: async (_provider, _code, redirectUri) => {
          lastExchangedRedirectUri = redirectUri;
          return {
            access_token: 'mock-access-token',
            refresh_token: 'mock-refresh-token',
            expires_in: 3600,
            raw: {},
          };
        },
        createClaimCode: async () => ({ claimId: 'claim-test-123', expiresAt: new Date() }),
      }),
    );

    oauthServer = oauthApp.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => oauthServer.once('listening', () => resolve()));
    const oauthAddr = oauthServer.address();
    assert.ok(oauthAddr && typeof oauthAddr === 'object');
    oauthPort = oauthAddr.port;

    const siteApp = createApp();
    siteServer = siteApp.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => siteServer.once('listening', () => resolve()));
    const siteAddr = siteServer.address();
    assert.ok(siteAddr && typeof siteAddr === 'object');
    sitePort = siteAddr.port;
  });

  after(async () => {
    await new Promise<void>((resolve) => oauthServer.close(() => resolve()));
    await new Promise<void>((resolve) => siteServer.close(() => resolve()));
  });

  it('strips broad calendar scope on /oauth/start and uses clean https://auth.helmplanner.com/oauth/callback', async () => {
    const res = await rawHttpGet(
      oauthPort,
      '/oauth/start?provider=google_calendar&port=13791&state=cli-state',
      {
        Host: 'auth.helmplanner.com',
        'X-Forwarded-Proto': 'https',
      },
    );
    assert.equal(res.statusCode, 302);

    const location = typeof res.headers.location === 'string' ? res.headers.location : '';
    assert.ok(location, 'Expected redirect Location header');
    const authUrl = new URL(location);

    assert.equal(authUrl.origin, 'https://accounts.google.com');
    assert.equal(
      authUrl.searchParams.get('redirect_uri'),
      'https://auth.helmplanner.com/oauth/callback',
    );
    assert.equal(authUrl.searchParams.get('redirect_uri')?.includes('?'), false);

    const requestedScopes: readonly string[] = (authUrl.searchParams.get('scope') ?? '')
      .split(' ')
      .filter(Boolean);
    assert.equal(requestedScopes.includes('https://www.googleapis.com/auth/calendar'), false);
    assert.deepEqual(requestedScopes, [...GOOGLE_CALENDAR_MINIMAL_SCOPES]);

    const signedState = authUrl.searchParams.get('state');
    assert.ok(signedState);

    // Complete /oauth/callback WITHOUT ?provider= query parameter (Google OAuth 2.0 requirement)
    const cbRes = await rawHttpGet(
      oauthPort,
      `/oauth/callback?code=google-auth-code&state=${encodeURIComponent(signedState)}`,
      {
        Host: 'auth.helmplanner.com',
        'X-Forwarded-Proto': 'https',
      },
    );
    assert.equal(cbRes.statusCode, 302);
    assert.equal(lastExchangedRedirectUri, 'https://auth.helmplanner.com/oauth/callback');

    const desktopRedirect = typeof cbRes.headers.location === 'string' ? cbRes.headers.location : '';
    assert.ok(desktopRedirect);
    const desktopUrl = new URL(desktopRedirect);
    assert.equal(desktopUrl.origin, 'http://127.0.0.1:13791');
    assert.equal(desktopUrl.pathname, '/callback');
    assert.equal(desktopUrl.searchParams.get('claim_id'), 'claim-test-123');
    assert.equal(desktopUrl.searchParams.get('state'), 'cli-state');
    assert.equal(desktopRedirect.includes('mock-access-token'), false);
  });

  it('preserves ?provider=<id> redirect_uri for non-Google providers', async () => {
    const res = await rawHttpGet(oauthPort, '/oauth/start?provider=notion&port=13791', {
      Host: 'auth.helmplanner.com',
      'X-Forwarded-Proto': 'https',
    });
    assert.equal(res.statusCode, 302);
    const location = typeof res.headers.location === 'string' ? res.headers.location : '';
    assert.ok(location);
    const authUrl = new URL(location);
    assert.equal(
      authUrl.searchParams.get('redirect_uri'),
      'https://auth.helmplanner.com/oauth/callback?provider=notion',
    );
  });

  it('serves a public homepage, privacy policy, terms, and brand logo on www.helmplanner.com with no auth wall', async () => {
    const homeRes = await rawHttpGet(sitePort, '/', {
      Host: 'www.helmplanner.com',
    });
    assert.equal(homeRes.statusCode, 200);
    const homeHtml = homeRes.body;
    assert.match(homeHtml, /<span class="brand-wordmark-text">helm<\/span>/i);
    assert.match(homeHtml, /\/assets\/helm-logo\.svg/);
    assert.match(homeHtml, /href="\/privacy\.html"/);
    assert.match(homeHtml, /href="\/terms\.html"/);
    assert.match(homeHtml, /href="\/contact"/);
    assert.doesNotMatch(homeHtml, /support@helmplanner\.com/i);
    assert.equal(homeHtml.includes('helm.app'), false, 'Homepage must not reference stale helm.app domain');

    for (const privacyPath of ['/privacy', '/privacy.html']) {
      const privacyRes = await rawHttpGet(sitePort, privacyPath, {
        Host: 'www.helmplanner.com',
      });
      assert.equal(privacyRes.statusCode, 200, `Expected 200 for ${privacyPath}`);
      const privacyHtml = privacyRes.body;
      assert.match(privacyHtml, /Google API Services User Data Policy/i);
      assert.match(privacyHtml, /Limited Use/i);
      assert.match(privacyHtml, /privacy@helmplanner\.com/);
    }

    const termsRes = await rawHttpGet(sitePort, '/terms', {
      Host: 'www.helmplanner.com',
    });
    assert.equal(termsRes.statusCode, 200);

    const logoRes = await rawHttpGet(sitePort, '/assets/helm-logo.svg', {
      Host: 'www.helmplanner.com',
    });
    assert.equal(logoRes.statusCode, 200);
    assert.match(String(logoRes.headers['content-type'] ?? ''), /image\/svg\+xml/);
  });
});
