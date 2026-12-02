import type { NormalizedTokens, OAuthProviderConfig } from '../types.js';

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

  constructor(
    message: string,
    statusCode: number = 502,
    details?: unknown,
    upstreamStatus?: number,
    upstreamError?: string,
  ) {
    super(message);
    this.name = 'OAuthUpstreamError';
    this.statusCode = statusCode;
    this.details = details;
    this.upstreamStatus = upstreamStatus;
    this.upstreamError = upstreamError;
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

    throw new OAuthUpstreamError(
      `OAuth token exchange failed for "${provider.id}": ${upstreamMsg}`,
      response.status >= 400 && response.status < 500 ? 400 : 502,
      parsed,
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
