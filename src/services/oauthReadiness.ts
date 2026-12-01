import fs from 'node:fs';
import path from 'node:path';
import type { OAuthAuthMethod, OAuthContentType, OAuthProviderConfig } from '../types.js';
import { parseProvidersCsv, type CsvParseError } from './csv.js';

export const MICROSOFT_GRAPH_PROVIDER_IDS = [
  'outlook_calendar',
  'microsoft_to_do',
  'microsoft_planner',
  'microsoft_teams',
  'onedrive',
  'onenote',
  'outlook_contacts',
  'sharepoint',
] as const;

export const DISALLOWED_MICROSOFT_MAIL_SCOPES = [
  'mail.read',
  'mail.readbasic',
  'mail.readwrite',
  'mail.send',
  'imap.accessasuser.all',
  'pop.accessasuser.all',
  'smtp.send',
] as const;

export const TARGET_THIRD_PARTY_PROVIDERS = [
  ...MICROSOFT_GRAPH_PROVIDER_IDS,
  'slack',
  'notion',
  'linear',
  'todoist',
] as const;

export interface LeastPrivilegePolicy {
  providerId: string;
  family: 'microsoft_graph' | 'slack' | 'notion' | 'linear' | 'todoist';
  expectedScopes: readonly string[];
  expectedUserScope?: readonly string[];
  expectedScopeSeparator?: string;
  expectedAuthMethod?: OAuthAuthMethod;
  expectedContentType?: OAuthContentType;
  expectedTokenPath?: string;
  expectedPkce?: boolean;
  expectedExtraAuthParams?: Record<string, string>;
  forbidMicrosoftMailScopes?: boolean;
}

export const LEAST_PRIVILEGE_POLICIES: readonly LeastPrivilegePolicy[] = [
  {
    providerId: 'outlook_calendar',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Calendars.ReadWrite'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'microsoft_to_do',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Tasks.ReadWrite'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'microsoft_planner',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Tasks.ReadWrite', 'Group.Read.All'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'microsoft_teams',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Chat.Read', 'ChannelMessage.Read.All'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'onedrive',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Files.Read'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'onenote',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Notes.ReadWrite'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'outlook_contacts',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Contacts.ReadWrite'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'sharepoint',
    family: 'microsoft_graph',
    expectedScopes: ['offline_access', 'User.Read', 'Sites.Read.All'],
    expectedScopeSeparator: ' ',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    forbidMicrosoftMailScopes: true,
  },
  {
    providerId: 'slack',
    family: 'slack',
    expectedScopes: [],
    expectedUserScope: [
      'search:read',
      'stars:read',
      'stars:write',
      'reminders:write',
      'users.profile:write',
    ],
    expectedScopeSeparator: ',',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'authed_user.access_token',
  },
  {
    providerId: 'notion',
    family: 'notion',
    expectedScopes: [],
    expectedAuthMethod: 'basic_header',
    expectedContentType: 'json',
    expectedTokenPath: 'access_token',
    expectedExtraAuthParams: { owner: 'user' },
  },
  {
    providerId: 'linear',
    family: 'linear',
    expectedScopes: ['read', 'write'],
    expectedScopeSeparator: ',',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
    expectedPkce: true,
  },
  {
    providerId: 'todoist',
    family: 'todoist',
    expectedScopes: ['data:read_write'],
    expectedScopeSeparator: ',',
    expectedAuthMethod: 'body',
    expectedContentType: 'form',
    expectedTokenPath: 'access_token',
  },
];

export interface ProviderPolicyAuditResult {
  providerId: string;
  family: LeastPrivilegePolicy['family'];
  present: boolean;
  leastPrivilegeOk: boolean;
  credentialsConfigured: boolean;
  enabled: boolean;
  redirectUri: string;
  issues: string[];
}

export interface EntraPublisherVerificationInfo {
  applicationObjectId: string;
  mpnId: string;
  associatedAppIds: string[];
  publisherVerified: boolean;
  domainAssociationUrl: string;
  graphMethod: 'POST';
  graphEndpoint: string;
  graphPayload: {
    verifiedPublisherId: string;
  };
  ready: boolean;
  missing: string[];
}

export interface SlackDirectoryReadiness {
  iconPresent: boolean;
  iconUrl: string;
  privacyPolicyPresent: boolean;
  privacyUrl: string;
  termsPresent: boolean;
  termsUrl: string;
  supportPagePresent: boolean;
  supportUrl: string;
  leastPrivilegeScopesValid: boolean;
  uniqueWorkspaces: number;
  workspaceThreshold: number;
  workspaceThresholdMet: boolean;
  ready: boolean;
  missing: string[];
}

