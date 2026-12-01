import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from '../config.js';
import { createOAuthRouter } from '../routes/oauth.js';
import { parseProvidersCsv } from '../services/csv.js';
import {
  findRestrictedGoogleScopes,
  findRestrictedGoogleScopesInExtraParams,
  isRestrictedGoogleProviderId,
  isRestrictedGoogleScope,
  resolveAllowedProviderScopes,
} from '../services/googleScopes.js';
import type { OAuthProviderConfig } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const websiteRoot = path.resolve(__dirname, '../..');
const csvPath = path.join(websiteRoot, 'data', 'providers.csv');

function makeGoogleProvider(overrides: Partial<OAuthProviderConfig>): OAuthProviderConfig {
  return {
    id: 'google_calendar',
    name: 'Google Calendar',
    authType: 'oauth2',
    clientId: 'test-client-id.apps.googleusercontent.com',
    clientSecret: 'test-client-secret',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/userinfo.email',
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
    ...overrides,
  };
}

describe('Google Restricted Scope guard (APO-27 / CASA Tier 2 avoidance)', () => {
  it('defaults ENABLE_RESTRICTED_GOOGLE_SCOPES to false', () => {
    assert.equal(config.enableRestrictedGoogleScopes, false);
  });

  it('classifies all CASA-triggering Gmail and Drive scopes as restricted and allows Sensitive/Non-sensitive scopes', () => {
    const restricted = [
      'https://mail.google.com/',
      'https://mail.google.com',
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.insert',
      'https://www.googleapis.com/auth/gmail.metadata',
      'https://www.googleapis.com/auth/gmail.settings.basic',
      'https://www.googleapis.com/auth/gmail.settings.sharing',
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.metadata.readonly',
    ];
    for (const scope of restricted) {
      assert.equal(isRestrictedGoogleScope(scope), true, `Expected ${scope} to be restricted`);
    }

    const allowed = [
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/tasks',
      'https://www.googleapis.com/auth/tasks.readonly',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.labels',
      'https://www.googleapis.com/auth/userinfo.email',
      'openid',
    ];
    for (const scope of allowed) {
      assert.equal(isRestrictedGoogleScope(scope), false, `Expected ${scope} NOT to be restricted`);
    }

    assert.equal(isRestrictedGoogleProviderId('gmail'), true);
    assert.equal(isRestrictedGoogleProviderId('google_drive'), true);
    assert.equal(isRestrictedGoogleProviderId('google_calendar'), false);
    assert.equal(isRestrictedGoogleProviderId('google_tasks'), false);
  });

  it('contains zero Restricted Google OAuth scopes in data/providers.csv', () => {
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const parsed = parseProvidersCsv(csvContent);
    assert.equal(parsed.errors.length, 0, `CSV parse errors: ${JSON.stringify(parsed.errors)}`);

    for (const row of parsed.rows) {
      const restricted = findRestrictedGoogleScopes(row.data.scopes);
      assert.deepEqual(
        restricted,
        [],
        `Provider "${row.providerId}" in data/providers.csv must not declare restricted scopes: ${restricted.join(', ')}`,
      );
    }

    const byId = new Map(parsed.rows.map((r) => [r.providerId, r.data]));
    const gmail = byId.get('gmail');
    const drive = byId.get('google_drive');
    const calendar = byId.get('google_calendar');
    const tasks = byId.get('google_tasks');

    assert.ok(gmail);
    assert.equal(gmail.enabled, false);
    assert.deepEqual(gmail.scopes, []);

    assert.ok(drive);
    assert.equal(drive.enabled, false);
    assert.deepEqual(drive.scopes, []);

    assert.ok(calendar);
    assert.deepEqual(calendar.scopes, [
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/userinfo.email',
    ]);

    assert.ok(tasks);
    assert.deepEqual(tasks.scopes, [
      'https://www.googleapis.com/auth/tasks',
      'https://www.googleapis.com/auth/userinfo.email',
    ]);
  });

  it('strips stray restricted scopes from non-restricted Google providers when flag is false', () => {
    const misconfiguredCalendar = makeGoogleProvider({
      id: 'google_calendar',
      scopes: [
        'https://www.googleapis.com/auth/calendar.events',
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/drive.readonly',
      ],
    });

    const result = resolveAllowedProviderScopes(misconfiguredCalendar, {
      enableRestrictedGoogleScopes: false,
    });
    assert.equal(result.allowed, true);
    assert.deepEqual(result.scopes, ['https://www.googleapis.com/auth/calendar.events']);
    assert.deepEqual(result.blockedScopes, [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
    ]);
  });
});

