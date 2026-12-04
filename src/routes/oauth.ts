import { createHash, randomBytes } from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { config, PROD_OAUTH_CALLBACK_PORT, type AppConfig } from '../config.js';
import {
  consumeClaimCode,
  consumePkceVerifier,
  createClaimCode,
  createPkceVerifier,
  getProvider,
  recordProviderConnection,
  recordProviderInterest,
} from '../db/firestore.js';
import {
  buildOAuthCallbackRedirectUri,
  resolveMinimalGoogleCalendarScopes,
} from '../services/googleCalendarPolicy.js';
import {
  OAuthUpstreamError,
  classifyRefreshFailure,
  exchangeAuthorizationCode,
  refreshAccessToken,
  revokeProviderTokens,
} from '../services/oauthExchange.js';
import {
  isGoogleOAuthProvider,
  isRestrictedGoogleProviderId,
  resolveAllowedProviderScopes,
} from '../services/googleScopes.js';
import { redactSecrets, safeLogError } from '../services/safeLogger.js';
import { signOAuthState, verifyOAuthState } from '../services/stateJwt.js';
import { createIpRateLimiter } from '../middleware/rateLimit.js';
import type { OAuthProviderConfig } from '../types.js';

export interface OAuthRouterDeps {
  getProvider?: typeof getProvider;
  recordProviderInterest?: typeof recordProviderInterest;
  recordProviderConnection?: typeof recordProviderConnection;
  createClaimCode?: typeof createClaimCode;
  consumeClaimCode?: typeof consumeClaimCode;
  createPkceVerifier?: typeof createPkceVerifier;
  consumePkceVerifier?: typeof consumePkceVerifier;
  exchangeAuthorizationCode?: typeof exchangeAuthorizationCode;
  refreshAccessToken?: typeof refreshAccessToken;
  revokeProviderTokens?: typeof revokeProviderTokens;
  signOAuthState?: typeof signOAuthState;
  verifyOAuthState?: typeof verifyOAuthState;
  enableRestrictedGoogleScopes?: boolean;
  isProd?: boolean;
}

const CANONICAL_OAUTH_HOSTS = new Set<string>([
  'www.helmplanner.com',
  'helmplanner.com',
  'auth.helmplanner.com',
]);

class InvalidOAuthHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOAuthHostError';
  }
}

export function isSafeHttpDocsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const startQuerySchema = z.object({
  provider: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i, 'Invalid provider identifier'),
  port: z.preprocess(
    (val) => (val === '' || val === undefined ? undefined : val),
    z.coerce.number().int().min(1).max(65535).optional(),
  ),
  state: z.preprocess(
    (val) => (val === '' || val === undefined ? undefined : val),
    z.string().min(1).max(512).optional(),
  ),
  login_hint: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().min(1).max(256).optional(),
  ),
  claim_challenge: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z
      .string()
      .trim()
      .min(32)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
  ),
  claim_challenge_method: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.enum(['S256']).optional(),
  ),
});

const callbackQuerySchema = z.object({
  provider: z.string().trim().min(1).max(64).optional(),
  code: z.string().min(1).optional(),
  state: z.string().min(1).optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
});

const apiKeySubmitSchema = z.object({
  state: z.string().min(1),
  apiKey: z.string().trim().min(1, 'API key or token is required'),
});

const claimBodySchema = z.object({
  claim_id: z.string().trim().min(1),
  claim_verifier: z
    .string()
    .trim()
    .min(32)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});

const refreshBodySchema = z.object({
  provider: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i, 'Invalid provider identifier'),
  refresh_token: z.string().min(1),
});

const revokeBodySchema = z
  .object({
    provider: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9_-]+$/i, 'Invalid provider identifier'),
    token: z.string().trim().min(1).optional(),
    refresh_token: z.string().trim().min(1).optional(),
    access_token: z.string().trim().min(1).optional(),
  })
  .refine(
    (data) => Boolean(data.token || data.refresh_token || data.access_token),
    'At least one of "token", "refresh_token", or "access_token" is required.',
  );

const FORBIDDEN_REDIRECT_PARAMS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'code',
  'api_key',
  'apikey',
  'client_secret',
]);

function setNoStoreHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * Constructs a strictly loopback-only Desktop callback URL (`http://127.0.0.1:<port>/callback`)
 * and enforces that no raw OAuth tokens, authorization codes, or secrets can ever be placed
 * in the redirect query string.
 */
