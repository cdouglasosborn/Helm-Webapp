import type { NextFunction, Request, Response } from 'express';
import { upsertUserProfile } from '../db/users.js';
import { verifyFirebaseIdToken } from '../services/firebaseAuth.js';
import type { UserDocument } from '../types.js';

export interface AuthenticatedRequest extends Request {
  authUser?: UserDocument;
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: 'unauthorized',
      message: 'Authentication required. Please sign in to your Helm account.',
    });
    return;
  }

  let profile;
  try {
    profile = await verifyFirebaseIdToken(token);
  } catch (err) {
    console.warn('[requireAuth] Token verification failed:', err instanceof Error ? err.message : err);
    res.status(401).json({
      error: 'invalid_token',
      message: 'Your session has expired or is invalid. Please sign in again.',
    });
    return;
  }

  try {
    req.authUser = await upsertUserProfile(profile);
    next();
  } catch (err) {
    console.error('[requireAuth] User profile sync failed:', err instanceof Error ? err.message : err);
    res.status(500).json({
      error: 'profile_sync_failed',
      message: 'Could not connect to Helm account storage. Please try again.',
    });
  }
}

export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    next();
    return;
  }

  try {
    const profile = await verifyFirebaseIdToken(token);
    req.authUser = await upsertUserProfile(profile);
  } catch {
    // Ignore invalid optional tokens so unauthenticated routes continue normally
  }
  next();
}
