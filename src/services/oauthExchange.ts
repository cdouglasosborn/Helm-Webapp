import type { NormalizedTokens, OAuthProviderConfig } from '../types.js';
import { redactSecrets } from './safeLogger.js';

export type RefreshFailureCode =
  | 'token_expired'
  | 'scope_changed'
  | 'access_revoked'
  | 'refresh_failed';

export class OAuthUpstreamError extends Error {
  public readonly statusCode: number;
  public readonly details?: unknown;
  public readonly upstreamStatus?: number;
  public readonly upstreamError?: string;
  public readonly errorCode?: string;

  constructor(
    message: string,
    statusCode: number = 502,
    detailsOrErrorCode?: unknown,
    upstreamStatus?: number,
    upstreamError?: string,
  ) {
    super(redactSecrets(message));
    this.name = 'OAuthUpstreamError';
    this.statusCode = statusCode;
    if (typeof detailsOrErrorCode === 'string') {
      this.errorCode = detailsOrErrorCode;
      this.upstreamError = upstreamError ?? detailsOrErrorCode;
    } else {
      this.details = detailsOrErrorCode;
      this.upstreamError = upstreamError;
      this.errorCode = upstreamError;
    }
    this.upstreamStatus = upstreamStatus;
  }
}

export function classifyRefreshFailure(err: OAuthUpstreamError): {
  errorCode: RefreshFailureCode;
  httpStatus: number;
} {
  const detailsObj =
    err.details && typeof err.details === 'object'
      ? (err.details as Record<string, unknown>)
      : null;
  const rawError = (
    err.upstreamError ??
    (typeof detailsObj?.error === 'string' ? detailsObj.error : '')
  )
    .trim()
    .toLowerCase();
  const rawDescription = (
    typeof detailsObj?.error_description === 'string' ? detailsObj.error_description : ''
  )
    .trim()
    .toLowerCase();
  const combined = `${rawError} ${rawDescription} ${err.message}`.toLowerCase();

  if (
    rawError === 'insufficient_scope' ||
    rawError === 'consent_required' ||
    combined.includes('insufficient_scope') ||
    combined.includes('consent_required') ||
    combined.includes('scope mismatch') ||
    combined.includes('missing scope')
  ) {
    return { errorCode: 'scope_changed', httpStatus: 401 };
  }

  if (
    rawError === 'access_denied' ||
    rawError === 'token_revoked' ||
    rawError === 'revoked' ||
    rawError === 'unauthorized_client' ||
    rawError === 'account_inactive' ||
    combined.includes('access_denied') ||
    combined.includes('token_revoked') ||
    combined.includes('revoked') ||
    combined.includes('account_inactive')
  ) {
    return { errorCode: 'access_revoked', httpStatus: 401 };
  }

  if (
    rawError === 'invalid_grant' ||
    rawError === 'invalid_token' ||
    rawError === 'expired_token' ||
    rawError === 'token_expired' ||
    combined.includes('invalid_grant') ||
    combined.includes('invalid_token') ||
    combined.includes('expired_token') ||
    err.upstreamStatus === 401
  ) {
    return { errorCode: 'token_expired', httpStatus: 401 };
  }

  return { errorCode: 'refresh_failed', httpStatus: err.statusCode };
}

