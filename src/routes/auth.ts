import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import {
  LicenseDomainError,
  activateLicenseDevice,
  getLicenseByEmail,
  getLicenseByUserId,
  linkLicenseToUser,
  revokeUserLicenses,
  startServerTrial,
} from '../db/licenses.js';
import {
  consumeDesktopAuthClaim,
  createDesktopAuthClaim,
  deleteUserAccountData,
  getCloudBackupMeta,
  getUserById,
  updateUserLicenseLink,
  upsertUserProfile,
} from '../db/users.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/requireAuth.js';
import {
  deleteFirebaseUser,
  isFirebaseAuthConfigured,
  refreshFirebaseIdToken,
  verifyFirebaseIdToken,
} from '../services/firebaseAuth.js';
import {
  buildSignedEntitlement,
  cancelStripeSubscriptionIfActive,
  getStripeSubscriptionDetails,
} from './billing.js';
import type { LicenseDocument, UserDocument } from '../types.js';

const desktopClaimSchema = z.object({
  idToken: z.string().min(20),
  refreshToken: z.string().min(10),
  expiresIn: z.number().int().min(60).max(86400).optional().default(3600),
});

const desktopExchangeSchema = z.object({
  claimCode: z.string().uuid(),
  deviceId: z.string().trim().min(8).max(128),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
});

const refreshTokenSchema = z.object({
  refreshToken: z.string().min(10),
});

const entitlementSchema = z.object({
  deviceId: z.string().trim().min(8).max(128),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
});

async function resolveAndLinkUserLicense(user: UserDocument): Promise<LicenseDocument | null> {
  let license = await getLicenseByUserId(user.uid);
  if (!license && user.email) {
    license = await getLicenseByEmail(user.email);
    if (license) {
      license = (await linkLicenseToUser(license.licenseKey, user.uid)) ?? license;
    }
  }
  if (license && (user.licenseKey !== license.licenseKey || user.stripeCustomerId !== license.stripeCustomerId)) {
    await updateUserLicenseLink(user.uid, {
      licenseKey: license.licenseKey,
      stripeCustomerId: license.stripeCustomerId,
    }).catch(() => {});
  }
  return license;
}

async function resolveEntitlementForDevice(
  user: UserDocument,
  deviceId: string,
  deviceName: string,
): Promise<{
  license: LicenseDocument | null;
  entitlementToken: string | null;
  licenseKey: string | null;
  warning: string | null;
}> {
  const license = await resolveAndLinkUserLicense(user);
  if (!license) {
    return { license: null, entitlementToken: null, licenseKey: null, warning: null };
  }

  try {
    const activated = await activateLicenseDevice({
      licenseKey: license.licenseKey,
      deviceId,
      deviceName,
    });
    const { token } = buildSignedEntitlement(activated, deviceId);
    return {
      license: activated,
      entitlementToken: token,
      licenseKey: activated.licenseKey,
      warning: null,
    };
  } catch (err) {
    if (err instanceof LicenseDomainError) {
      return {
        license,
        entitlementToken: null,
        licenseKey: license.licenseKey,
        warning: err.message,
      };
    }
    throw err;
  }
}

