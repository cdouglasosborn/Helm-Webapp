import crypto from 'node:crypto';
import { config } from '../config.js';

export type BrokerSecretPurpose =
  | 'claim_code'
  | 'pkce_verifier'
  | 'desktop_auth_claim'
  | 'oauth_provider_secret'
  | 'user_byok_ai_key';

const ENVELOPE_PREFIX = 'enc:v1';
const HKDF_SALT = Buffer.from('helm-oauth-broker-at-rest-v1', 'utf8');

export interface BrokerCryptoOptions {
  rawKey?: string;
  isProd?: boolean;
  fallbackSecret?: string;
}

function parseMasterKeyMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const base64Buf = Buffer.from(trimmed, 'base64');
  if (base64Buf.length === 32) {
    return base64Buf;
  }
  const base64UrlBuf = Buffer.from(trimmed, 'base64url');
  if (base64UrlBuf.length === 32) {
    return base64UrlBuf;
  }
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

function resolveMasterKey(options: BrokerCryptoOptions = {}): Buffer {
  const isProd = options.isProd ?? config.isProd;
  const candidate =
    options.rawKey?.trim() ||
    config.oauthTokenEncryptionKey.trim() ||
    config.cloudSyncEncryptionKey.trim();

  if (candidate) {
    return parseMasterKeyMaterial(candidate);
  }

  if (isProd) {
    throw new Error(
      'OAUTH_TOKEN_ENCRYPTION_KEY or CLOUD_SYNC_ENCRYPTION_KEY must be configured in production.',
    );
  }

  const fallbackSeed =
    options.fallbackSecret ?? config.stateSigningSecret ?? 'helm-local-dev-broker-token-key';
  return crypto
    .createHash('sha256')
    .update(`helm-broker-dev-master:${fallbackSeed || 'default'}`, 'utf8')
    .digest();
}

function derivePurposeKey(purpose: BrokerSecretPurpose, options?: BrokerCryptoOptions): Buffer {
  const masterKey = resolveMasterKey(options);
  return Buffer.from(
    crypto.hkdfSync('sha256', masterKey, HKDF_SALT, Buffer.from(purpose, 'utf8'), 32),
  );
}

export function isEncryptedBrokerValue(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(`${ENVELOPE_PREFIX}:`);
}

/**
 * Encrypts a UTF-8 string using AES-256-GCM with a purpose-separated HKDF key
 * and Additional Authenticated Data (AAD) bound to the record context.
 */
export function encryptBrokerString(
  purpose: BrokerSecretPurpose,
  aadContext: string,
  plaintext: string,
  options?: BrokerCryptoOptions,
): string {
  const key = derivePurposeKey(purpose, options);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(`${purpose}:${aadContext}`, 'utf8'));

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENVELOPE_PREFIX,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

/**
 * Decrypts a value encrypted by `encryptBrokerString` and verifies both the
 * AES-GCM authentication tag and the record-scoped AAD context.
 */
export function decryptBrokerString(
  purpose: BrokerSecretPurpose,
  aadContext: string,
  envelope: string,
  options?: BrokerCryptoOptions,
): string {
  const parts = envelope.split(':');
  // Format: enc:v1:<iv>:<tag>:<ciphertext> -> 5 colon-separated segments
  if (parts.length !== 5 || parts[0] !== 'enc' || parts[1] !== 'v1') {
    throw new Error('Invalid encrypted broker payload format.');
  }
  const [, , ivB64, tagB64, ctB64] = parts;
  if (!ivB64 || !tagB64 || !ctB64) {
    throw new Error('Malformed encrypted broker payload.');
  }

  const key = derivePurposeKey(purpose, options);
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');
  if (iv.byteLength !== 12 || authTag.byteLength !== 16) {
    throw new Error('Invalid AES-256-GCM IV or authentication tag length.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(`${purpose}:${aadContext}`, 'utf8'));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function encryptBrokerJson(
  purpose: BrokerSecretPurpose,
  aadContext: string,
  payload: unknown,
  options?: BrokerCryptoOptions,
): string {
  return encryptBrokerString(purpose, aadContext, JSON.stringify(payload), options);
}

export function decryptBrokerJson<T>(
  purpose: BrokerSecretPurpose,
  aadContext: string,
  envelope: string,
  options?: BrokerCryptoOptions,
): T {
  const plaintext = decryptBrokerString(purpose, aadContext, envelope, options);
  return JSON.parse(plaintext) as T;
}

/**
 * Encrypts a provider OAuth clientSecret for Firestore persistence.
 * Empty values remain empty; already-encrypted envelopes are preserved.
 */
export function encryptProviderClientSecret(
  providerId: string,
  clientSecret: string,
  options?: BrokerCryptoOptions,
): string {
  const trimmed = clientSecret.trim();
  if (!trimmed) return '';
  if (isEncryptedBrokerValue(trimmed)) {
    // Validate it decrypts cleanly under this provider's AAD before keeping
    decryptBrokerString('oauth_provider_secret', providerId, trimmed, options);
    return trimmed;
  }
  return encryptBrokerString('oauth_provider_secret', providerId, trimmed, options);
}

/**
 * Decrypts a provider OAuth clientSecret loaded from Firestore.
 * Supports zero-downtime migration by returning legacy plaintext values as-is until re-saved.
 */
export function decryptProviderClientSecret(
  providerId: string,
  storedSecret: string,
  options?: BrokerCryptoOptions,
): string {
  if (!storedSecret) return '';
  if (!isEncryptedBrokerValue(storedSecret)) {
    return storedSecret;
  }
  return decryptBrokerString('oauth_provider_secret', providerId, storedSecret, options);
}