export function extractByDotPath(source: unknown, dotPath: string): unknown {
  if (!source || typeof source !== 'object') {
    return undefined;
  }

  const segments = dotPath.split('.').filter(Boolean);
  let current: unknown = source;

  for (const segment of segments) {
    if (current === null || typeof current !== 'object' || !(segment in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }

  return current;
}

function extractSiblingField(
  raw: Record<string, unknown>,
  tokenPath: string,
  fieldName: string,
): unknown {
  const segments = tokenPath.split('.').filter(Boolean);
  if (segments.length > 1) {
    const parentPath = segments.slice(0, -1).join('.');
    const nested = extractByDotPath(raw, `${parentPath}.${fieldName}`);
    if (nested !== undefined) {
      return nested;
    }
  }
  return raw[fieldName];
}

function normalizeTokenResponse(
  raw: Record<string, unknown>,
  tokenPath: string,
  fallbackRefreshToken?: string,
): NormalizedTokens {
  const extractedToken = extractByDotPath(raw, tokenPath || 'access_token');
  if (typeof extractedToken !== 'string' || extractedToken.length === 0) {
    throw new OAuthUpstreamError(
      `Upstream token response did not contain a string token at path "${tokenPath}".`,
      502,
    );
  }

  const rawRefresh = extractSiblingField(raw, tokenPath, 'refresh_token');
  const refreshToken =
    typeof rawRefresh === 'string' && rawRefresh.length > 0
      ? rawRefresh
      : (fallbackRefreshToken ?? null);

  const rawExpires = extractSiblingField(raw, tokenPath, 'expires_in');
  let expiresIn: number | null = null;
  if (typeof rawExpires === 'number' && Number.isFinite(rawExpires)) {
    expiresIn = rawExpires;
  } else if (typeof rawExpires === 'string' && rawExpires.trim() !== '') {
    const parsed = Number(rawExpires);
    if (Number.isFinite(parsed)) {
      expiresIn = parsed;
    }
  }

  return {
    access_token: extractedToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
    raw,
  };
}

async function performTokenRequest(
  provider: OAuthProviderConfig,
  params: Record<string, string>,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  const payload: Record<string, string> = { ...params };

  if (provider.authMethod === 'basic_header') {
    const credentials = Buffer.from(`${provider.clientId}:${provider.clientSecret}`).toString(
      'base64',
    );
    headers.Authorization = `Basic ${credentials}`;
  } else {
    payload.client_id = provider.clientId;
    payload.client_secret = provider.clientSecret;
  }

  let body: string;
  if (provider.contentType === 'json') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(payload);
  } else {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(payload).toString();
  }

  const response = await fetch(provider.tokenUrl, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(15_000),
  });

  const text = await response.text();
  let parsed: Record<string, unknown>;
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new OAuthUpstreamError(
      `Upstream provider "${provider.id}" returned non-JSON response (HTTP ${response.status}).`,
      502,
    );
  }

  if (!response.ok || parsed.ok === false || typeof parsed.error === 'string') {
    const upstreamMsg =
      typeof parsed.error_description === 'string'
        ? parsed.error_description
        : typeof parsed.error === 'string'
          ? parsed.error
          : `HTTP ${response.status}`;

    const upstreamError = typeof parsed.error === 'string' ? parsed.error : undefined;
    const safeDetails: Record<string, string> = {};
    if (upstreamError) {
      safeDetails.error = upstreamError;
    }
    if (typeof parsed.error_description === 'string') {
      safeDetails.error_description = redactSecrets(parsed.error_description);
    }

    throw new OAuthUpstreamError(
      `OAuth token exchange failed for "${provider.id}": ${upstreamMsg}`,
      response.status >= 400 && response.status < 500 ? 400 : 502,
      safeDetails,
      response.status,
      upstreamError,
    );
  }

  return parsed;
}

export async function exchangeAuthorizationCode(
  provider: OAuthProviderConfig,
  code: string,
  redirectUri: string,
  codeVerifier?: string,
): Promise<NormalizedTokens> {
  const params: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  };

  if (codeVerifier) {
    params.code_verifier = codeVerifier;
  }

  // Basecamp (37signals Launchpad) requires type=web_server on token requests as well
  if (provider.extraAuthParams.type === 'web_server') {
    params.type = 'web_server';
  }

  const raw = await performTokenRequest(provider, params);

  return normalizeTokenResponse(raw, provider.tokenPath);
}

