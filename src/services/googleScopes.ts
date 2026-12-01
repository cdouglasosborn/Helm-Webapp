import { config } from '../config.js';
import type { OAuthProviderConfig } from '../types.js';

/**
 * Google OAuth providers whose core integration requires Restricted scopes
 * (triggers Google CASA Tier 2 security assessment). Gated behind
 * `ENABLE_RESTRICTED_GOOGLE_SCOPES=true` (default `false` for v1.0 launch).
 */
export const RESTRICTED_GOOGLE_PROVIDER_IDS = ['gmail', 'google_drive'] as const;

export type RestrictedGoogleProviderId = (typeof RESTRICTED_GOOGLE_PROVIDER_IDS)[number];

/**
 * Canonical Restricted Google OAuth scopes (Gmail / Drive full or read-all access)
 * that trigger CASA Tier 2 audit under the Google API Services User Data Policy.
 *
 * Explicitly NOT restricted (allowed in v1.0):
 * - Sensitive: `calendar`, `calendar.events`, `calendar.readonly`, `tasks`, `tasks.readonly`, `gmail.send`
 * - Non-sensitive: `drive.file`, `gmail.labels`, `userinfo.email`, `userinfo.profile`, `openid`, `email`, `profile`
 */
export const RESTRICTED_GOOGLE_SCOPES = [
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
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
] as const;

const RESTRICTED_GOOGLE_SCOPE_SET = new Set<string>(RESTRICTED_GOOGLE_SCOPES);
const RESTRICTED_GOOGLE_SCOPE_PREFIXES = [
  'https://www.googleapis.com/auth/gmail.settings.',
] as const;

export function isRestrictedGoogleProviderId(providerId: string): boolean {
  const normalized = providerId.trim().toLowerCase();
  return (RESTRICTED_GOOGLE_PROVIDER_IDS as readonly string[]).includes(normalized);
}

export function isRestrictedGoogleScope(scope: string): boolean {
  const normalized = scope.trim().toLowerCase();
  if (!normalized) return false;
  if (RESTRICTED_GOOGLE_SCOPE_SET.has(normalized)) {
    return true;
  }
  const withoutTrailingSlash = normalized.replace(/\/+$/, '');
  if (withoutTrailingSlash === 'https://mail.google.com') {
    return true;
  }
  return RESTRICTED_GOOGLE_SCOPE_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function findRestrictedGoogleScopes(scopes: readonly string[]): string[] {
  return scopes.filter((scope) => isRestrictedGoogleScope(scope));
}

export function stripRestrictedGoogleScopes(scopes: readonly string[]): string[] {
  return scopes.filter((scope) => !isRestrictedGoogleScope(scope));
}

export function findRestrictedGoogleScopesInExtraParams(
  extraAuthParams: Record<string, string> | undefined,
): string[] {
  if (!extraAuthParams) return [];
  const found: string[] = [];
  for (const [key, value] of Object.entries(extraAuthParams)) {
    if (key.trim().toLowerCase() !== 'scope') continue;
    const tokens = value
      .split(/[\s,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    found.push(...findRestrictedGoogleScopes(tokens));
  }
  return found;
}

export function isGoogleOAuthProvider(
  provider: Pick<OAuthProviderConfig, 'id' | 'authorizeUrl'>,
): boolean {
  const id = provider.id.trim().toLowerCase();
  if (id === 'gmail' || id.startsWith('google_')) {
    return true;
  }
  if (!provider.authorizeUrl) return false;
  try {
    const host = new URL(provider.authorizeUrl).hostname.toLowerCase();
    return host === 'accounts.google.com' || host.endsWith('.google.com');
  } catch {
    return false;
  }
}

export interface AllowedProviderScopesResult {
  allowed: boolean;
  scopes: string[];
  blockedScopes: string[];
  reason?: string;
}

export function resolveAllowedProviderScopes(
  provider: Pick<OAuthProviderConfig, 'id' | 'authorizeUrl' | 'scopes'>,
  options?: { enableRestrictedGoogleScopes?: boolean },
): AllowedProviderScopesResult {
  const restrictedEnabled =
    options?.enableRestrictedGoogleScopes ?? config.enableRestrictedGoogleScopes;

  if (restrictedEnabled) {
    return {
      allowed: true,
      scopes: [...provider.scopes],
      blockedScopes: [],
    };
  }

  const blockedScopes = findRestrictedGoogleScopes(provider.scopes);

  if (isRestrictedGoogleProviderId(provider.id)) {
    return {
      allowed: false,
      scopes: [],
      blockedScopes,
      reason: `Provider "${provider.id}" is gated behind ENABLE_RESTRICTED_GOOGLE_SCOPES=true for v1.0 (requires Restricted Google OAuth scopes).`,
    };
  }

  if (isGoogleOAuthProvider(provider) && blockedScopes.length > 0) {
    const safeScopes = stripRestrictedGoogleScopes(provider.scopes);
    if (safeScopes.length === 0) {
      return {
        allowed: false,
        scopes: [],
        blockedScopes,
        reason: `Provider "${provider.id}" only configured Restricted Google OAuth scopes (${blockedScopes.join(', ')}), which are disabled while ENABLE_RESTRICTED_GOOGLE_SCOPES=false.`,
      };
    }
    return {
      allowed: true,
      scopes: safeScopes,
      blockedScopes,
    };
  }

  return {
    allowed: true,
    scopes: [...provider.scopes],
    blockedScopes: [],
  };
}
