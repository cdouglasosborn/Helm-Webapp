import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  CloudBackupConflictError,
  deleteCloudBackup,
  getCloudBackupMeta,
  loadCloudBackup,
  saveCloudBackup,
  setUserCloudSyncPreference,
} from '../db/users.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/requireAuth.js';
import { safeLogError } from '../services/safeLogger.js';

const preferenceSchema = z.object({
  enabled: z.boolean(),
  deleteExisting: z.boolean().optional().default(false),
});

const uploadBackupSchema = z.object({
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
  expectedUpdatedAt: z.string().nullable().optional(),
  preserveOAuthConnections: z.boolean().optional().default(false),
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

export function createCloudSyncApiRouter(): Router {
  const router = Router();

  router.get('/backup/meta', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const meta = await getCloudBackupMeta(user.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        cloudSyncEnabled: user.cloudSyncEnabled,
        meta,
      });
    } catch (err) {
      safeLogError('cloud/backup/meta', 'Failed to load cloud backup status', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to load cloud backup status.' });
    }
  });

  router.put('/backup/preference', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = preferenceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid cloud backup preference.' });
      return;
    }

    const user = req.authUser!;
    try {
      await setUserCloudSyncPreference(user.uid, parsed.data.enabled);
      if (!parsed.data.enabled && parsed.data.deleteExisting) {
        await deleteCloudBackup(user.uid);
      }
      const meta = await getCloudBackupMeta(user.uid);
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

  router.put('/backup', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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
      const meta = await saveCloudBackup({
        uid: user.uid,
        deviceName: parsed.data.deviceName,
        expectedUpdatedAt: parsed.data.expectedUpdatedAt,
        preserveOAuthConnections: parsed.data.preserveOAuthConnections,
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
        res.setHeader('Cache-Control', 'no-store');
        res.status(409).json({
          error: 'conflict',
          message: err.message,
          meta: err.meta,
          snapshot: err.snapshot,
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

  router.get('/backup', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      const result = await loadCloudBackup(user.uid);
      if (!result) {
        res.status(404).json({
          error: 'backup_not_found',
          message: 'No cloud backup found for this account yet.',
        });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
    } catch (err) {
      safeLogError('cloud/backup GET', 'Failed to decrypt and restore cloud backup', err);
      res.status(500).json({
        error: 'restore_failed',
        message: 'Could not decrypt and restore cloud backup.',
      });
    }
  });

  router.delete('/backup', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      await deleteCloudBackup(user.uid);
      const meta = await getCloudBackupMeta(user.uid);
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
