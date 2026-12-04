import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getProvider } from '../db/firestore.js';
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
  loadCloudBackup,
  updateUserLicenseLink,
  upsertUserProfile,
} from '../db/users.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/requireAuth.js';
import { createIpRateLimiter } from '../middleware/rateLimit.js';
import {
  deleteFirebaseUser,
  isFirebaseAuthConfigured,
  refreshFirebaseIdToken,
  verifyFirebaseIdToken,
} from '../services/firebaseAuth.js';
import { revokeProviderTokens } from '../services/oauthExchange.js';
import { safeLogError, safeLogWarn } from '../services/safeLogger.js';
import {
  buildSignedEntitlement,
  cancelStripeSubscriptionIfActive,
  getStripeSubscriptionDetails,
} from './billing.js';
import type { LicenseDocument, UserDocument } from '../types.js';

export interface AuthApiRouterDeps {
  requireAuth?: typeof requireAuth;
  verifyFirebaseIdToken?: typeof verifyFirebaseIdToken;
  refreshFirebaseIdToken?: typeof refreshFirebaseIdToken;
  deleteFirebaseUser?: typeof deleteFirebaseUser;
  createDesktopAuthClaim?: typeof createDesktopAuthClaim;
  consumeDesktopAuthClaim?: typeof consumeDesktopAuthClaim;
  getUserById?: typeof getUserById;
  upsertUserProfile?: typeof upsertUserProfile;
  updateUserLicenseLink?: typeof updateUserLicenseLink;
  getCloudBackupMeta?: typeof getCloudBackupMeta;
  loadCloudBackup?: typeof loadCloudBackup;
  deleteUserAccountData?: typeof deleteUserAccountData;
  getProvider?: typeof getProvider;
  revokeProviderTokens?: typeof revokeProviderTokens;
  revokeUserLicenses?: typeof revokeUserLicenses;
  cancelStripeSubscriptionIfActive?: typeof cancelStripeSubscriptionIfActive;
  getStripeSubscriptionDetails?: typeof getStripeSubscriptionDetails;
  getLicenseByUserId?: typeof getLicenseByUserId;
  getLicenseByEmail?: typeof getLicenseByEmail;
  linkLicenseToUser?: typeof linkLicenseToUser;
  activateLicenseDevice?: typeof activateLicenseDevice;
  startServerTrial?: typeof startServerTrial;
  buildSignedEntitlement?: typeof buildSignedEntitlement;
}

const deleteAccountBodySchema = z
  .object({
    oauthTokensToRevoke: z
      .array(
        z.object({
          providerId: z.string().trim().min(1).max(64),
          refreshToken: z.string().trim().min(1).nullable().optional(),
          accessToken: z.string().trim().min(1).nullable().optional(),
        }),
      )
      .max(100)
      .optional(),
  })
  .optional();

const desktopClaimSchema = z.object({
  idToken: z.string().min(20),
  refreshToken: z.string().min(10),
  expiresIn: z.number().int().min(60).max(86400).optional().default(3600),
  codeChallenge: z
    .string()
    .trim()
    .min(32)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});

const desktopExchangeSchema = z.object({
  claimCode: z.string().uuid(),
  deviceId: z.string().trim().min(8).max(128),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
  codeVerifier: z
    .string()
    .trim()
    .min(32)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});

const refreshTokenSchema = z.object({
  refreshToken: z.string().min(10),
});

const entitlementSchema = z.object({
  deviceId: z.string().trim().min(8).max(128),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
});

interface OAuthTokenRevocationCandidate {
  providerId: string;
  refreshToken: string | null;
  accessToken: string | null;
}

function extractOAuthConnectionsFromSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): OAuthTokenRevocationCandidate[] {
  if (!snapshot || !Array.isArray(snapshot['oauthConnections'])) {
    return [];
  }
  const results: OAuthTokenRevocationCandidate[] = [];
  for (const item of snapshot['oauthConnections']) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const providerId = typeof record['providerId'] === 'string' ? record['providerId'].trim() : '';
    const refreshToken =
      typeof record['refreshToken'] === 'string' && record['refreshToken'].trim()
        ? record['refreshToken'].trim()
        : null;
    const accessToken =
      typeof record['accessToken'] === 'string' && record['accessToken'].trim()
        ? record['accessToken'].trim()
        : null;
    if (providerId && (refreshToken || accessToken)) {
      results.push({ providerId, refreshToken, accessToken });
    }
  }
  return results;
}

