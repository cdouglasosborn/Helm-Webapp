import { Router, type Response } from 'express';
import { z } from 'zod';
import { getLicenseByEmail, getLicenseByUserId } from '../db/licenses.js';
import {
  CloudBackupConflictError,
  deleteCloudBackup,
  getCloudBackupMeta,
  loadCloudBackup,
  saveCloudBackup,
  setUserCloudSyncPreference,
  stripSnapshotSecrets,
} from '../db/users.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/requireAuth.js';
import { safeLogError } from '../services/safeLogger.js';
import type { AuthUserProfile, LicenseDocument } from '../types.js';

const preferenceSchema = z.object({
  enabled: z.boolean(),
  deleteExisting: z.boolean().optional().default(false),
});

const uploadBackupSchema = z.object({
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
  expectedUpdatedAt: z.string().nullable().optional(),
  preserveOAuthConnections: z.boolean().optional().default(false),
  preserveSecrets: z.boolean().optional().default(false),
  snapshot: z.record(z.string(), z.unknown()),
  counts: z
    .object({
      settingsCount: z.number().int().min(0).default(0),
      integrationsCount: z.number().int().min(0).default(0),
      icsFeedsCount: z.number().int().min(0).default(0),
      aiAgentsCount: z.number().int().min(0).default(0),
      tasksCount: z.number().int().min(0).optional().default(0),
      calendarBlocksCount: z.number().int().min(0).optional().default(0),
      goalsCount: z.number().int().min(0).optional().default(0),
      focusSessionsCount: z.number().int().min(0).optional().default(0),
      detourStatsCount: z.number().int().min(0).optional().default(0),
      snapshotVersion: z.number().int().min(1).optional().default(1),
    })
    .optional()
    .default({
      settingsCount: 0,
      integrationsCount: 0,
      icsFeedsCount: 0,
      aiAgentsCount: 0,
      tasksCount: 0,
      calendarBlocksCount: 0,
      goalsCount: 0,
      focusSessionsCount: 0,
      detourStatsCount: 0,
      snapshotVersion: 1,
    }),
});

export function isLicenseEntitledForCloudSync(
  license: LicenseDocument | null,
  nowMs: number = Date.now(),
): boolean {
  if (!license || license.plan === 'free') return false;
  if (license.status !== 'active' && license.status !== 'trialing' && license.status !== 'past_due') {
    return false;
  }
  if (license.plan === 'pro_trial' && license.trialEndsAt) {
    const trialEndMs = new Date(license.trialEndsAt).getTime();
    if (Number.isFinite(trialEndMs) && trialEndMs < nowMs) {
      return false;
    }
  }
  if (license.promoExpiresAt) {
    const promoEndMs = new Date(license.promoExpiresAt).getTime();
    if (Number.isFinite(promoEndMs) && promoEndMs < nowMs) {
      return false;
    }
  }
  return true;
}

export interface CloudSyncApiDependencies {
  isUserEntitledToCloudSync?: (user: AuthUserProfile) => Promise<boolean>;
  getCloudBackupMeta?: typeof getCloudBackupMeta;
  setUserCloudSyncPreference?: typeof setUserCloudSyncPreference;
  saveCloudBackup?: typeof saveCloudBackup;
  loadCloudBackup?: typeof loadCloudBackup;
  deleteCloudBackup?: typeof deleteCloudBackup;
  requireAuthMiddleware?: typeof requireAuth;
}

async function defaultIsUserEntitledToCloudSync(user: AuthUserProfile): Promise<boolean> {
  const license =
    (await getLicenseByUserId(user.uid)) ??
    (user.email ? await getLicenseByEmail(user.email) : null);
  return isLicenseEntitledForCloudSync(license);
}

