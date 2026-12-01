import type { OAuthProviderConfig } from '../types.js';

/**
 * Exact minimal Google Calendar OAuth scopes required by Helm Desktop's two-way
 * primary calendar event sync and time-blocking (`GET/POST/PATCH/DELETE /calendars/primary/events`
 * + `GET /oauth2/v2/userinfo` for multi-account email labels).
 *
 * Helm does NOT call `calendarList.list`, `calendars.*`, `acl.*`, or `settings.*`,
 * so broad `https://www.googleapis.com/auth/calendar` and `calendar.readonly` are disallowed.
 */
export const GOOGLE_CALENDAR_MINIMAL_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
] as const;

export const GOOGLE_CALENDAR_REQUIRED_SCOPE =
  'https://www.googleapis.com/auth/calendar.events' as const;

export const VERIFIED_ROOT_DOMAIN = 'helmplanner.com' as const;

export const GOOGLE_OAUTH_VERIFICATION_URLS = {
  homepageUrl: 'https://www.helmplanner.com',
  privacyPolicyUrl: 'https://www.helmplanner.com/privacy',
  privacyPolicyHtmlUrl: 'https://www.helmplanner.com/privacy.html',
  termsOfServiceUrl: 'https://www.helmplanner.com/terms',
  oauthRedirectUri: 'https://auth.helmplanner.com/oauth/callback',
  appName: 'Helm',
  logoPath: '/assets/helm-logo.svg',
} as const;

const MINIMAL_GOOGLE_CALENDAR_SCOPE_SET = new Set<string>(GOOGLE_CALENDAR_MINIMAL_SCOPES);

export function isGoogleOAuthProvider(
  provider: Pick<OAuthProviderConfig, 'id'> & { authorizeUrl?: string },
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

/**
 * Builds the OAuth callback `redirect_uri` for a provider.
 *
 * Google OAuth 2.0 forbids query parameters on registered Authorized Redirect URIs,
 * so Google providers use the clean `https://auth.helmplanner.com/oauth/callback`
 * path and rely on the HMAC-signed `state` JWT to identify `providerId`.
 */
export function buildOAuthCallbackRedirectUri(params: {
  protocol: string;
  host: string;
  providerId: string;
  authorizeUrl?: string;
}): string {
  const base = `${params.protocol}://${params.host}/oauth/callback`;
  if (isGoogleOAuthProvider({ id: params.providerId, authorizeUrl: params.authorizeUrl })) {
    return base;
  }
  return `${base}?provider=${encodeURIComponent(params.providerId)}`;
}

export interface GoogleCalendarScopeValidation {
  ok: boolean;
  disallowedScopes: string[];
  missingRequiredScopes: string[];
}

export function validateGoogleCalendarScopes(
  scopes: readonly string[],
): GoogleCalendarScopeValidation {
  const normalized = scopes.map((s) => s.trim()).filter(Boolean);
  const disallowedScopes = normalized.filter((s) => !MINIMAL_GOOGLE_CALENDAR_SCOPE_SET.has(s));
  const missingRequiredScopes = normalized.includes(GOOGLE_CALENDAR_REQUIRED_SCOPE)
    ? []
    : [GOOGLE_CALENDAR_REQUIRED_SCOPE];

  return {
    ok: disallowedScopes.length === 0 && missingRequiredScopes.length === 0,
    disallowedScopes,
    missingRequiredScopes,
  };
}

export interface ResolvedGoogleCalendarScopes {
  scopes: string[];
  strippedScopes: string[];
}

/**
 * Defense-in-depth runtime guard: ensures `google_calendar` NEVER requests broad
 * `https://www.googleapis.com/auth/calendar` (or any non-minimal scope) even if
 * a legacy Firestore `oauth_providers/google_calendar` document has stale scopes.
 */
export function resolveMinimalGoogleCalendarScopes(
  scopes: readonly string[],
): ResolvedGoogleCalendarScopes {
  const normalized = scopes.map((s) => s.trim()).filter(Boolean);
  const strippedScopes: string[] = [];
  const kept: string[] = [];

  for (const scope of normalized) {
    if (MINIMAL_GOOGLE_CALENDAR_SCOPE_SET.has(scope)) {
      if (!kept.includes(scope)) {
        kept.push(scope);
      }
    } else {
      strippedScopes.push(scope);
    }
  }

  if (!kept.includes(GOOGLE_CALENDAR_REQUIRED_SCOPE)) {
    return {
      scopes: [...GOOGLE_CALENDAR_MINIMAL_SCOPES],
      strippedScopes,
    };
  }

  if (strippedScopes.length > 0 && !kept.includes('https://www.googleapis.com/auth/userinfo.email')) {
    kept.push('https://www.googleapis.com/auth/userinfo.email');
  }

  return {
    scopes: kept,
    strippedScopes,
  };
}

/**
 * Verifies that a URL uses HTTPS and belongs to the Search Console verified
 * `helmplanner.com` root domain (apex or subdomain).
 */
export function isUnderVerifiedDomain(
  urlStr: string,
  rootDomain: string = VERIFIED_ROOT_DOMAIN,
): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const normalizedRoot = rootDomain.toLowerCase();
    return host === normalizedRoot || host.endsWith(`.${normalizedRoot}`);
  } catch {
    return false;
  }
}
