import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import { parseProvidersCsv } from '../services/csv.js';
import {
  DISALLOWED_MICROSOFT_MAIL_SCOPES,
  LEAST_PRIVILEGE_POLICIES,
  auditOAuthReadiness,
  auditProviderAgainstPolicy,
  buildEntraPublisherVerificationInfo,
} from '../services/oauthReadiness.js';
import type { OAuthProviderConfig } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const websiteRoot = path.resolve(__dirname, '../..');
const csvPath = path.join(websiteRoot, 'data', 'providers.csv');
const publicDir = path.join(websiteRoot, 'public');

describe('Third-party OAuth readiness & least-privilege audit', () => {
  it('parses data/providers.csv with zero errors and includes canonical microsoft_to_do & linear rows', () => {
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const parsed = parseProvidersCsv(csvContent);

    assert.equal(parsed.errors.length, 0);
    const ids = new Set(parsed.rows.map((r) => r.providerId));
    assert.ok(ids.has('microsoft_to_do'), 'Expected canonical microsoft_to_do providerId');
    assert.ok(!ids.has('microsoft_todo'), 'Legacy microsoft_todo typo must not exist');
    assert.ok(ids.has('linear'), 'Expected linear row in providers.csv');
    assert.ok(ids.has('slack'));
    assert.ok(ids.has('notion'));
    assert.ok(ids.has('todoist'));
  });

  it('passes least-privilege scope checks for Microsoft Graph, Slack, Notion, Linear, and Todoist in providers.csv', () => {
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const report = auditOAuthReadiness({
      csvContent,
      publicDir,
      uniqueSlackWorkspaces: 0,
    });

    assert.equal(report.csvErrors.length, 0);
    assert.equal(report.summary.policiesPassing, LEAST_PRIVILEGE_POLICIES.length);
    for (const provider of report.providers) {
      assert.equal(
        provider.leastPrivilegeOk,
        true,
        `Policy issues for ${provider.providerId}: ${provider.issues.join('; ')}`,
      );
      assert.equal(
        provider.redirectUri,
        `https://auth.helmplanner.com/oauth/callback?provider=${provider.providerId}`,
      );
    }
  });

  it('flags disallowed Microsoft mail scopes and over-privileged Slack scopes', () => {
    const mailPolicy = LEAST_PRIVILEGE_POLICIES.find((p) => p.providerId === 'outlook_calendar')!;
    const badMsProvider: OAuthProviderConfig = {
      id: 'outlook_calendar',
      name: 'Outlook Calendar',
      authType: 'oauth2',
      clientId: 'app-id',
      clientSecret: 'secret',
      authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      scopes: ['offline_access', 'User.Read', 'Calendars.ReadWrite', 'Mail.ReadWrite'],
      scopeSeparator: ' ',
      authMethod: 'body',
      contentType: 'form',
      extraAuthParams: {},
      tokenPath: 'access_token',
      pkce: false,
      apiKeyDocsUrl: '',
      apiKeyHeader: '',
      enabled: true,
    };
    const msAudit = auditProviderAgainstPolicy(mailPolicy, badMsProvider);
    assert.equal(msAudit.leastPrivilegeOk, false);
    assert.ok(
      msAudit.issues.some((i) =>
        DISALLOWED_MICROSOFT_MAIL_SCOPES.some((m) => i.toLowerCase().includes(m)),
      ),
    );

    const slackPolicy = LEAST_PRIVILEGE_POLICIES.find((p) => p.providerId === 'slack')!;
    const badSlackProvider: OAuthProviderConfig = {
      id: 'slack',
      name: 'Slack',
      authType: 'oauth2',
      clientId: 'slack-id',
      clientSecret: 'slack-secret',
      authorizeUrl: 'https://slack.com/oauth/v2/authorize',
      tokenUrl: 'https://slack.com/api/oauth.v2.access',
      scopes: [],
      scopeSeparator: ',',
      authMethod: 'body',
      contentType: 'form',
      extraAuthParams: { user_scope: 'search:read,channels:history,chat:write' },
      tokenPath: 'authed_user.access_token',
      pkce: false,
      apiKeyDocsUrl: '',
      apiKeyHeader: '',
      enabled: true,
    };
    const slackAudit = auditProviderAgainstPolicy(slackPolicy, badSlackProvider);
    assert.equal(slackAudit.leastPrivilegeOk, false);
    assert.ok(slackAudit.issues.some((i) => i.includes('channels:history')));
    assert.ok(slackAudit.issues.some((i) => i.includes('reminders:write')));
  });

  it('builds Entra ID setVerifiedPublisher Graph Explorer payload and verifies Slack Directory assets', () => {
    const entra = buildEntraPublisherVerificationInfo({
      applicationObjectId: '11111111-2222-3333-4444-555555555555',
      mpnId: '1234567',
      associatedAppIds: ['aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'],
      publisherVerified: true,
    });

    assert.equal(entra.ready, true);
    assert.equal(
      entra.graphEndpoint,
      'https://graph.microsoft.com/v1.0/applications/11111111-2222-3333-4444-555555555555/setVerifiedPublisher',
    );
    assert.deepEqual(entra.graphPayload, { verifiedPublisherId: '1234567' });

    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const readinessNotEnoughWorkspaces = auditOAuthReadiness({
      csvContent,
      publicDir,
      uniqueSlackWorkspaces: 4,
    });
    assert.equal(readinessNotEnoughWorkspaces.slackDirectory.iconPresent, true);
    assert.equal(readinessNotEnoughWorkspaces.slackDirectory.privacyPolicyPresent, true);
    assert.equal(readinessNotEnoughWorkspaces.slackDirectory.termsPresent, true);
    assert.equal(readinessNotEnoughWorkspaces.slackDirectory.supportPagePresent, true);
    assert.equal(readinessNotEnoughWorkspaces.slackDirectory.workspaceThresholdMet, false);
    assert.equal(readinessNotEnoughWorkspaces.slackDirectory.ready, false);

    const readinessWithTenWorkspaces = auditOAuthReadiness({
      csvContent,
      publicDir,
      uniqueSlackWorkspaces: 10,
    });
    assert.equal(readinessWithTenWorkspaces.slackDirectory.workspaceThresholdMet, true);
    assert.equal(readinessWithTenWorkspaces.slackDirectory.ready, true);
  });
});