export async function refreshAccessToken(
  provider: OAuthProviderConfig,
  refreshToken: string,
): Promise<NormalizedTokens> {
  const raw = await performTokenRequest(provider, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  return normalizeTokenResponse(raw, provider.tokenPath, refreshToken);
}

export interface OAuthRevocationResult {
  provider: string;
  supported: boolean;
  revoked: boolean;
  alreadyRevoked?: boolean;
  statusCode?: number;
}

export interface RevokeProviderTokensInput {
  providerId: string;
  provider?: Pick<
    OAuthProviderConfig,
    'id' | 'authType' | 'clientId' | 'clientSecret' | 'authorizeUrl' | 'revokeUrl'
  > | null;
  refreshToken?: string | null;
  accessToken?: string | null;
  fetchImpl?: typeof fetch;
}

function isGoogleProviderIdOrUrl(providerId: string, authorizeUrl?: string): boolean {
  const id = providerId.trim().toLowerCase();
  if (
    id === 'google_calendar' ||
    id === 'gmail' ||
    id === 'google_drive' ||
    id === 'google_tasks'
  ) {
    return true;
  }
  if (!authorizeUrl) return false;
  try {
    const host = new URL(authorizeUrl).hostname.toLowerCase();
    return host === 'accounts.google.com' || host.endsWith('.google.com');
  } catch {
    return false;
  }
}

/**
 * Revokes an OAuth token upstream with the provider where supported.
 * Never embeds Google/RFC-7009 tokens in URLs and treats already-revoked tokens
 * as idempotent success. Never throws raw token material in errors.
 */
export async function revokeProviderTokens(
  input: RevokeProviderTokensInput,
): Promise<OAuthRevocationResult> {
  const providerId = input.providerId.trim().toLowerCase();
  const provider = input.provider ?? null;
  const fetchFn = input.fetchImpl ?? fetch;

  if (provider?.authType === 'api_key') {
    return { provider: providerId, supported: false, revoked: false };
  }

  const refreshToken = input.refreshToken?.trim() || null;
  const accessToken = input.accessToken?.trim() || null;
  const primaryToken = refreshToken ?? accessToken;

  if (!primaryToken) {
    return { provider: providerId, supported: true, revoked: false };
  }

  const timeoutSignal = AbortSignal.timeout(10_000);

  // 1. Google OAuth 2.0 (revoking refresh_token revokes the entire grant; works for PKCE & broker)
  if (isGoogleProviderIdOrUrl(providerId, provider?.authorizeUrl)) {
    const body = new URLSearchParams({ token: primaryToken });
    const response = await fetchFn('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: timeoutSignal,
    });
    if (response.ok) {
      return { provider: providerId, supported: true, revoked: true, statusCode: response.status };
    }
    const text = await response.text().catch(() => '');
    if (response.status === 400 && text.includes('invalid_token')) {
      return {
        provider: providerId,
        supported: true,
        revoked: true,
        alreadyRevoked: true,
        statusCode: response.status,
      };
    }
    return { provider: providerId, supported: true, revoked: false, statusCode: response.status };
  }

  // 2. Linear OAuth 2.0
  if (providerId === 'linear') {
    const body = new URLSearchParams({ token: primaryToken });
    const response = await fetchFn('https://api.linear.app/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: timeoutSignal,
    });
    if (response.ok || response.status === 400 || response.status === 401) {
      return {
        provider: providerId,
        supported: true,
        revoked: true,
        ...(response.ok ? {} : { alreadyRevoked: true }),
        statusCode: response.status,
      };
    }
    return { provider: providerId, supported: true, revoked: false, statusCode: response.status };
  }

  // 3. Slack auth.revoke
  if (providerId === 'slack') {
    const tokenForSlack = accessToken ?? refreshToken!;
    const response = await fetchFn('https://slack.com/api/auth.revoke', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenForSlack}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      signal: timeoutSignal,
    });
    if (response.ok) {
      const json = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (
        json.ok === true ||
        json.error === 'invalid_auth' ||
        json.error === 'token_revoked' ||
        json.error === 'account_inactive'
      ) {
        return {
          provider: providerId,
          supported: true,
          revoked: true,
          ...(json.ok ? {} : { alreadyRevoked: true }),
          statusCode: response.status,
        };
      }
    }
    return { provider: providerId, supported: true, revoked: false, statusCode: response.status };
  }

  // 4. Dropbox token revoke
  if (providerId === 'dropbox') {
    const tokenForDropbox = accessToken ?? refreshToken!;
    const response = await fetchFn('https://api.dropboxapi.com/2/auth/token/revoke', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenForDropbox}` },
      signal: timeoutSignal,
    });
    if (response.ok || response.status === 401) {
      return {
        provider: providerId,
        supported: true,
        revoked: true,
        ...(response.ok ? {} : { alreadyRevoked: true }),
        statusCode: response.status,
      };
    }
    return { provider: providerId, supported: true, revoked: false, statusCode: response.status };
  }

  // 5. Salesforce OAuth revoke
  if (providerId === 'salesforce') {
    const body = new URLSearchParams({ token: primaryToken });
    const response = await fetchFn('https://login.salesforce.com/services/oauth2/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: timeoutSignal,
    });
    if (response.ok || response.status === 400) {
      return {
        provider: providerId,
        supported: true,
        revoked: true,
        ...(response.ok ? {} : { alreadyRevoked: true }),
        statusCode: response.status,
      };
    }
    return { provider: providerId, supported: true, revoked: false, statusCode: response.status };
  }

  // 6. Zoom OAuth revoke (requires client credentials via Basic header)
  if (providerId === 'zoom') {
    if (!provider?.clientId || !provider?.clientSecret) {
      return { provider: providerId, supported: true, revoked: false };
    }
    const creds = Buffer.from(`${provider.clientId}:${provider.clientSecret}`).toString('base64');
    const body = new URLSearchParams({ token: primaryToken });
    const response = await fetchFn('https://zoom.us/oauth/revoke', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${creds}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: timeoutSignal,
    });
    return {
      provider: providerId,
      supported: true,
      revoked: response.ok,
      statusCode: response.status,
    };
  }

  // 7. Box OAuth revoke (requires client credentials in form body)
  if (providerId === 'box') {
    if (!provider?.clientId || !provider?.clientSecret) {
      return { provider: providerId, supported: true, revoked: false };
    }
    const body = new URLSearchParams({
      client_id: provider.clientId,
      client_secret: provider.clientSecret,
      token: primaryToken,
    });
    const response = await fetchFn('https://api.box.com/oauth2/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: timeoutSignal,
    });
    return {
      provider: providerId,
      supported: true,
      revoked: response.ok,
      statusCode: response.status,
    };
  }

  // 8. Asana OAuth revoke
  if (providerId === 'asana') {
    if (!provider?.clientId || !provider?.clientSecret) {
      return { provider: providerId, supported: true, revoked: false };
    }
    const body = new URLSearchParams({
      client_id: provider.clientId,
      client_secret: provider.clientSecret,
      token: primaryToken,
    });
    const response = await fetchFn('https://app.asana.com/-/oauth_revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: timeoutSignal,
    });
    return {
      provider: providerId,
      supported: true,
      revoked: response.ok,
      statusCode: response.status,
    };
  }

  // 9. Todoist OAuth revoke
  if (providerId === 'todoist') {
    if (!provider?.clientId || !provider?.clientSecret) {
      return { provider: providerId, supported: true, revoked: false };
    }
    const body = new URLSearchParams({
      client_id: provider.clientId,
      client_secret: provider.clientSecret,
      access_token: accessToken ?? primaryToken,
    });
    const response = await fetchFn('https://todoist.com/sync/v9/access_tokens/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: timeoutSignal,
    });
    return {
      provider: providerId,
      supported: true,
      revoked: response.ok || response.status === 204,
      statusCode: response.status,
    };
  }

  // 10. HubSpot refresh token deletion
  if (providerId === 'hubspot' && refreshToken) {
    const response = await fetchFn(
      `https://api.hubapi.com/oauth/v1/refresh-tokens/${encodeURIComponent(refreshToken)}`,
      {
        method: 'DELETE',
        signal: timeoutSignal,
      },
    );
    return {
      provider: providerId,
      supported: true,
      revoked: response.ok || response.status === 404,
      ...(response.status === 404 ? { alreadyRevoked: true } : {}),
      statusCode: response.status,
    };
  }

  // 11. Generic RFC 7009 revocation if provider explicitly configures `revokeUrl`
  if (provider?.revokeUrl) {
    const params: Record<string, string> = { token: primaryToken };
    if (provider.clientId) params.client_id = provider.clientId;
    if (provider.clientSecret) params.client_secret = provider.clientSecret;
    const response = await fetchFn(provider.revokeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: timeoutSignal,
    });
    return {
      provider: providerId,
      supported: true,
      revoked: response.ok,
      statusCode: response.status,
    };
  }

  return { provider: providerId, supported: false, revoked: false };
}