export interface OAuthReadinessReport {
  ok: boolean;
  csvErrors: CsvParseError[];
  providers: ProviderPolicyAuditResult[];
  entraVerification: EntraPublisherVerificationInfo;
  slackDirectory: SlackDirectoryReadiness;
  summary: {
    policiesChecked: number;
    policiesPassing: number;
    credentialsConfiguredCount: number;
    nonGoogleOAuthTotal: number;
    nonGoogleOAuthReady: number;
  };
}

function isPlaceholderCredential(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || trimmed.startsWith('REPLACE_WITH_');
}

export function buildExpectedRedirectUri(
  providerId: string,
  brokerOrigin = 'https://auth.helmplanner.com',
): string {
  return `${brokerOrigin.replace(/\/+$/, '')}/oauth/callback?provider=${encodeURIComponent(providerId)}`;
}

export function auditProviderAgainstPolicy(
  policy: LeastPrivilegePolicy,
  provider: Pick<
    OAuthProviderConfig,
    | 'id'
    | 'authType'
    | 'clientId'
    | 'clientSecret'
    | 'authorizeUrl'
    | 'tokenUrl'
    | 'scopes'
    | 'scopeSeparator'
    | 'authMethod'
    | 'contentType'
    | 'extraAuthParams'
    | 'tokenPath'
    | 'pkce'
    | 'enabled'
  > | null,
  brokerOrigin = 'https://auth.helmplanner.com',
): ProviderPolicyAuditResult {
  const redirectUri = buildExpectedRedirectUri(policy.providerId, brokerOrigin);

  if (!provider) {
    return {
      providerId: policy.providerId,
      family: policy.family,
      present: false,
      leastPrivilegeOk: false,
      credentialsConfigured: false,
      enabled: false,
      redirectUri,
      issues: [`Provider "${policy.providerId}" is missing.`],
    };
  }

  const issues: string[] = [];

  if (provider.authType !== 'oauth2') {
    issues.push(`Expected authType="oauth2", found "${provider.authType}".`);
  }

  if (!provider.authorizeUrl.startsWith('https://')) {
    issues.push('authorizeUrl must use HTTPS.');
  }
  if (!provider.tokenUrl.startsWith('https://')) {
    issues.push('tokenUrl must use HTTPS.');
  }

  const actualScopes = new Set(provider.scopes);
  const expectedScopes = new Set(policy.expectedScopes);

  for (const required of expectedScopes) {
    if (!actualScopes.has(required)) {
      issues.push(`Missing required least-privilege scope "${required}".`);
    }
  }
  for (const actual of actualScopes) {
    if (!expectedScopes.has(actual)) {
      issues.push(`Unexpected/over-privileged scope "${actual}".`);
    }
  }

  if (policy.forbidMicrosoftMailScopes) {
    const disallowed = new Set<string>(DISALLOWED_MICROSOFT_MAIL_SCOPES);
    for (const scope of provider.scopes) {
      if (disallowed.has(scope.toLowerCase())) {
        issues.push(`Disallowed Microsoft mail scope "${scope}" present.`);
      }
    }
  }

  if (policy.expectedUserScope) {
    const rawUserScope = provider.extraAuthParams.user_scope ?? '';
    const actualUserScopes = new Set(
      rawUserScope
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    const expectedUserScopes = new Set(policy.expectedUserScope);
    for (const req of expectedUserScopes) {
      if (!actualUserScopes.has(req)) {
        issues.push(`Missing Slack user_scope "${req}".`);
      }
    }
    for (const actual of actualUserScopes) {
      if (!expectedUserScopes.has(actual)) {
        issues.push(`Over-privileged Slack user_scope "${actual}".`);
      }
    }
  }

  if (
    policy.expectedScopeSeparator !== undefined &&
    provider.scopeSeparator !== policy.expectedScopeSeparator
  ) {
    issues.push(
      `Expected scopeSeparator=${JSON.stringify(policy.expectedScopeSeparator)}, found ${JSON.stringify(provider.scopeSeparator)}.`,
    );
  }

  if (policy.expectedAuthMethod && provider.authMethod !== policy.expectedAuthMethod) {
    issues.push(`Expected authMethod="${policy.expectedAuthMethod}", found "${provider.authMethod}".`);
  }

  if (policy.expectedContentType && provider.contentType !== policy.expectedContentType) {
    issues.push(
      `Expected contentType="${policy.expectedContentType}", found "${provider.contentType}".`,
    );
  }

  if (policy.expectedTokenPath && provider.tokenPath !== policy.expectedTokenPath) {
    issues.push(`Expected tokenPath="${policy.expectedTokenPath}", found "${provider.tokenPath}".`);
  }

  if (policy.expectedPkce !== undefined && provider.pkce !== policy.expectedPkce) {
    issues.push(`Expected pkce=${String(policy.expectedPkce)}, found ${String(provider.pkce)}.`);
  }

  if (policy.expectedExtraAuthParams) {
    for (const [key, expectedValue] of Object.entries(policy.expectedExtraAuthParams)) {
      if (provider.extraAuthParams[key] !== expectedValue) {
        issues.push(
          `Expected extraAuthParams.${key}=${JSON.stringify(expectedValue)}, found ${JSON.stringify(provider.extraAuthParams[key])}.`,
        );
      }
    }
  }

  const credentialsConfigured =
    !isPlaceholderCredential(provider.clientId) && !isPlaceholderCredential(provider.clientSecret);

  return {
    providerId: policy.providerId,
    family: policy.family,
    present: true,
    leastPrivilegeOk: issues.length === 0,
    credentialsConfigured,
    enabled: provider.enabled,
    redirectUri,
    issues,
  };
}

export function buildEntraPublisherVerificationInfo(options: {
  applicationObjectId?: string;
  mpnId?: string;
  associatedAppIds?: string[];
  publisherVerified?: boolean;
  providers?: OAuthProviderConfig[];
  websiteOrigin?: string;
}): EntraPublisherVerificationInfo {
  const websiteOrigin = (options.websiteOrigin ?? 'https://www.helmplanner.com').replace(/\/+$/, '');
  const applicationObjectId = (options.applicationObjectId ?? '').trim();
  const mpnId = (options.mpnId ?? '').trim();
  const publisherVerified = Boolean(options.publisherVerified);

  const appIds = new Set<string>((options.associatedAppIds ?? []).map((s) => s.trim()).filter(Boolean));
  for (const p of options.providers ?? []) {
    if (
      (MICROSOFT_GRAPH_PROVIDER_IDS as readonly string[]).includes(p.id) &&
      !isPlaceholderCredential(p.clientId)
    ) {
      appIds.add(p.clientId.trim());
    }
  }
  const associatedAppIds = Array.from(appIds);

  const objectIdForUrl = applicationObjectId || '{application-object-id}';
  const mpnForPayload = mpnId || '{mpn-partner-global-id}';

  const missing: string[] = [];
  if (!applicationObjectId) {
    missing.push('ENTRA_APPLICATION_OBJECT_ID (Entra App Registration Object ID)');
  }
  if (!mpnId) {
    missing.push('ENTRA_MPN_ID (Microsoft Partner Network PartnerGlobal ID)');
  }
  if (associatedAppIds.length === 0) {
    missing.push('ENTRA_ASSOCIATED_APP_IDS or Microsoft OAuth clientId for /.well-known/microsoft-identity-association.json');
  }
  if (!publisherVerified) {
    missing.push('Microsoft Entra ID Publisher Verification completed (ENTRA_PUBLISHER_VERIFIED=true)');
  }

  return {
    applicationObjectId: objectIdForUrl,
    mpnId: mpnForPayload,
    associatedAppIds,
    publisherVerified,
    domainAssociationUrl: `${websiteOrigin}/.well-known/microsoft-identity-association.json`,
    graphMethod: 'POST',
    graphEndpoint: `https://graph.microsoft.com/v1.0/applications/${encodeURIComponent(objectIdForUrl).replaceAll('%7B', '{').replaceAll('%7D', '}')}/setVerifiedPublisher`,
    graphPayload: {
      verifiedPublisherId: mpnForPayload,
    },
    ready: missing.length === 0,
    missing,
  };
}

export function checkSlackDirectoryPrerequisites(options: {
  publicDir: string;
  leastPrivilegeScopesValid: boolean;
  uniqueWorkspaces: number;
  workspaceThreshold?: number;
  websiteOrigin?: string;
}): SlackDirectoryReadiness {
  const websiteOrigin = (options.websiteOrigin ?? 'https://www.helmplanner.com').replace(/\/+$/, '');
  const workspaceThreshold = options.workspaceThreshold ?? 10;

  const iconPresent = fs.existsSync(path.join(options.publicDir, 'assets', 'helm-icon-1024.png'));
  const privacyPolicyPresent = fs.existsSync(path.join(options.publicDir, 'privacy.html'));
  const termsPresent = fs.existsSync(path.join(options.publicDir, 'terms.html'));
  const supportPagePresent = fs.existsSync(path.join(options.publicDir, 'support.html'));
  const workspaceThresholdMet = options.uniqueWorkspaces >= workspaceThreshold;

  const missing: string[] = [];
  if (!iconPresent) missing.push('1024x1024 PNG app icon (public/assets/helm-icon-1024.png)');
  if (!privacyPolicyPresent) missing.push('Privacy Policy page (public/privacy.html)');
  if (!termsPresent) missing.push('Terms of Service page (public/terms.html)');
  if (!supportPagePresent) missing.push('Support page (public/support.html)');
  if (!options.leastPrivilegeScopesValid) missing.push('Slack least-privilege user_scope alignment');
  if (!workspaceThresholdMet) {
    missing.push(
      `Slack installs across ${workspaceThreshold}+ distinct workspaces (currently ${options.uniqueWorkspaces})`,
    );
  }

  return {
    iconPresent,
    iconUrl: `${websiteOrigin}/assets/helm-icon-1024.png`,
    privacyPolicyPresent,
    privacyUrl: `${websiteOrigin}/privacy.html`,
    termsPresent,
    termsUrl: `${websiteOrigin}/terms.html`,
    supportPagePresent,
    supportUrl: `${websiteOrigin}/support.html`,
    leastPrivilegeScopesValid: options.leastPrivilegeScopesValid,
    uniqueWorkspaces: options.uniqueWorkspaces,
    workspaceThreshold,
    workspaceThresholdMet,
    ready: missing.length === 0,
    missing,
  };
}

export function auditOAuthReadiness(options: {
  csvContent?: string;
  liveProviders?: OAuthProviderConfig[];
  publicDir: string;
  uniqueSlackWorkspaces?: number;
  applicationObjectId?: string;
  mpnId?: string;
  associatedAppIds?: string[];
  publisherVerified?: boolean;
  brokerOrigin?: string;
  websiteOrigin?: string;
}): OAuthReadinessReport {
  const csvParsed = options.csvContent ? parseProvidersCsv(options.csvContent) : null;
  const csvMap = new Map<string, OAuthProviderConfig>();
  if (csvParsed) {
    for (const row of csvParsed.rows) {
      csvMap.set(row.providerId, { id: row.providerId, ...row.data });
    }
  }

  const liveMap = new Map<string, OAuthProviderConfig>();
  for (const p of options.liveProviders ?? []) {
    liveMap.set(p.id, p);
  }

  const providers: ProviderPolicyAuditResult[] = LEAST_PRIVILEGE_POLICIES.map((policy) => {
    const target = liveMap.get(policy.providerId) ?? csvMap.get(policy.providerId) ?? null;
    return auditProviderAgainstPolicy(policy, target, options.brokerOrigin);
  });

  const slackResult = providers.find((p) => p.providerId === 'slack');
  const entraVerification = buildEntraPublisherVerificationInfo({
    applicationObjectId: options.applicationObjectId,
    mpnId: options.mpnId,
    associatedAppIds: options.associatedAppIds,
    publisherVerified: options.publisherVerified,
    providers: options.liveProviders ?? Array.from(csvMap.values()),
    websiteOrigin: options.websiteOrigin,
  });

  const slackDirectory = checkSlackDirectoryPrerequisites({
    publicDir: options.publicDir,
    leastPrivilegeScopesValid: Boolean(slackResult?.leastPrivilegeOk),
    uniqueWorkspaces: options.uniqueSlackWorkspaces ?? 0,
    websiteOrigin: options.websiteOrigin,
  });

  const nonGoogleOAuthProviders = (options.liveProviders ?? Array.from(csvMap.values())).filter(
    (p) => p.authType === 'oauth2' && !p.id.startsWith('google_') && p.id !== 'gmail',
  );
  const nonGoogleOAuthReady = nonGoogleOAuthProviders.filter(
    (p) =>
      p.enabled &&
      !isPlaceholderCredential(p.clientId) &&
      !isPlaceholderCredential(p.clientSecret),
  ).length;

  const csvErrors = csvParsed?.errors ?? [];
  const policiesPassing = providers.filter((p) => p.leastPrivilegeOk).length;
  const credentialsConfiguredCount = providers.filter((p) => p.credentialsConfigured).length;

  const ok =
    csvErrors.length === 0 &&
    policiesPassing === providers.length &&
    entraVerification.ready &&
    slackDirectory.ready &&
    nonGoogleOAuthProviders.length > 0 &&
    nonGoogleOAuthReady === nonGoogleOAuthProviders.length;

  return {
    ok,
    csvErrors,
    providers,
    entraVerification,
    slackDirectory,
    summary: {
      policiesChecked: providers.length,
      policiesPassing,
      credentialsConfiguredCount,
      nonGoogleOAuthTotal: nonGoogleOAuthProviders.length,
      nonGoogleOAuthReady,
    },
  };
}
