import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type AppOptions,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { config } from '../config.js';
import { safeLogError, safeLogWarn } from './safeLogger.js';
import type { AuthUserProfile } from '../types.js';

let initializedApp: App | null = null;

function parseServiceAccount(raw: string): ServiceAccount | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const jsonText = trimmed.startsWith('{')
      ? trimmed
      : Buffer.from(trimmed, 'base64').toString('utf8');
    return JSON.parse(jsonText) as ServiceAccount;
  } catch (err) {
    safeLogError('firebaseAuth', 'Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON', err);
    return null;
  }
}

export function isFirebaseAuthConfigured(): boolean {
  return Boolean(config.firebaseWebApiKey && (config.firebaseProjectId || config.firebaseAuthDomain));
}

export function getFirebaseAdminApp(): App {
  if (initializedApp) return initializedApp;
  const existing = getApps();
  if (existing.length > 0 && existing[0]) {
    initializedApp = existing[0];
    return initializedApp;
  }

  const serviceAccount = parseServiceAccount(config.firebaseServiceAccountJson);
  const options: AppOptions = {};
  if (config.firebaseProjectId) {
    options.projectId = config.firebaseProjectId;
  }
  if (serviceAccount) {
    options.credential = cert(serviceAccount);
  } else {
    options.credential = applicationDefault();
  }

  initializedApp = initializeApp(options);
  return initializedApp;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<AuthUserProfile> {
  const app = getFirebaseAdminApp();
  const decoded = await getAuth(app).verifyIdToken(idToken, true);
  const email = (decoded.email ?? '').trim().toLowerCase();
  if (!email) {
    throw new Error('Firebase account does not have an email address.');
  }

  const signInProvider =
    typeof decoded.firebase?.sign_in_provider === 'string'
      ? decoded.firebase.sign_in_provider
      : 'password';

  return {
    uid: decoded.uid,
    email,
    displayName: typeof decoded.name === 'string' && decoded.name.trim() ? decoded.name.trim() : null,
    photoURL: typeof decoded.picture === 'string' && decoded.picture.trim() ? decoded.picture.trim() : null,
    provider: signInProvider,
  };
}

export async function refreshFirebaseIdToken(refreshToken: string): Promise<{
  idToken: string;
  refreshToken: string;
  expiresIn: number;
  uid: string;
}> {
  if (!config.firebaseWebApiKey) {
    throw new Error('FIREBASE_WEB_API_KEY is not configured on the server.');
  }

  const url = `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.firebaseWebApiKey)}`;
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = (await res.json()) as {
    id_token?: string;
    refresh_token?: string;
    expires_in?: string;
    user_id?: string;
    error?: { message?: string };
  };

  if (!res.ok || !data.id_token || !data.refresh_token) {
    throw new Error(data.error?.message ?? 'Could not refresh Firebase session.');
  }

  return {
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expiresIn: Number.parseInt(data.expires_in ?? '3600', 10) || 3600,
    uid: data.user_id ?? '',
  };
}

export async function deleteFirebaseUser(uid: string): Promise<void> {
  const app = getFirebaseAdminApp();
  const auth = getAuth(app);
  try {
    // Invalidate all active Firebase refresh tokens prior to deleting the account
    await auth.revokeRefreshTokens(uid);
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code !== 'auth/user-not-found') {
      safeLogWarn('firebaseAuth', 'Could not revoke Firebase refresh tokens prior to deletion', err);
    }
  }
  try {
    await auth.deleteUser(uid);
  } catch (err: unknown) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (code === 'auth/user-not-found') {
      return;
    }
    throw err;
  }
}