export function buildDesktopCallbackRedirect(
  port: number,
  params: {
    claimId?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
  },
): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid loopback callback port.');
  }

  const url = new URL(`http://127.0.0.1:${port}/callback`);
  if (params.claimId) {
    url.searchParams.set('claim_id', params.claimId);
  }
  if (params.error) {
    url.searchParams.set('error', redactSecrets(params.error, 120));
  }
  if (params.errorDescription) {
    url.searchParams.set('error_description', redactSecrets(params.errorDescription, 200));
  }
  if (params.state) {
    url.searchParams.set('state', params.state);
  }

  // Defense-in-depth invariant check
  if (url.hostname !== '127.0.0.1' || url.pathname !== '/callback') {
    throw new Error('Desktop callback must target 127.0.0.1/callback.');
  }
  for (const key of url.searchParams.keys()) {
    if (FORBIDDEN_REDIRECT_PARAMS.has(key.toLowerCase())) {
      throw new Error(`Forbidden parameter "${key}" in desktop callback redirect.`);
    }
  }

  return url.toString();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

function resolveAllowedOAuthHost(rawHost: string | undefined, isProd: boolean): string {
  const host = rawHost?.trim() ?? '';
  if (!host || !/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(host)) {
    throw new InvalidOAuthHostError('Invalid or missing Host header.');
  }
  if (isProd) {
    const allowedHosts = new Set<string>(CANONICAL_OAUTH_HOSTS);
    try {
      const configuredHost = new URL(config.appBaseUrl).host.toLowerCase();
      if (configuredHost) {
        allowedHosts.add(configuredHost);
      }
    } catch {
      // Ignore malformed appBaseUrl
    }
    if (!allowedHosts.has(host.toLowerCase())) {
      throw new InvalidOAuthHostError('Untrusted Host header for OAuth redirect URI.');
    }
  }
  return host;
}

function buildRedirectUri(
  req: Request,
  provider: Pick<OAuthProviderConfig, 'id' | 'authorizeUrl'>,
  isProd: boolean = config.isProd,
): string {
  const host = resolveAllowedOAuthHost(req.get('host'), isProd);

  const isLocalHost = req.hostname === 'localhost' || req.hostname === '127.0.0.1';
  const protocol = !isProd && isLocalHost ? req.protocol : 'https';
  return buildOAuthCallbackRedirectUri({
    protocol,
    host,
    providerId: provider.id,
    authorizeUrl: provider.authorizeUrl,
  });
}

function renderUnavailableProviderPage(provider: OAuthProviderConfig): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>${escapeHtml(provider.name)} — Helm</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0a0d14;
      --surface: #121722;
      --border: #252f44;
      --text: #e6edf7;
      --muted: #93a1b8;
      --accent: #6366f1;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 1.5rem;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    main {
      width: 100%;
      max-width: 460px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 1.75rem;
    }
    .badge {
      display: inline-block;
      margin-bottom: 0.75rem;
      padding: 0.2rem 0.6rem;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 600;
      background: rgba(99, 102, 241, 0.18);
      color: #a5b4fc;
    }
    h1 { margin: 0 0 0.75rem; font-size: 1.25rem; }
    p { margin: 0 0 0.85rem; color: var(--text); font-size: 0.95rem; }
    .hint { margin: 0; color: var(--muted); font-size: 0.84rem; }
  </style>
</head>
<body>
  <main>
    <span class="badge">Coming Soon</span>
    <h1>${escapeHtml(provider.name)}</h1>
    <p>This isn't available yet, however your interest has been registered so this will be done soon!</p>
    <p class="hint">You can close this tab and return to Helm.</p>
  </main>
