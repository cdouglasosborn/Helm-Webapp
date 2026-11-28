import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  deleteCloudBackup,
  getCloudBackupMeta,
  loadCloudBackup,
  saveCloudBackup,
  setUserCloudSyncPreference,
} from '../db/users.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/requireAuth.js';

const preferenceSchema = z.object({
  enabled: z.boolean(),
  deleteExisting: z.boolean().optional().default(false),
});

const uploadBackupSchema = z.object({
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
  snapshot: z.record(z.string(), z.unknown()),
  counts: z
    .object({
      settingsCount: z.number().int().min(0).default(0),
      integrationsCount: z.number().int().min(0).default(0),
      icsFeedsCount: z.number().int().min(0).default(0),
      aiAgentsCount: z.number().int().min(0).default(0),
    })
    .optional()
    .default({
      settingsCount: 0,
      integrationsCount: 0,
      icsFeedsCount: 0,
      aiAgentsCount: 0,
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
      console.error('[cloud/backup/meta] Error:', err);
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
      console.error('[cloud/backup/preference] Error:', err);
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
        snapshot: parsed.data.snapshot,
        counts: parsed.data.counts,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        cloudSyncEnabled: true,
        meta,
      });
    } catch (err) {
      console.error('[cloud/backup PUT] Error:', err);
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
      console.error('[cloud/backup GET] Error:', err);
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
      console.error('[cloud/backup DELETE] Error:', err);
      res.status(500).json({
        error: 'delete_failed',
        message: 'Could not delete cloud backup.',
      });
    }
  });

  return router;
}
