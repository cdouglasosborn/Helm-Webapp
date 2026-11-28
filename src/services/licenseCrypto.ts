import crypto from 'node:crypto';
import { config } from '../config.js';
import type { SignedEntitlementPayload } from '../types.js';

const TOKEN_PREFIX = 'helm1';
const LICENSE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

interface KeyPairCache {
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
  publicKeyPem: string;
  ephemeral: boolean;
}

let cachedKeys: KeyPairCache | null = null;

function decodeKeyInput(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('-----BEGIN ')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  return Buffer.from(trimmed, 'base64').toString('utf8');
}

function getSigningKeys(): KeyPairCache {
  if (cachedKeys) return cachedKeys;

  if (config.licenseSigningPrivateKey) {
    const privatePem = decodeKeyInput(config.licenseSigningPrivateKey);
    const privateKey = crypto.createPrivateKey(privatePem);
    const publicKey = config.licenseSigningPublicKey
      ? crypto.createPublicKey(decodeKeyInput(config.licenseSigningPublicKey))
      : crypto.createPublicKey(privateKey);
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    cachedKeys = { privateKey, publicKey, publicKeyPem, ephemeral: false };
    return cachedKeys;
  }

  if (config.isProd) {
    throw new Error(
      'LICENSE_SIGNING_PRIVATE_KEY must be configured in production to issue tamper-resistant Ed25519 license tokens.',
    );
  }

  // Development-only ephemeral Ed25519 keypair so local testing works out of the box
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  console.warn(
    '[licenseCrypto] Using ephemeral dev Ed25519 keypair. Set LICENSE_SIGNING_PRIVATE_KEY for persistent tokens.',
  );
  cachedKeys = { privateKey, publicKey, publicKeyPem, ephemeral: true };
  return cachedKeys;
}

export function getLicensePublicKeyPem(): string {
  return getSigningKeys().publicKeyPem;
}

export function generateLicenseKey(): string {
  const bytes = crypto.randomBytes(16);
  let chars = '';
  for (let i = 0; i < 16; i += 1) {
    chars += LICENSE_ALPHABET[bytes[i]! % LICENSE_ALPHABET.length];
  }
  return `HELM-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

export function hashIdentifier(value: string): string {
  return crypto.createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
}

/**
 * Signs an entitlement payload with Ed25519.
 * Format: `helm1.<base64url(json)>.<base64url(ed25519_sig)>`
 */
export function signEntitlementToken(payload: SignedEntitlementPayload): string {
  const { privateKey } = getSigningKeys();
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${TOKEN_PREFIX}.${encodedPayload}`;
  const signature = crypto.sign(null, Buffer.from(signingInput, 'utf8'), privateKey);
  return `${signingInput}.${signature.toString('base64url')}`;
}

export function verifyEntitlementToken(
  token: string,
  expectedDeviceId?: string,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000),
): SignedEntitlementPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return null;
  }

  const [, encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) {
    return null;
  }

  try {
    const { publicKey } = getSigningKeys();
    const signingInput = `${TOKEN_PREFIX}.${encodedPayload}`;
    const sigBytes = Buffer.from(encodedSig, 'base64url');
    const valid = crypto.verify(null, Buffer.from(signingInput, 'utf8'), publicKey, sigBytes);
    if (!valid) {
      return null;
    }

    const payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as SignedEntitlementPayload;

    if (payload.v !== 1 || typeof payload.exp !== 'number' || payload.exp < nowUnixSeconds) {
      return null;
    }

    if (expectedDeviceId && payload.deviceId !== expectedDeviceId) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
