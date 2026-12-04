import { createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config, requireStateSigningSecret } from '../config.js';
import type { OAuthStateClaims } from '../types.js';

const stateClaimsSchema = z.object({
  providerId: z.string().min(1),
  port: z.number().int().min(1).max(65535).optional(),
  clientState: z.string().min(1).optional(),
  pkceId: z.string().min(1).optional(),
  claimChallenge: z.string().min(16).max(256).optional(),
  exp: z.number().int(),
});

export interface SignStateInput {
  providerId: string;
  port?: number;
  clientState?: string;
  pkceId?: string;
  claimChallenge?: string;
}

export function signOAuthState(
  input: SignStateInput,
  ttlSeconds: number = config.stateTtlSeconds,
): string {
  const secret = requireStateSigningSecret();
  return jwt.sign(
    {
      providerId: input.providerId,
      ...(input.port !== undefined ? { port: input.port } : {}),
      ...(input.clientState !== undefined ? { clientState: input.clientState } : {}),
      ...(input.pkceId !== undefined ? { pkceId: input.pkceId } : {}),
      ...(input.claimChallenge !== undefined ? { claimChallenge: input.claimChallenge } : {}),
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: ttlSeconds,
    },
  );
}

export function verifyOAuthState(token: string): OAuthStateClaims {
  const secret = requireStateSigningSecret();
  const decoded = jwt.verify(token, secret, {
    algorithms: ['HS256'],
  });

  if (typeof decoded === 'string' || !decoded) {
    throw new Error('Invalid state token payload.');
  }

  return stateClaimsSchema.parse(decoded);
}

/**
 * Constant-time verification that an S256 PKCE verifier hashes to the expected base64url challenge.
 */
export function verifyS256Challenge(
  verifier: string | undefined,
  expectedChallenge: string,
): boolean {
  if (!verifier || !expectedChallenge) {
    return false;
  }
  const computed = createHash('sha256').update(verifier, 'utf8').digest('base64url');
  const computedHash = createHash('sha256').update(computed).digest();
  const expectedHash = createHash('sha256').update(expectedChallenge).digest();
  return timingSafeEqual(computedHash, expectedHash);
}
