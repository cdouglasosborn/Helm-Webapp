import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  clearUserByokAgentKey,
  configureUserByokAgent,
  getUserByokAiState,
  resolveUserByokCredentials,
  setUserActiveByokAgent,
} from '../db/byokKeys.js';
import { getLicenseByEmail, getLicenseByUserId } from '../db/licenses.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/requireAuth.js';
import { callByokAiProvider } from '../services/byokAiProxy.js';
import { safeLogError } from '../services/safeLogger.js';
import type { AuthUserProfile } from '../types.js';
import { isLicenseEntitledForCloudSync } from './cloudSync.js';

const agentIdSchema = z.enum(['gemini', 'chatgpt', 'claude']);

const configureKeySchema = z.object({
  id: agentIdSchema,
  apiKey: z.string().trim().min(4).max(512).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  enabled: z.boolean().optional(),
  setActive: z.boolean().optional(),
});

const setActiveSchema = z.object({
  agentId: agentIdSchema.nullable(),
});

const completeSchema = z.object({
  prompt: z.string().trim().min(1).max(40_000),
  agentId: agentIdSchema.optional(),
  maxTokens: z.number().int().min(64).max(4000).optional().default(1000),
});

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;

export interface ByokAiApiDependencies {
  requireAuthMiddleware?: typeof requireAuth;
  isUserEntitled?: (user: AuthUserProfile) => Promise<boolean>;
  getUserByokAiState?: typeof getUserByokAiState;
  configureUserByokAgent?: typeof configureUserByokAgent;
  setUserActiveByokAgent?: typeof setUserActiveByokAgent;
  clearUserByokAgentKey?: typeof clearUserByokAgentKey;
  resolveUserByokCredentials?: typeof resolveUserByokCredentials;
  callProvider?: typeof callByokAiProvider;
  nowMs?: () => number;
}

async function defaultIsUserEntitled(user: AuthUserProfile): Promise<boolean> {
  const license =
    (await getLicenseByUserId(user.uid)) ??
    (user.email ? await getLicenseByEmail(user.email) : null);
  return isLicenseEntitledForCloudSync(license);
}

export function createByokAiApiRouter(deps: ByokAiApiDependencies = {}): Router {
  const router = Router();
  const authMiddleware = deps.requireAuthMiddleware ?? requireAuth;
  const checkEntitled = deps.isUserEntitled ?? defaultIsUserEntitled;
  const getState = deps.getUserByokAiState ?? getUserByokAiState;
  const configureAgent = deps.configureUserByokAgent ?? configureUserByokAgent;
  const setActiveAgent = deps.setUserActiveByokAgent ?? setUserActiveByokAgent;
  const clearAgentKey = deps.clearUserByokAgentKey ?? clearUserByokAgentKey;
  const resolveCredentials = deps.resolveUserByokCredentials ?? resolveUserByokCredentials;
  const callProvider = deps.callProvider ?? callByokAiProvider;
  const nowMs = deps.nowMs ?? (() => Date.now());

  const rateLimitBuckets = new Map<string, number[]>();

  const checkRateLimit = (uid: string): boolean => {
    const now = nowMs();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const recent = (rateLimitBuckets.get(uid) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
      rateLimitBuckets.set(uid, recent);
      return false;
    }
    recent.push(now);
    rateLimitBuckets.set(uid, recent);
    return true;
  };

  const sendProRequired = (res: Response): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({
      error: 'pro_required',
      feature: 'ai_agents',
      message: 'BYOK AI on Helm Web requires Helm Pro.',
    });
  };

  router.get('/status', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    try {
      if (!(await checkEntitled(user))) {
        sendProRequired(res);
        return;
      }
      const state = await getState(user.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(state);
    } catch (err) {
      safeLogError('ai/byok/status', 'Failed to load BYOK AI status', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to load AI configuration.' });
    }
  });

  router.put('/key', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = configureKeySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid AI agent payload.',
      });
      return;
    }

    const user = req.authUser!;
    try {
      if (!(await checkEntitled(user))) {
        sendProRequired(res);
        return;
      }
      const state = await configureAgent(user.uid, parsed.data);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(state);
    } catch (err) {
      safeLogError('ai/byok/key PUT', 'Failed to save BYOK AI configuration', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to save AI configuration.' });
    }
  });

  router.put('/active', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = setActiveSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid active AI agent ID.' });
      return;
    }

    const user = req.authUser!;
    try {
      if (!(await checkEntitled(user))) {
        sendProRequired(res);
        return;
      }
      const state = await setActiveAgent(user.uid, parsed.data.agentId);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(state);
    } catch (err) {
      safeLogError('ai/byok/active PUT', 'Failed to switch active BYOK AI agent', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to switch active AI agent.' });
    }
  });

  router.delete('/key/:agentId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsedId = agentIdSchema.safeParse(req.params['agentId']);
    if (!parsedId.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid AI agent ID.' });
      return;
    }

    const user = req.authUser!;
    try {
      if (!(await checkEntitled(user))) {
        sendProRequired(res);
        return;
      }
      const state = await clearAgentKey(user.uid, parsedId.data);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(state);
    } catch (err) {
      safeLogError('ai/byok/key DELETE', 'Failed to remove BYOK AI key', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to remove AI API key.' });
    }
  });

  router.post('/complete', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = completeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid AI completion request.',
      });
      return;
    }

    const user = req.authUser!;
    try {
      if (!(await checkEntitled(user))) {
        sendProRequired(res);
        return;
      }

      if (!checkRateLimit(user.uid)) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(429).json({
          error: 'rate_limited',
          message: 'Too many AI requests. Please wait a moment before trying again.',
        });
        return;
      }

      const creds = await resolveCredentials(user.uid, parsed.data.agentId);
      if (!creds) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(400).json({
          error: 'ai_not_configured',
          message: 'No active BYOK AI API key configured in your Helm Web settings.',
        });
        return;
      }

      const text = await callProvider(
        creds.agentId,
        creds.apiKey,
        creds.model,
        parsed.data.prompt,
        parsed.data.maxTokens,
      );

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        text,
        agentId: creds.agentId,
        model: creds.model,
      });
    } catch (err) {
      safeLogError('ai/byok/complete', 'BYOK AI proxy completion failed', err);
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        error: 'ai_upstream_error',
        message: err instanceof Error ? err.message : 'AI provider request failed.',
      });
    }
  });

  return router;
}