export function createAuthApiRouter(): Router {
  const router = Router();

  // Public Firebase Web SDK configuration for /login and /pricing
  router.get('/config', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json({
      enabled: isFirebaseAuthConfigured(),
      firebase: {
        apiKey: config.firebaseWebApiKey,
        authDomain: config.firebaseAuthDomain || (config.firebaseProjectId ? `${config.firebaseProjectId}.firebaseapp.com` : ''),
        projectId: config.firebaseProjectId,
        appId: config.firebaseAppId,
      },
    });
  });

  // Web login page exchanges a verified Firebase session for a 60s single-use desktop claim code
  router.post('/desktop-claim', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = desktopClaimSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid desktop claim payload.' });
      return;
    }

    try {
      const verified = await verifyFirebaseIdToken(parsed.data.idToken);
      if (verified.uid !== req.authUser?.uid) {
        res.status(403).json({ error: 'uid_mismatch', message: 'Token does not match authenticated user.' });
        return;
      }

      const { claimCode, expiresAt } = await createDesktopAuthClaim({
        uid: verified.uid,
        idToken: parsed.data.idToken,
        refreshToken: parsed.data.refreshToken,
        expiresIn: parsed.data.expiresIn,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        claimCode,
        expiresAt: expiresAt.toISOString(),
      });
    } catch (err) {
      console.error('[auth/desktop-claim] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Could not create desktop sign-in handoff.' });
    }
  });

  // Electron Main exchanges the single-use claim code for tokens, user profile, entitlement, and cloud backup meta
  router.post('/desktop-exchange', async (req: Request, res: Response) => {
    const parsed = desktopExchangeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid desktop exchange request.' });
      return;
    }

    try {
      const claim = await consumeDesktopAuthClaim(parsed.data.claimCode);
      if (!claim) {
        res.status(404).json({
          error: 'claim_expired',
          message: 'Sign-in handoff code has expired or was already used. Please try signing in again.',
        });
        return;
      }

      const profile = await verifyFirebaseIdToken(claim.idToken);
      const user = await upsertUserProfile(profile);
      const [entitlementResult, cloudBackupMeta] = await Promise.all([
        resolveEntitlementForDevice(user, parsed.data.deviceId, parsed.data.deviceName),
        getCloudBackupMeta(user.uid),
      ]);

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        user: {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL,
          provider: user.provider,
        },
        cloudSyncEnabled: user.cloudSyncEnabled,
        cloudBackupMeta,
        idToken: claim.idToken,
        refreshToken: claim.refreshToken,
        expiresIn: claim.expiresIn,
        entitlementToken: entitlementResult.entitlementToken,
        licenseKey: entitlementResult.licenseKey,
        entitlementWarning: entitlementResult.warning,
        serverTime: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      console.error('[auth/desktop-exchange] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Could not complete desktop sign-in.' });
    }
  });

  // Refresh an expired Firebase ID token using the stored refresh token
  router.post('/refresh', async (req: Request, res: Response) => {
    const parsed = refreshTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Missing refresh token.' });
      return;
    }

    try {
      const refreshed = await refreshFirebaseIdToken(parsed.data.refreshToken);
      const user = refreshed.uid ? await getUserById(refreshed.uid) : null;

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        idToken: refreshed.idToken,
        refreshToken: refreshed.refreshToken,
        expiresIn: refreshed.expiresIn,
        user: user
          ? {
              uid: user.uid,
              email: user.email,
              displayName: user.displayName,
              photoURL: user.photoURL,
              provider: user.provider,
            }
          : null,
      });
    } catch (err) {
      console.warn('[auth/refresh] Failed:', err instanceof Error ? err.message : err);
      res.status(401).json({
        error: 'refresh_failed',
        message: 'Could not refresh your session. Please sign in again.',
      });
    }
  });

  // Fetch current authenticated user, license summary, and cloud backup metadata
  router.get('/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const [license, cloudBackupMeta] = await Promise.all([
        resolveAndLinkUserLicense(user),
        getCloudBackupMeta(user.uid),
      ]);

      const stripeDetails = license ? await getStripeSubscriptionDetails(license) : null;

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        user: {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL,
          provider: user.provider,
        },
        cloudSyncEnabled: user.cloudSyncEnabled,
        cloudBackupMeta,
        license: license
          ? {
              plan: license.plan,
              status: stripeDetails?.status ?? license.status,
              trialEndsAt: stripeDetails?.trialEndsAt ?? license.trialEndsAt,
              currentPeriodEnd: stripeDetails?.currentPeriodEnd ?? license.currentPeriodEnd,
              hasStripeCustomer: Boolean(license.stripeCustomerId),
              hasStripeSubscription: Boolean(license.stripeSubscriptionId),
              interval:
                stripeDetails?.interval ??
                (license.plan === 'pro_annual'
                  ? 'annual'
                  : license.plan === 'pro_monthly'
                    ? 'monthly'
                    : null),
              amountCents: stripeDetails?.amountCents ?? null,
              currency: stripeDetails?.currency ?? null,
              cancelAtPeriodEnd: stripeDetails?.cancelAtPeriodEnd ?? false,
              paymentMethod: stripeDetails?.paymentMethod ?? null,
              promoCode: license.promoCode ?? null,
              promoExpiresAt: license.promoExpiresAt ?? null,
            }
          : {
              plan: 'free',
              status: 'active',
              trialEndsAt: null,
              currentPeriodEnd: null,
              hasStripeCustomer: false,
              hasStripeSubscription: false,
              interval: null,
              amountCents: null,
              currency: null,
              cancelAtPeriodEnd: false,
              paymentMethod: null,
              promoCode: null,
              promoExpiresAt: null,
            },
      });
    } catch (err) {
      console.error('[auth/me] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to load account profile.' });
    }
  });

  // Permanently delete the authenticated user's Helm account, cloud backup, and cancel any active Stripe subscription
  router.delete('/account', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const revokedLicenses = await revokeUserLicenses(user.uid, user.email);
      for (const license of revokedLicenses) {
        if (license.stripeSubscriptionId) {
          await cancelStripeSubscriptionIfActive(license.stripeSubscriptionId);
        }
      }

      await deleteUserAccountData(user.uid);
      await deleteFirebaseUser(user.uid);

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ deleted: true });
    } catch (err) {
      console.error('[auth/account] Error deleting account:', err);
      res.status(500).json({
        error: 'delete_account_failed',
        message: 'Could not delete your account right now. Please try again or contact support.',
      });
    }
  });

  // Resolve and mint a signed Ed25519 entitlement token for the authenticated user & device
  router.post('/entitlement', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = entitlementSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Missing device identifier.' });
      return;
    }

    const user = req.authUser!;
    try {
      const result = await resolveEntitlementForDevice(
        user,
        parsed.data.deviceId,
        parsed.data.deviceName,
      );

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        entitlementToken: result.entitlementToken,
        licenseKey: result.licenseKey,
        warning: result.warning,
        serverTime: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      console.error('[auth/entitlement] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Could not sync account entitlement.' });
    }
  });

  // Start a 30-day Pro trial tied to the authenticated account + device
  router.post('/start-trial', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = entitlementSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Missing device identifier.' });
      return;
    }

    const user = req.authUser!;
    try {
      const doc = await startServerTrial({
        email: user.email,
        userId: user.uid,
        deviceId: parsed.data.deviceId,
        deviceName: parsed.data.deviceName,
      });
      await updateUserLicenseLink(user.uid, { licenseKey: doc.licenseKey }).catch(() => {});
      const { token, payload } = buildSignedEntitlement(doc, parsed.data.deviceId);

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        entitlementToken: token,
        licenseKey: doc.licenseKey,
        entitlement: payload,
        serverTime: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      if (err instanceof LicenseDomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[auth/start-trial] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Could not start 30-day Pro trial.' });
    }
  });

  return router;
}