describe('OAuth broker HTTP enforcement for Restricted Google scopes', () => {
  const providers = new Map<string, OAuthProviderConfig>([
    [
      'gmail',
      makeGoogleProvider({
        id: 'gmail',
        name: 'Gmail',
        scopes: [
          'https://www.googleapis.com/auth/gmail.modify',
          'https://www.googleapis.com/auth/userinfo.email',
        ],
      }),
    ],
    [
      'google_drive',
      makeGoogleProvider({
        id: 'google_drive',
        name: 'Google Drive',
        scopes: [
          'https://www.googleapis.com/auth/drive.readonly',
          'https://www.googleapis.com/auth/userinfo.email',
        ],
      }),
    ],
    [
      'google_calendar',
      makeGoogleProvider({
        id: 'google_calendar',
        name: 'Google Calendar',
        scopes: [
          'https://www.googleapis.com/auth/calendar.events',
          'https://www.googleapis.com/auth/gmail.readonly',
          'https://www.googleapis.com/auth/userinfo.email',
        ],
        extraAuthParams: {
          access_type: 'offline',
          prompt: 'consent',
          scope: 'https://www.googleapis.com/auth/drive https://mail.google.com/',
        },
      }),
    ],
    [
      'google_tasks',
      makeGoogleProvider({
        id: 'google_tasks',
        name: 'Google Tasks',
        scopes: [
          'https://www.googleapis.com/auth/tasks',
          'https://www.googleapis.com/auth/userinfo.email',
        ],
      }),
    ],
  ]);

  let serverRestrictedOff: http.Server;
  let baseUrlOff = '';
  let serverRestrictedOn: http.Server;
  let baseUrlOn = '';

  before(async () => {
    const appOff = express();
    appOff.use(express.json());
    appOff.use(
      '/oauth',
      createOAuthRouter({
        getProvider: async (id) => providers.get(id) ?? null,
        recordProviderInterest: async () => {},
        signOAuthState: () => 'signed-test-state',
        enableRestrictedGoogleScopes: false,
      }),
    );
    serverRestrictedOff = appOff.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => serverRestrictedOff.once('listening', () => resolve()));
    const addrOff = serverRestrictedOff.address();
    assert.ok(addrOff && typeof addrOff === 'object');
    baseUrlOff = `http://127.0.0.1:${addrOff.port}`;

    const appOn = express();
    appOn.use(express.json());
    appOn.use(
      '/oauth',
      createOAuthRouter({
        getProvider: async (id) => providers.get(id) ?? null,
        recordProviderInterest: async () => {},
        signOAuthState: () => 'signed-test-state',
        enableRestrictedGoogleScopes: true,
      }),
    );
    serverRestrictedOn = appOn.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => serverRestrictedOn.once('listening', () => resolve()));
    const addrOn = serverRestrictedOn.address();
    assert.ok(addrOn && typeof addrOn === 'object');
    baseUrlOn = `http://127.0.0.1:${addrOn.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => serverRestrictedOff.close(() => resolve()));
    await new Promise<void>((resolve) => serverRestrictedOn.close(() => resolve()));
  });

  it('blocks /oauth/start for gmail and google_drive without redirecting to Google when flag is false', async () => {
    for (const id of ['gmail', 'google_drive']) {
      const res = await fetch(`${baseUrlOff}/oauth/start?provider=${id}`, { redirect: 'manual' });
      assert.equal(res.status, 403, `Expected 403 for ${id}`);
      assert.equal(res.headers.get('location'), null, `Must not redirect ${id} to Google`);
    }
  });

  it('blocks /oauth/refresh for gmail and google_drive when flag is false', async () => {
    for (const id of ['gmail', 'google_drive']) {
      const res = await fetch(`${baseUrlOff}/oauth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: id, refresh_token: 'dummy-refresh-token' }),
      });
      assert.equal(res.status, 403, `Expected 403 on refresh for ${id}`);
      const json = (await res.json()) as { error?: string };
      assert.equal(json.error, 'restricted_scope_disabled');
    }
  });

  it('strips restricted scopes from google_calendar and allows google_tasks when flag is false', async () => {
    const calRes = await fetch(`${baseUrlOff}/oauth/start?provider=google_calendar`, {
      redirect: 'manual',
    });
    assert.equal(calRes.status, 302);
    const calLocation = calRes.headers.get('location');
    assert.ok(calLocation);
    const calUrl = new URL(calLocation);
    const calScopes = (calUrl.searchParams.get('scope') ?? '').split(/\s+/).filter(Boolean);
    assert.deepEqual(calScopes, [
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/userinfo.email',
    ]);
    assert.deepEqual(findRestrictedGoogleScopes(calScopes), []);
    assert.deepEqual(
      findRestrictedGoogleScopesInExtraParams({
        access_type: 'offline',
        scope: 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/calendar.events',
      }),
      ['https://www.googleapis.com/auth/drive'],
    );

    const tasksRes = await fetch(`${baseUrlOff}/oauth/start?provider=google_tasks`, {
      redirect: 'manual',
    });
    assert.equal(tasksRes.status, 302);
    const tasksUrl = new URL(tasksRes.headers.get('location')!);
    const tasksScopes = (tasksUrl.searchParams.get('scope') ?? '').split(/\s+/).filter(Boolean);
    assert.deepEqual(tasksScopes, [
      'https://www.googleapis.com/auth/tasks',
      'https://www.googleapis.com/auth/userinfo.email',
    ]);
  });

  it('allows gmail OAuth redirect only when ENABLE_RESTRICTED_GOOGLE_SCOPES is explicitly enabled', async () => {
    const res = await fetch(`${baseUrlOn}/oauth/start?provider=gmail`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    const location = res.headers.get('location');
    assert.ok(location);
    const url = new URL(location);
    assert.match(url.searchParams.get('scope') ?? '', /gmail\.modify/);
  });
});