export function createAuthApiRouter(deps: AuthApiRouterDeps = {}): Router {
  const router = Router();
  const authMiddleware = deps.requireAuth ?? requireAuth;
  const verifyIdToken = deps.verifyFirebaseIdToken ?? verifyFirebaseIdToken;
  const refreshIdToken = deps.refreshFirebaseIdToken ?? refreshFirebaseIdToken;
  const removeFirebaseUser = deps.deleteFirebaseUser ?? deleteFirebaseUser;
  const issueDesktopClaim = deps.createDesktopAuthClaim ?? createDesktopAuthClaim;
  const takeDesktopClaim = deps.consumeDesktopAuthClaim ?? consumeDesktopAuthClaim;
  const loadUser = deps.getUserById ?? getUserById;
  const saveUserProfile = deps.upsertUserProfile ?? upsertUserProfile;
  const linkUserLicense = deps.updateUserLicenseLink ?? updateUserLicenseLink;
  const fetchCloudBackupMeta = deps.getCloudBackupMeta ?? getCloudBackupMeta;
  const fetchCloudBackup = deps.loadCloudBackup ?? loadCloudBackup;
  const purgeUserData = deps.deleteUserAccountData ?? deleteUserAccountData;
  const loadOAuthProvider = deps.getProvider ?? getProvider;
  const revokeOAuthTokens = deps.revokeProviderTokens ?? revokeProviderTokens;
  const revokeLicenses = deps.revokeUserLicenses ?? revokeUserLicenses;
  const cancelStripeSub = deps.cancelStripeSubscriptionIfActive ?? cancelStripeSubscriptionIfActive;
  const fetchStripeDetails = deps.getStripeSubscriptionDetails ?? getStripeSubscriptionDetails;
  const findLicenseByUserId = deps.getLicenseByUserId ?? getLicenseByUserId;
  const findLicenseByEmail = deps.getLicenseByEmail ?? getLicenseByEmail;
  const attachLicenseToUser = deps.linkLicenseToUser ?? linkLicenseToUser;
  const bindLicenseDevice = deps.activateLicenseDevice ?? activateLicenseDevice;
  const beginServerTrial = deps.startServerTrial ?? startServerTrial;
  const signEntitlement = deps.buildSignedEntitlement ?? buildSignedEntitlement;

  async function resolveAndLinkUserLicenseLocal(user: UserDocument): Promise<LicenseDocument | null> {
    let license = await findLicenseByUserId(user.uid);
    if (!license && user.email) {
      license = await findLicenseByEmail(user.email);
      if (license) {
        license = (await attachLicenseToUser(license.licenseKey, user.uid)) ?? license;
      }
    }
    if (
      license &&
      (user.licenseKey !== license.licenseKey ||
        user.stripeCustomerId !== license.stripeCustomerId)
    ) {
      await linkUserLicense(user.uid, {
        licenseKey: license.licenseKey,
        stripeCustomerId: license.stripeCustomerId,
      }).catch(() => {});
    }
    return license;
  }

  async function resolveEntitlementForDeviceLocal(
    user: UserDocument,
    deviceId: string,
    deviceName: string,
  ): Promise<{
    license: LicenseDocument | null;
    entitlementToken: string | null;
    licenseKey: string | null;
    warning: string | null;
  }> {
    const license = await resolveAndLinkUserLicenseLocal(user);
    if (!license) {
      return { license: null, entitlementToken: null, licenseKey: null, warning: null };
    }

    try {
      const activated = await bindLicenseDevice({
        licenseKey: license.licenseKey,
        deviceId,
        deviceName,
      });
      const { token } = signEntitlement(activated, deviceId);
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
  const authEndpointLimiter = createIpRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
  });

  router.post('/desktop-claim', authEndpointLimiter, authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = desktopClaimSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid desktop claim payload.' });
      return;
    }

    try {
      const verified = await verifyIdToken(parsed.data.idToken);
      if (verified.uid !== req.authUser?.uid) {
        res.status(403).json({ error: 'uid_mismatch', message: 'Token does not match authenticated user.' });
        return;
      }

      const { claimCode, expiresAt } = await issueDesktopClaim({
        uid: verified.uid,
        idToken: parsed.data.idToken,
        refreshToken: parsed.data.refreshToken,
        expiresIn: parsed.data.expiresIn,
        ...(parsed.data.codeChallenge ? { codeChallenge: parsed.data.codeChallenge } : {}),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.status(200).json({
        claimCode,
        expiresAt: expiresAt.toISOString(),
      });
    } catch (err) {
      safeLogError('auth/desktop-claim', 'Could not create sign-in handoff', err);
      res.status(500).json({ error: 'server_error', message: 'Could not create sign-in handoff.' });
    }
  });

  // Electron Main exchanges the single-use claim code for tokens, user profile, entitlement, and cloud backup meta
  router.post('/desktop-exchange', authEndpointLimiter, async (req: Request, res: Response) => {
    const parsed = desktopExchangeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid desktop exchange request.' });
      return;
    }

    try {
      const claim = await takeDesktopClaim(parsed.data.claimCode, {
        codeVerifier: parsed.data.codeVerifier,
      });
      if (!claim) {
        res.status(404).json({
          error: 'claim_expired',
          message: 'Sign-in handoff code has expired or was already used. Please try signing in again.',
        });
        return;
      }

      const profile = await verifyIdToken(claim.idToken);
      const user = await saveUserProfile(profile);
      const [entitlementResult, cloudBackupMeta] = await Promise.all([
        resolveEntitlementForDeviceLocal(user, parsed.data.deviceId, parsed.data.deviceName),
        fetchCloudBackupMeta(user.uid),
      ]);

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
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
      safeLogError('auth/desktop-exchange', 'Could not complete desktop sign-in', err);
      res.status(500).json({ error: 'server_error', message: 'Could not complete desktop sign-in.' });
    }
  });

  // Refresh an expired Firebase ID token using the stored refresh token
  router.post('/refresh', authEndpointLimiter, async (req: Request, res: Response) => {
    const parsed = refreshTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Missing refresh token.' });
      return;
    }

    try {
      const refreshed = await refreshIdToken(parsed.data.refreshToken);
      const user = refreshed.uid ? await loadUser(refreshed.uid) : null;

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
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
      safeLogWarn('auth/refresh', 'Could not refresh Firebase session', err);
      res.status(401).json({
        error: 'refresh_failed',
        message: 'Could not refresh your session. Please sign in again.',
      });
    }
  });

  // Fetch current authenticated user, license summary, and cloud backup metadata
  router.get('/me', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const [license, cloudBackupMeta] = await Promise.all([
        resolveAndLinkUserLicenseLocal(user),
        fetchCloudBackupMeta(user.uid),
      ]);

      const stripeDetails = license ? await fetchStripeDetails(license) : null;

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
      safeLogError('auth/me', 'Failed to load account profile', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to load account profile.' });
    }
  });

  // Permanently delete the authenticated user's Helm account, revoke upstream OAuth tokens
  // where supported, purge all Firestore records, and cancel any active Stripe subscription
  router.delete('/account', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const parsedBody = deleteAccountBodySchema.safeParse(req.body);
    const bodyTokens: OAuthTokenRevocationCandidate[] = parsedBody.success
      ? (parsedBody.data?.oauthTokensToRevoke ?? []).map((item) => ({
          providerId: item.providerId,
          refreshToken: item.refreshToken ?? null,
          accessToken: item.accessToken ?? null,
        }))
      : [];

    try {
      // 1. Best-effort extract OAuth connections from encrypted cloud backup before purging
      let backupTokens: OAuthTokenRevocationCandidate[] = [];
      try {
        const backup = await fetchCloudBackup(user.uid);
        backupTokens = extractOAuthConnectionsFromSnapshot(backup?.snapshot);
      } catch (err) {
        safeLogWarn('auth/account', 'Could not inspect cloud backup for OAuth token revocation', err);
      }

      // Deduplicate revocation candidates across cloud backup & client-supplied tokens
      const seenKeys = new Set<string>();
      const revocationTargets: OAuthTokenRevocationCandidate[] = [];
      for (const candidate of [...backupTokens, ...bodyTokens]) {
        const dedupeKey = `${candidate.providerId}:${candidate.refreshToken ?? ''}:${candidate.accessToken ?? ''}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          revocationTargets.push(candidate);
        }
      }

      // 2. Best-effort upstream OAuth token revocation where supported (never blocks account deletion)
      const oauthRevocation = {
        attempted: revocationTargets.length,
        revoked: 0,
        unsupported: 0,
        failed: 0,
      };
      if (revocationTargets.length > 0) {
        await Promise.all(
          revocationTargets.map(async (target) => {
            try {
              const provider = await loadOAuthProvider(target.providerId).catch(() => null);
              const result = await revokeOAuthTokens({
                providerId: target.providerId,
                provider,
                refreshToken: target.refreshToken,
                accessToken: target.accessToken,
              });
              if (!result.supported) {
                oauthRevocation.unsupported += 1;
              } else if (result.revoked) {
                oauthRevocation.revoked += 1;
              } else {
                oauthRevocation.failed += 1;
              }
            } catch (err) {
              oauthRevocation.failed += 1;
              safeLogWarn(
                'auth/account',
                `Upstream token revocation failed for provider "${target.providerId}"`,
                err,
              );
            }
          }),
        );
      }

      // 3. Revoke licenses & cancel active Stripe subscriptions
      const revokedLicenses = await revokeLicenses(user.uid, user.email);
      for (const license of revokedLicenses) {
        if (license.stripeSubscriptionId) {
          await cancelStripeSub(license.stripeSubscriptionId);
        }
      }

      // 4. Purge all Firestore records (users/{uid}, cloud_backups/{uid} + chunks, desktop_auth_claims)
      const purgeSummary = await purgeUserData(user.uid);

      // 5. Revoke Firebase refresh tokens & delete Firebase Auth account
      await removeFirebaseUser(user.uid);

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.status(200).json({
        deleted: true,
        oauthRevocation,
        purgedDesktopAuthClaims: purgeSummary.deletedDesktopAuthClaims,
      });
    } catch (err) {
      safeLogError('auth/account', 'Error deleting account', err);
      res.status(500).json({
        error: 'delete_account_failed',
        message: 'Could not delete your account right now. Please try again or contact support.',
      });
    }
  });

  // Resolve and mint a signed Ed25519 entitlement token for the authenticated user & device
  router.post('/entitlement', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = entitlementSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Missing device identifier.' });
      return;
    }

    const user = req.authUser!;
    try {
      const result = await resolveEntitlementForDeviceLocal(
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
      safeLogError('auth/entitlement', 'Could not sync account entitlement', err);
      res.status(500).json({ error: 'server_error', message: 'Could not sync account entitlement.' });
    }
  });

  // Start a 30-day Pro trial tied to the authenticated account + device
  router.post('/start-trial', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = entitlementSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Missing device identifier.' });
      return;
    }

    const user = req.authUser!;
    try {
      const doc = await beginServerTrial({
        email: user.email,
        userId: user.uid,
        deviceId: parsed.data.deviceId,
        deviceName: parsed.data.deviceName,
      });
      await linkUserLicense(user.uid, { licenseKey: doc.licenseKey }).catch(() => {});
      const { token, payload } = signEntitlement(doc, parsed.data.deviceId);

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
      safeLogError('auth/start-trial', 'Could not start 30-day Pro trial', err);
      res.status(500).json({ error: 'server_error', message: 'Could not start 30-day Pro trial.' });
    }
  });

  return router;
}
