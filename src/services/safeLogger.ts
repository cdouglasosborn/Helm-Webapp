const REDACTED = '[REDACTED]';

const SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  // PEM private key blocks
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: REDACTED,
  },
  // Authorization headers (Bearer / Basic)
  {
    pattern: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: `$1 ${REDACTED}`,
  },
  // JWTs (header.payload.signature)
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: REDACTED,
  },
  // Google OAuth access tokens (ya29.*), refresh tokens (1//*), client secrets (GOCSPX-*)
  {
    pattern: /\bya29\.[A-Za-z0-9._-]{10,}\b/g,
    replacement: REDACTED,
  },
  {
    pattern: /\b1\/\/[A-Za-z0-9._-]{10,}\b/g,
    replacement: REDACTED,
  },
  {
    pattern: /\bGOCSPX-[A-Za-z0-9._-]{8,}\b/g,
    replacement: REDACTED,
  },
  // Stripe secret / webhook / restricted keys
  {
    pattern: /\b(?:sk|rk|whsec)_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
    replacement: REDACTED,
  },
  // Slack / GitHub / common vendor tokens
  {
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: REDACTED,
  },
  {
    pattern: /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g,
    replacement: REDACTED,
  },
  // Query string / form-encoded sensitive parameters
  {
    pattern:
      /([?&](?:access_token|refresh_token|id_token|client_secret|code_verifier|code|api_key|apiKey|token|secret|password|key)=)([^&\s'"]+)/gi,
    replacement: `$1${REDACTED}`,
  },
  // JSON string fields for sensitive keys
  {
    pattern:
      /("(?:access_token|refresh_token|id_token|client_secret|code_verifier|api_key|apiKey|password|authorization|token|secret|private_key)"\s*:\s*")([^"]*)(")/gi,
    replacement: `$1${REDACTED}$3`,
  },
  // Plain key=value or key: value logs for sensitive keys
  {
    pattern:
      /\b(access_token|refresh_token|id_token|client_secret|code_verifier|api_key|apiKey|password|private_key)(\s*[:=]\s*)([^\s,;'"}\]]+)/gi,
    replacement: `$1$2${REDACTED}`,
  },
];

/**
 * Redacts OAuth tokens, authorization codes, client secrets, JWTs, API keys,
 * and private keys from any string before writing to Cloud Run stdout/stderr.
 */
export function redactSecrets(input: string, maxLength = 320): string {
  let sanitized = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, replacement);
  }
  if (sanitized.length > maxLength) {
    return `${sanitized.slice(0, maxLength)}…`;
  }
  return sanitized;
}

/**
 * Formats an unknown error into a safe, single-line diagnostic string without
 * dumping enumerable properties (such as HTTP response bodies, headers, or
 * upstream token payloads).
 */
export function formatSafeError(err: unknown): string {
  if (err instanceof Error) {
    const meta: string[] = [];
    if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
      meta.push(`status=${(err as { statusCode: number }).statusCode}`);
    }
    if ('code' in err) {
      const code = (err as { code?: unknown }).code;
      if (typeof code === 'string' || typeof code === 'number') {
        meta.push(`code=${String(code)}`);
      }
    }
    const prefix = meta.length > 0 ? `${err.name}(${meta.join(', ')})` : err.name;
    return `${prefix}: ${redactSecrets(err.message || 'Unknown error')}`;
  }
  if (typeof err === 'string') {
    return redactSecrets(err);
  }
  return 'Unknown error';
}

export function safeLogError(scope: string, message: string, err?: unknown): void {
  const safeMessage = redactSecrets(message);
  if (err !== undefined) {
    console.error(`[${scope}] ${safeMessage} (${formatSafeError(err)})`);
  } else {
    console.error(`[${scope}] ${safeMessage}`);
  }
}

export function safeLogWarn(scope: string, message: string, err?: unknown): void {
  const safeMessage = redactSecrets(message);
  if (err !== undefined) {
    console.warn(`[${scope}] ${safeMessage} (${formatSafeError(err)})`);
  } else {
    console.warn(`[${scope}] ${safeMessage}`);
  }
}