export function createCloudSyncApiRouter(deps: CloudSyncApiDependencies = {}): Router {
  const router = Router();
  const checkEntitled = deps.isUserEntitledToCloudSync ?? defaultIsUserEntitledToCloudSync;
  const fetchMeta = deps.getCloudBackupMeta ?? getCloudBackupMeta;
  const setPreference = deps.setUserCloudSyncPreference ?? setUserCloudSyncPreference;
  const persistBackup = deps.saveCloudBackup ?? saveCloudBackup;
  const fetchBackup = deps.loadCloudBackup ?? loadCloudBackup;
  const removeBackup = deps.deleteCloudBackup ?? deleteCloudBackup;
  const authMiddleware = deps.requireAuthMiddleware ?? requireAuth;

  const sendProRequired = (res: Response): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({
      error: 'pro_required',
      feature: 'cloud_sync',
      message: 'Encrypted Cloud Sync V3 requires Helm Pro.',
    });
  };

  router.get('/backup/meta', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const [meta, entitled] = await Promise.all([fetchMeta(user.uid), checkEntitled(user)]);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        cloudSyncEnabled: user.cloudSyncEnabled,
        requiresPro: !entitled,
        meta,
      });
    } catch (err) {
      safeLogError('cloud/backup/meta', 'Failed to load cloud backup status', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to load cloud backup status.' });
    }
  });

  router.put('/backup/preference', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = preferenceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid cloud backup preference.' });
      return;
    }

    const user = req.authUser!;
    try {
      if (parsed.data.enabled) {
        const entitled = await checkEntitled(user);
        if (!entitled) {
          sendProRequired(res);
          return;
        }
      }

      await setPreference(user.uid, parsed.data.enabled);
      if (!parsed.data.enabled && parsed.data.deleteExisting) {
        await removeBackup(user.uid);
      }
      const meta = await fetchMeta(user.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        cloudSyncEnabled: parsed.data.enabled,
        meta,
      });
    } catch (err) {
      safeLogError('cloud/backup/preference', 'Failed to update cloud backup preference', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to update cloud backup preference.' });
    }
  });

  router.put('/backup', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = uploadBackupSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid backup payload.',
      });
      return;
    }

    const user = req.authUser!;
    try {
      const entitled = await checkEntitled(user);
      if (!entitled) {
        sendProRequired(res);
        return;
      }

      const meta = await persistBackup({
        uid: user.uid,
        deviceName: parsed.data.deviceName,
        expectedUpdatedAt: parsed.data.expectedUpdatedAt,
        preserveOAuthConnections: parsed.data.preserveOAuthConnections,
        preserveSecrets: parsed.data.preserveSecrets,
        snapshot: parsed.data.snapshot,
        counts: parsed.data.counts,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        cloudSyncEnabled: true,
        meta,
      });
    } catch (err) {
      if (err instanceof CloudBackupConflictError) {
        const shouldStrip =
          parsed.data.preserveSecrets || parsed.data.preserveOAuthConnections;
        res.setHeader('Cache-Control', 'no-store');
        res.status(409).json({
          error: 'conflict',
          message: err.message,
          meta: err.meta,
          snapshot: shouldStrip ? stripSnapshotSecrets(err.snapshot) : err.snapshot,
        });
        return;
      }
      safeLogError('cloud/backup PUT', 'Failed to encrypt and store cloud backup', err);
      res.status(500).json({
        error: 'backup_failed',
        message: 'Could not encrypt and store cloud backup.',
      });
    }
  });

  router.get('/backup', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const entitled = await checkEntitled(user);
      if (!entitled) {
        sendProRequired(res);
        return;
      }

      const result = await fetchBackup(user.uid);
      if (!result) {
        res.status(404).json({
          error: 'backup_not_found',
          message: 'No cloud backup found for this account yet.',
        });
        return;
      }

      const stripSecrets =
        req.query['stripSecrets'] === '1' || req.query['stripSecrets'] === 'true';

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(
        stripSecrets
          ? {
              meta: result.meta,
              snapshot: stripSnapshotSecrets(result.snapshot),
            }
          : result,
      );
    } catch (err) {
      safeLogError('cloud/backup GET', 'Failed to decrypt and restore cloud backup', err);
      res.status(500).json({
        error: 'restore_failed',
        message: 'Could not decrypt and restore cloud backup.',
      });
    }
  });

  router.delete('/backup', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      await removeBackup(user.uid);
      const meta = await fetchMeta(user.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        cloudSyncEnabled: user.cloudSyncEnabled,
        meta,
      });
    } catch (err) {
      safeLogError('cloud/backup DELETE', 'Failed to delete cloud backup', err);
      res.status(500).json({
        error: 'delete_failed',
        message: 'Could not delete cloud backup.',
      });
    }
  });

  return router;
}