describe('HTTP endpoints for Entra association & Slack App Directory URLs', () => {
  let serverConfigured: http.Server;
  let baseUrlConfigured = '';
  let serverUnconfigured: http.Server;
  let baseUrlUnconfigured = '';

  before(async () => {
    const appConfigured = createApp({
      entraAssociatedAppIds: ['aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'],
      skipFirestoreEntraLookup: true,
    });
    serverConfigured = appConfigured.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => serverConfigured.once('listening', () => resolve()));
    const addr1 = serverConfigured.address();
    assert.ok(addr1 && typeof addr1 === 'object');
    baseUrlConfigured = `http://127.0.0.1:${addr1.port}`;

    const appUnconfigured = createApp({
      entraAssociatedAppIds: [],
      skipFirestoreEntraLookup: true,
    });
    serverUnconfigured = appUnconfigured.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => serverUnconfigured.once('listening', () => resolve()));
    const addr2 = serverUnconfigured.address();
    assert.ok(addr2 && typeof addr2 === 'object');
    baseUrlUnconfigured = `http://127.0.0.1:${addr2.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => serverConfigured.close(() => resolve()));
    await new Promise<void>((resolve) => serverUnconfigured.close(() => resolve()));
  });

  it('serves /.well-known/microsoft-identity-association.json when configured and 404 when unconfigured', async () => {
    const resOk = await fetch(`${baseUrlConfigured}/.well-known/microsoft-identity-association.json`);
    assert.equal(resOk.status, 200);
    assert.match(resOk.headers.get('content-type') ?? '', /application\/json/);
    const jsonOk = (await resOk.json()) as { associatedApplications: Array<{ applicationId: string }> };
    assert.deepEqual(jsonOk, {
      associatedApplications: [{ applicationId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }],
    });

    const resMissing = await fetch(`${baseUrlUnconfigured}/.well-known/microsoft-identity-association.json`);
    assert.equal(resMissing.status, 404);
  });

  it('serves Slack App Directory URLs (/privacy.html, /terms.html, /support.html, /assets/helm-icon-1024.png)', async () => {
    for (const urlPath of [
      '/privacy.html',
      '/terms.html',
      '/support.html',
      '/assets/helm-icon-1024.png',
    ]) {
      const res = await fetch(`${baseUrlConfigured}${urlPath}`);
      assert.equal(res.status, 200, `Expected 200 for ${urlPath}, got ${res.status}`);
    }
  });
});