</body>
</html>`;
}

function renderApiKeyPage(options: {
  provider: OAuthProviderConfig;
  signedState: string;
  error?: string;
}): string {
  const { provider, signedState, error } = options;
  const docsLink =
    provider.apiKeyDocsUrl && isSafeHttpDocsUrl(provider.apiKeyDocsUrl)
      ? `<p class="hint">Need a key? <a href="${escapeHtml(provider.apiKeyDocsUrl)}" target="_blank" rel="noopener noreferrer">Open ${escapeHtml(provider.name)} API token settings</a>.</p>`
      : '';
  const headerNote = provider.apiKeyHeader
    ? `<p class="hint">Used by Helm via <code>${escapeHtml(provider.apiKeyHeader)}</code>.</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>Connect ${escapeHtml(provider.name)} — Helm</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0a0d14;
      --surface: #121722;
      --border: #252f44;
      --text: #e6edf7;
      --muted: #93a1b8;
      --accent: #6366f1;
      --accent-hover: #818cf8;
      --danger: #f87171;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 1.5rem;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    main {
      width: 100%;
      max-width: 460px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 1.75rem;
    }
    h1 { margin: 0 0 0.5rem; font-size: 1.25rem; }
    p { margin: 0 0 1rem; color: var(--muted); font-size: 0.92rem; }
    a { color: #a5b4fc; }
    .alert-error {
      padding: 0.7rem 0.9rem;
      border-radius: 8px;
      margin-bottom: 1rem;
      background: rgba(248, 113, 113, 0.12);
      border: 1px solid rgba(248, 113, 113, 0.35);
      color: #fecaca;
      font-size: 0.88rem;
    }
    .field { display: flex; flex-direction: column; gap: 0.4rem; margin-bottom: 1rem; }
    label { font-size: 0.85rem; font-weight: 500; color: #cbd5e1; }
    input[type="password"] {
      width: 100%;
      min-height: 44px;
      padding: 0.65rem 0.75rem;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font: inherit;
      font-size: max(1rem, 1em);
    }
    input:focus-visible, button:focus-visible, a:focus-visible {
      outline: 2px solid var(--accent-hover);
      outline-offset: 2px;
    }
    .hint { font-size: 0.82rem; color: var(--muted); margin: 0.35rem 0 0; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.82rem;
      background: #181f2e;
      padding: 0.1rem 0.35rem;
      border-radius: 4px;
      color: #c7d2fe;
    }
    button[type="submit"] {
      width: 100%;
      min-height: 44px;
      margin-top: 0.5rem;
      padding: 0.65rem 1rem;
      border: 0;
      border-radius: 8px;
      background: var(--accent);
      color: #fff;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    button[type="submit"]:hover { background: var(--accent-hover); }
  </style>
</head>
<body>
  <main>
    <h1 id="connect-heading">Connect ${escapeHtml(provider.name)}</h1>
    <p>${escapeHtml(provider.name)} uses a personal API key / token instead of OAuth 2.0. Paste it below to hand it directly to Helm on your computer.</p>
    ${error ? `<div class="alert-error" role="alert">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/oauth/api-key" aria-labelledby="connect-heading">
      <input type="hidden" name="state" value="${escapeHtml(signedState)}" />
      <div class="field">
        <label for="apiKey">API Key / Personal Access Token <span aria-hidden="true">*</span></label>
        <input
          id="apiKey"
          name="apiKey"
          type="password"
          required
          autocomplete="off"
          autocorrect="off"
          autocapitalize="none"
          spellcheck="false"
          enterkeyhint="done"
          aria-describedby="api-key-help"
        />
        <span id="api-key-help" class="hint">Stored for 60 seconds as a single-use claim code and deleted immediately after Helm retrieves it.</span>
      </div>
      ${docsLink}
      ${headerNote}
      <button type="submit">Connect ${escapeHtml(provider.name)}</button>
    </form>
  </main>
</body>
</html>`;
}

export function resolveOAuthCallbackPort(
  requestedPort: number | undefined,
  cfg: Pick<AppConfig, 'isProd' | 'appEnv' | 'defaultCallbackPort'> = config,
): { ok: true; port: number } | { ok: false; message: string } {
  if (cfg.isProd || cfg.appEnv === 'production') {
    if (requestedPort !== undefined && requestedPort !== PROD_OAUTH_CALLBACK_PORT) {
      return {
        ok: false,
        message: 'Production OAuth broker is locked to callback port 13791.',
      };
    }
    return { ok: true, port: PROD_OAUTH_CALLBACK_PORT };
  }
  return { ok: true, port: requestedPort ?? cfg.defaultCallbackPort };
}

export function resolveCallbackRedirectPort(
  statePort: number | undefined,
  cfg: Pick<AppConfig, 'isProd' | 'appEnv' | 'defaultCallbackPort'> = config,
): number {
  if (cfg.isProd || cfg.appEnv === 'production') {
    return PROD_OAUTH_CALLBACK_PORT;
  }
  return statePort ?? cfg.defaultCallbackPort;
}

export function createOAuthRouter(deps: OAuthRouterDeps = {}): Router {
  const router = Router();
  const loadProvider = deps.getProvider ?? getProvider;
  const trackProviderInterest = deps.recordProviderInterest ?? recordProviderInterest;
  const trackProviderConnection = deps.recordProviderConnection ?? recordProviderConnection;
  const issueClaimCode = deps.createClaimCode ?? createClaimCode;
  const takeClaimCode = deps.consumeClaimCode ?? consumeClaimCode;
  const storePkceVerifier = deps.createPkceVerifier ?? createPkceVerifier;
  const takePkceVerifier = deps.consumePkceVerifier ?? consumePkceVerifier;
  const exchangeCode = deps.exchangeAuthorizationCode ?? exchangeAuthorizationCode;
  const refreshTokenUpstream = deps.refreshAccessToken ?? refreshAccessToken;
  const revokeTokensUpstream = deps.revokeProviderTokens ?? revokeProviderTokens;
  const signState = deps.signOAuthState ?? signOAuthState;
  const verifyState = deps.verifyOAuthState ?? verifyOAuthState;
  const isRestrictedGoogleEnabled = (): boolean =>
    deps.enableRestrictedGoogleScopes ?? config.enableRestrictedGoogleScopes;
  const isProdMode = (): boolean => deps.isProd ?? config.isProd;
  const oauthRateLimiter = createIpRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 60,
  });

  router.use(express.urlencoded({ extended: false }));

  router.get('/start', oauthRateLimiter, async (req: Request, res: Response) => {
    const parsed = startQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: 'Query parameter "provider" is required; "port" and "state" are optional.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const {
      provider: providerId,
      port,
      state: clientState,
      login_hint: loginHint,
      claim_challenge: claimChallenge,
    } = parsed.data;
    if (!isRestrictedGoogleEnabled() && isRestrictedGoogleProviderId(providerId)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({
        error: 'restricted_scope_disabled',
        message: 'This Google integration is gated for Helm v1.1 (CASA verification).',
      });
      return;
    }
    const resolvedPort = resolveOAuthCallbackPort(port);
    if (!resolvedPort.ok) {
      res.status(400).json({
        error: 'invalid_callback_port',
        message: resolvedPort.message,
      });
      return;
    }
    const callbackPort = resolvedPort.port;

    try {
      const provider = await loadProvider(providerId);
      if (!provider) {
        res.status(404).json({
          error: 'provider_not_found',
          message: `OAuth provider "${providerId}" is not configured.`,
        });
        return;
      }

      const scopeCheck = resolveAllowedProviderScopes(provider, {
        enableRestrictedGoogleScopes: isRestrictedGoogleEnabled(),
      });
      if (!scopeCheck.allowed) {
        await trackProviderInterest(provider.id).catch((err) => {
          safeLogError('oauth/start', 'Failed to record provider interest', err);
        });
        setNoStoreHeaders(res);
        res.status(403).type('html').send(renderUnavailableProviderPage(provider));
        return;
      }

      if (provider.authType === 'oauth2' && (!provider.clientId || !provider.clientSecret)) {
        await trackProviderInterest(provider.id).catch((err) => {
          safeLogError('oauth/start', 'Failed to record provider interest', err);
        });
        setNoStoreHeaders(res);
        res.status(200).type('html').send(renderUnavailableProviderPage(provider));
        return;
      }

      if (!provider.enabled) {
        res.status(404).json({
          error: 'provider_not_found',
          message: `OAuth provider "${providerId}" is disabled.`,
        });
        return;
      }

      if (provider.authType === 'api_key') {
        const signedState = signState({
          providerId,
          port: callbackPort,
          clientState,
          ...(claimChallenge ? { claimChallenge } : {}),
        });
        setNoStoreHeaders(res);
        res.status(200).type('html').send(renderApiKeyPage({ provider, signedState }));
        return;
      }

      if (!provider.authorizeUrl) {
        res.status(503).json({
          error: 'provider_incomplete',
          message: `OAuth provider "${providerId}" is missing Authorize URL.`,
        });
        return;
      }

      let pkceId: string | undefined;
      let codeChallenge: string | undefined;
      if (provider.pkce) {
        const pair = generatePkcePair();
        pkceId = await storePkceVerifier(providerId, pair.codeVerifier, config.stateTtlSeconds);
        codeChallenge = pair.codeChallenge;
      }

      const signedState = signState({
        providerId,
        port: callbackPort,
        clientState,
        pkceId,
        ...(claimChallenge ? { claimChallenge } : {}),
      });
      const redirectUri = buildRedirectUri(req, provider, isProdMode());

      const effectiveScopes =
        provider.id === 'google_calendar'
          ? resolveMinimalGoogleCalendarScopes(scopeCheck.scopes).scopes
          : scopeCheck.scopes;

      const authorizeUrl = new URL(provider.authorizeUrl);
      authorizeUrl.searchParams.set('client_id', provider.clientId);
      authorizeUrl.searchParams.set('redirect_uri', redirectUri);
      authorizeUrl.searchParams.set('response_type', 'code');
      if (effectiveScopes.length > 0) {
        authorizeUrl.searchParams.set('scope', effectiveScopes.join(provider.scopeSeparator || ' '));
      }
      authorizeUrl.searchParams.set('state', signedState);

      if (codeChallenge) {
        authorizeUrl.searchParams.set('code_challenge', codeChallenge);
        authorizeUrl.searchParams.set('code_challenge_method', 'S256');
      }

      for (const [key, value] of Object.entries(provider.extraAuthParams)) {
        if (
          ((!isRestrictedGoogleEnabled() && isGoogleOAuthProvider(provider)) ||
            provider.id === 'google_calendar') &&
          key.trim().toLowerCase() === 'scope'
        ) {
          continue;
        }
        authorizeUrl.searchParams.set(key, value);
      }

      if (loginHint) {
        authorizeUrl.searchParams.set('login_hint', loginHint);
      }

      setNoStoreHeaders(res);
      res.redirect(302, authorizeUrl.toString());
    } catch (error) {
      if (error instanceof InvalidOAuthHostError) {
        res.status(400).json({
          error: 'invalid_host',
          message: error.message,
        });
        return;
      }
      safeLogError('oauth/start', 'Failed to initiate OAuth flow', error);
      res.status(500).json({
        error: 'server_error',
        message: 'Failed to initiate OAuth flow.',
      });
    }
  });

  router.post('/api-key', oauthRateLimiter, async (req: Request, res: Response) => {
    const parsed = apiKeySubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid API key submission.',
      });
      return;
    }

    let stateClaims;
    try {
      stateClaims = verifyState(parsed.data.state);
    } catch {
      res.status(400).json({
        error: 'invalid_state',
        message: 'Authorization session is invalid or expired. Please restart from Helm.',
      });
      return;
    }

    const callbackPort = resolveCallbackRedirectPort(stateClaims.port);
    const providerId = stateClaims.providerId;

    try {
      const provider = await loadProvider(providerId);
      if (!provider || !provider.enabled || provider.authType !== 'api_key') {
        res.status(404).json({
          error: 'provider_not_found',
          message: `API key provider "${providerId}" is not configured or disabled.`,
        });
        return;
      }

      const { claimId } = await issueClaimCode(
        providerId,
        {
          access_token: parsed.data.apiKey,
          refresh_token: null,
          expires_in: null,
          raw: {
            auth_type: 'api_key',
            ...(provider.apiKeyHeader ? { header: provider.apiKeyHeader } : {}),
          },
        },
        config.claimTtlSeconds,
        stateClaims.claimChallenge ? { claimChallenge: stateClaims.claimChallenge } : undefined,
      );

      const desktopCallbackUrl = buildDesktopCallbackRedirect(callbackPort, {
        claimId,
        state: stateClaims.clientState,
      });

      setNoStoreHeaders(res);
      res.redirect(302, desktopCallbackUrl);
    } catch (err) {
      safeLogError('oauth/api-key', 'Failed to save API key claim code', err);
      res.status(500).json({
        error: 'server_error',
        message: 'Failed to save API key claim code.',
      });
    }
  });

  router.get('/callback', oauthRateLimiter, async (req: Request, res: Response) => {
    const parsed = callbackQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: 'Invalid OAuth callback query parameters.',
      });
      return;
    }

    const { provider: queryProvider, code, state: signedState, error, error_description } = parsed.data;

    if (!signedState) {
      res.status(400).json({
        error: 'missing_state',
        message: 'Missing OAuth state parameter.',
      });
      return;
    }

    let stateClaims;
    try {
      stateClaims = verifyState(signedState);
    } catch {
      res.status(400).json({
        error: 'invalid_state',
        message: 'OAuth state signature is invalid or expired.',
      });
      return;
    }

    const callbackPort = resolveCallbackRedirectPort(stateClaims.port);

    if (error) {
      const localErrorUrl = buildDesktopCallbackRedirect(callbackPort, {
        error,
        errorDescription: error_description,
        state: stateClaims.clientState,
      });
      setNoStoreHeaders(res);
      res.redirect(302, localErrorUrl);
      return;
    }

    if (!code) {
      res.status(400).json({
        error: 'missing_code',
        message: 'Missing authorization code.',
      });
      return;
    }

    const providerId = stateClaims.providerId;
    if (queryProvider && queryProvider !== providerId) {
      res.status(400).json({
        error: 'provider_mismatch',
        message: 'Callback provider does not match signed state.',
      });
      return;
    }

    try {
      const provider = await loadProvider(providerId);
      if (!provider || !provider.enabled) {
        res.status(404).json({
          error: 'provider_not_found',
          message: `OAuth provider "${providerId}" is not configured or disabled.`,
        });
        return;
      }

      const scopeCheck = resolveAllowedProviderScopes(provider, {
        enableRestrictedGoogleScopes: isRestrictedGoogleEnabled(),
      });
      if (!scopeCheck.allowed) {
        res.status(403).json({
          error: 'restricted_scope_disabled',
          message:
            scopeCheck.reason ??
            `OAuth provider "${providerId}" is disabled while ENABLE_RESTRICTED_GOOGLE_SCOPES=false.`,
        });
        return;
      }

      let codeVerifier: string | undefined;
      if (provider.pkce) {
        if (!stateClaims.pkceId) {
          res.status(400).json({
            error: 'invalid_state',
            message: 'Missing PKCE verifier reference in OAuth state.',
          });
          return;
        }
        const verifier = await takePkceVerifier(stateClaims.pkceId, providerId);
        if (!verifier) {
          res.status(400).json({
            error: 'invalid_state',
            message: 'PKCE verifier is missing or expired. Please restart OAuth flow.',
          });
          return;
        }
        codeVerifier = verifier;
      }

      const redirectUri = buildRedirectUri(req, provider, isProdMode());
      const tokens = await exchangeCode(provider, code, redirectUri, codeVerifier);
      const { claimId } = await issueClaimCode(
        providerId,
        tokens,
        config.claimTtlSeconds,
        stateClaims.claimChallenge ? { claimChallenge: stateClaims.claimChallenge } : undefined,
      );

      const desktopCallbackUrl = buildDesktopCallbackRedirect(callbackPort, {
        claimId,
        state: stateClaims.clientState,
      });

      setNoStoreHeaders(res);
      res.redirect(302, desktopCallbackUrl);
    } catch (err) {
      if (err instanceof InvalidOAuthHostError) {
        res.status(400).json({
          error: 'invalid_host',
          message: err.message,
        });
        return;
      }
      if (err instanceof OAuthUpstreamError) {
        safeLogError('oauth/callback', `Upstream token exchange failed for "${providerId}"`, err);
        setNoStoreHeaders(res);
        res.status(err.statusCode).json({
          error: 'token_exchange_failed',
          message: err.message,
        });
        return;
      }

      safeLogError('oauth/callback', 'Unexpected OAuth callback error', err);
      res.status(500).json({
        error: 'server_error',
        message: 'Failed to complete OAuth callback.',
      });
    }
  });

  router.post('/claim', oauthRateLimiter, async (req: Request, res: Response) => {
    const parsed = claimBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: 'Request body must include a non-empty "claim_id".',
      });
      return;
    }

    try {
      const claimed = await takeClaimCode(
        parsed.data.claim_id,
        parsed.data.claim_verifier ? { claimVerifier: parsed.data.claim_verifier } : undefined,
      );
      if (!claimed) {
        setNoStoreHeaders(res);
        res.status(404).json({
          error: 'claim_not_found',
          message: 'Claim code is invalid, already used, or expired.',
        });
        return;
      }

      const authType = claimed.tokens.raw?.auth_type === 'api_key' ? 'api_key' : 'oauth2';
      let workspaceHash: string | undefined;
      if (claimed.providerId === 'slack') {
        const teamObj = claimed.tokens.raw?.team as { id?: unknown } | undefined;
        if (typeof teamObj?.id === 'string' && teamObj.id.trim().length > 0) {
          workspaceHash = createHash('sha256').update(teamObj.id.trim()).digest('hex');
        }
      }
      await trackProviderConnection(claimed.providerId, authType, workspaceHash).catch((err) => {
        safeLogError('oauth/claim', 'Failed to record provider connection metric', err);
      });

      setNoStoreHeaders(res);
      res.status(200).json({
        provider: claimed.providerId,
        ...claimed.tokens,
      });
    } catch (err) {
      safeLogError('oauth/claim', 'Failed to claim OAuth tokens', err);
      res.status(500).json({
        error: 'server_error',
        message: 'Failed to claim OAuth tokens.',
      });
    }
  });

  router.post('/refresh', oauthRateLimiter, async (req: Request, res: Response) => {
    const parsed = refreshBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: 'Request body must include "provider" and "refresh_token".',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { provider: providerId, refresh_token: refreshToken } = parsed.data;
    if (!isRestrictedGoogleEnabled() && isRestrictedGoogleProviderId(providerId)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({
        error: 'restricted_scope_disabled',
        message: 'This Google integration is gated for Helm v1.1 (CASA verification).',
      });
      return;
    }

    try {
      const provider = await loadProvider(providerId);
      if (!provider || !provider.enabled) {
        res.status(404).json({
          error: 'provider_not_found',
          message: `OAuth provider "${providerId}" is not configured or disabled.`,
        });
        return;
      }

      const scopeCheck = resolveAllowedProviderScopes(provider, {
        enableRestrictedGoogleScopes: isRestrictedGoogleEnabled(),
      });
      if (!scopeCheck.allowed) {
        res.status(403).json({
          error: 'restricted_scope_disabled',
          message:
            scopeCheck.reason ??
            `OAuth provider "${providerId}" is disabled while ENABLE_RESTRICTED_GOOGLE_SCOPES=false.`,
        });
        return;
      }

      if (provider.authType !== 'oauth2') {
        res.status(400).json({
          error: 'refresh_not_supported',
          message: `Provider "${providerId}" uses ${provider.authType} and does not support OAuth token refresh.`,
        });
        return;
      }

      const tokens = await refreshTokenUpstream(provider, refreshToken);
      setNoStoreHeaders(res);
      res.status(200).json({
        provider: provider.id,
        ...tokens,
      });
    } catch (err) {
      if (err instanceof OAuthUpstreamError) {
        const classified = classifyRefreshFailure(err);
        safeLogError('oauth/refresh', `Upstream token refresh failed for "${providerId}"`, err);
        setNoStoreHeaders(res);
        res.status(classified.httpStatus).json({
          error: classified.errorCode,
          reasonCode: classified.errorCode,
          upstreamError: err.upstreamError ?? null,
          message: err.message,
        });
        return;
      }

      safeLogError('oauth/refresh', 'Unexpected OAuth refresh error', err);
      res.status(500).json({
        error: 'server_error',
        message: 'Failed to refresh OAuth token.',
      });
    }
  });

  router.post('/revoke', oauthRateLimiter, async (req: Request, res: Response) => {
    const parsed = revokeBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message:
          parsed.error.issues[0]?.message ??
          'Request body must include "provider" and at least one token to revoke.',
      });
      return;
    }

    const { provider: providerId, token, refresh_token, access_token } = parsed.data;

    try {
      const provider = await loadProvider(providerId).catch((err) => {
        safeLogError('oauth/revoke', `Failed to load provider config for "${providerId}"`, err);
        return null;
      });

      const result = await revokeTokensUpstream({
        providerId,
        provider,
        refreshToken: refresh_token ?? token ?? null,
        accessToken: access_token ?? (!refresh_token && token ? token : null),
      });

      setNoStoreHeaders(res);
      res.status(200).json({
        provider: result.provider,
        supported: result.supported,
        revoked: result.revoked,
        ...(result.alreadyRevoked ? { alreadyRevoked: true } : {}),
      });
    } catch (err) {
      safeLogError('oauth/revoke', `Upstream token revocation failed for "${providerId}"`, err);
      setNoStoreHeaders(res);
      res.status(502).json({
        error: 'revoke_failed',
        message: `Failed to revoke upstream OAuth token for "${providerId}".`,
      });
    }
  });

  return router;
}
