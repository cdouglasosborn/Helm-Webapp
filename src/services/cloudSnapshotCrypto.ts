import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { config } from '../config.js';

const PREFIX_V1 = 'v1';
const PREFIX_V2_GZIP = 'v2';

function resolveMasterKey(): Buffer {
  const raw = config.cloudSyncEncryptionKey.trim();
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    const base64Buf = Buffer.from(raw, 'base64');
    if (base64Buf.length === 32) {
      return base64Buf;
    }
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }

  if (config.isProd) {
    throw new Error('CLOUD_SYNC_ENCRYPTION_KEY must be configured in production.');
  }

  // Dev fallback derived from STATE_SIGNING_SECRET so local testing works without extra setup
  const fallbackSeed = config.stateSigningSecret || 'helm-local-dev-cloud-sync-key';
  return crypto.createHash('sha256').update(`helm-cloud-sync:${fallbackSeed}`, 'utf8').digest();
}

/**
 * Compresses (gzip) and encrypts a JSON-serializable cloud backup snapshot using AES-256-GCM
 * with the user's `uid` bound as Additional Authenticated Data (AAD).
 */
export function encryptCloudSnapshot(uid: string, snapshot: unknown): string {
  const key = resolveMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`helm-cloud-backup:${uid}`, 'utf8'));

  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    PREFIX_V2_GZIP,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

export function decryptCloudSnapshot<T = Record<string, unknown>>(uid: string, blob: string): T {
  const parts = blob.split(':');
  const prefix = parts[0];
  if (parts.length !== 4 || (prefix !== PREFIX_V1 && prefix !== PREFIX_V2_GZIP)) {
    throw new Error('Invalid encrypted cloud backup format.');
  }
  const [, ivB64, tagB64, ctB64] = parts;
  if (!ivB64 || !tagB64 || !ctB64) {
    throw new Error('Malformed encrypted cloud backup payload.');
  }

  const key = resolveMasterKey();
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(`helm-cloud-backup:${uid}`, 'utf8'));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const plaintext =
    prefix === PREFIX_V2_GZIP
      ? zlib.gunzipSync(decrypted).toString('utf8')
      : decrypted.toString('utf8');
  return JSON.parse(plaintext) as T;
}
