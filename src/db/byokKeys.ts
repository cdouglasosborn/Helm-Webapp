import { getFirestore } from './firestore.js';
import { decryptBrokerString, encryptBrokerString } from '../services/brokerTokenCrypto.js';
import {
  BYOK_AGENT_CATALOG,
  maskByokKeySuffix,
  type ByokAgentId,
} from '../services/byokAiProxy.js';

export const USER_BYOK_AI_COLLECTION = 'user_byok_ai';

export interface StoredByokAgentRecord {
  encryptedKey?: string;
  keySuffix?: string | null;
  model?: string;
  enabled?: boolean;
  updatedAt: string;
}

export interface UserByokAiDocument {
  uid: string;
  activeAgentId: ByokAgentId | null;
  agents: Partial<Record<ByokAgentId, StoredByokAgentRecord>>;
  updatedAt: string;
}

export interface PublicByokAgentStatus {
  id: ByokAgentId;
  name: string;
  providerLabel: string;
  defaultModel: string;
  model: string;
  enabled: boolean;
  isActive: boolean;
  hasApiKey: boolean;
  keySuffix: string | null;
  envKeyDetected: boolean;
  lastError: string | null;
}

export interface PublicByokAiState {
  activeAgentId: ByokAgentId | null;
  agents: PublicByokAgentStatus[];
}

export function buildPublicByokState(doc: UserByokAiDocument | null): PublicByokAiState {
  const activeAgentId = doc?.activeAgentId ?? null;
  const agents: PublicByokAgentStatus[] = BYOK_AGENT_CATALOG.map((meta) => {
    const rec = doc?.agents?.[meta.id];
    const hasApiKey = Boolean(rec?.encryptedKey);
    const isActive = Boolean(activeAgentId === meta.id && hasApiKey);
    return {
      id: meta.id,
      name: meta.name,
      providerLabel: meta.providerLabel,
      defaultModel: meta.defaultModel,
      model: rec?.model?.trim() || meta.defaultModel,
      enabled: Boolean(rec?.enabled && hasApiKey),
      isActive,
      hasApiKey,
      keySuffix: hasApiKey ? (rec?.keySuffix ?? null) : null,
      envKeyDetected: false,
      lastError: null,
    };
  });

  const resolvedActive = agents.find((a) => a.isActive)?.id ?? null;
  return {
    activeAgentId: resolvedActive,
    agents,
  };
}

export async function getUserByokAiState(uid: string): Promise<PublicByokAiState> {
  const db = getFirestore();
  const snap = await db.collection(USER_BYOK_AI_COLLECTION).doc(uid).get();
  const doc = snap.exists ? (snap.data() as UserByokAiDocument) : null;
  return buildPublicByokState(doc);
}

export async function configureUserByokAgent(
  uid: string,
  input: {
    id: ByokAgentId;
    apiKey?: string;
    model?: string;
    enabled?: boolean;
    setActive?: boolean;
  },
): Promise<PublicByokAiState> {
  const db = getFirestore();
  const ref = db.collection(USER_BYOK_AI_COLLECTION).doc(uid);
  const nowIso = new Date().toISOString();

  const updatedDoc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing: UserByokAiDocument = snap.exists
      ? (snap.data() as UserByokAiDocument)
      : { uid, activeAgentId: null, agents: {}, updatedAt: nowIso };

    const prevAgent = existing.agents?.[input.id] ?? { updatedAt: nowIso };
    const trimmedKey = input.apiKey?.trim();
    const encryptedKey = trimmedKey
      ? encryptBrokerString('user_byok_ai_key', `${uid}:${input.id}`, trimmedKey)
      : prevAgent.encryptedKey;
    const keySuffix = trimmedKey ? maskByokKeySuffix(trimmedKey) : (prevAgent.keySuffix ?? null);
    const nextModel = input.model?.trim() || prevAgent.model;
    const nextEnabled =
      input.enabled !== undefined
        ? input.enabled
        : input.setActive
          ? true
          : Boolean(prevAgent.enabled || encryptedKey);

    let nextActive = existing.activeAgentId ?? null;
    if (input.setActive && encryptedKey) {
      nextActive = input.id;
    } else if (input.enabled === false && nextActive === input.id) {
      nextActive = null;
    }

    const nextDoc: UserByokAiDocument = {
      uid,
      activeAgentId: nextActive,
      agents: {
        ...existing.agents,
        [input.id]: {
          ...(encryptedKey ? { encryptedKey } : {}),
          keySuffix: encryptedKey ? keySuffix : null,
          ...(nextModel ? { model: nextModel } : {}),
          enabled: nextEnabled && Boolean(encryptedKey),
          updatedAt: nowIso,
        },
      },
      updatedAt: nowIso,
    };

    tx.set(ref, nextDoc);
    return nextDoc;
  });

  return buildPublicByokState(updatedDoc);
}

export async function setUserActiveByokAgent(
  uid: string,
  agentId: ByokAgentId | null,
): Promise<PublicByokAiState> {
  const db = getFirestore();
  const ref = db.collection(USER_BYOK_AI_COLLECTION).doc(uid);
  const nowIso = new Date().toISOString();

  const updatedDoc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing: UserByokAiDocument = snap.exists
      ? (snap.data() as UserByokAiDocument)
      : { uid, activeAgentId: null, agents: {}, updatedAt: nowIso };

    const nextAgents = { ...existing.agents };
    let nextActive: ByokAgentId | null = null;
    if (agentId && nextAgents[agentId]?.encryptedKey) {
      nextActive = agentId;
      nextAgents[agentId] = {
        ...nextAgents[agentId]!,
        enabled: true,
        updatedAt: nowIso,
      };
    }

    const nextDoc: UserByokAiDocument = {
      uid,
      activeAgentId: nextActive,
      agents: nextAgents,
      updatedAt: nowIso,
    };
    tx.set(ref, nextDoc);
    return nextDoc;
  });

  return buildPublicByokState(updatedDoc);
}

export async function clearUserByokAgentKey(
  uid: string,
  agentId: ByokAgentId,
): Promise<PublicByokAiState> {
  const db = getFirestore();
  const ref = db.collection(USER_BYOK_AI_COLLECTION).doc(uid);
  const nowIso = new Date().toISOString();

  const updatedDoc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return { uid, activeAgentId: null, agents: {}, updatedAt: nowIso } satisfies UserByokAiDocument;
    }
    const existing = snap.data() as UserByokAiDocument;
    const prev = existing.agents?.[agentId];
    const nextAgents = { ...existing.agents };
    nextAgents[agentId] = {
      ...(prev?.model ? { model: prev.model } : {}),
      keySuffix: null,
      enabled: false,
      updatedAt: nowIso,
    };

    const nextDoc: UserByokAiDocument = {
      uid,
      activeAgentId: existing.activeAgentId === agentId ? null : existing.activeAgentId,
      agents: nextAgents,
      updatedAt: nowIso,
    };
    tx.set(ref, nextDoc);
    return nextDoc;
  });

  return buildPublicByokState(updatedDoc);
}

export async function resolveUserByokCredentials(
  uid: string,
  requestedAgentId?: ByokAgentId,
): Promise<{ agentId: ByokAgentId; apiKey: string; model: string } | null> {
  const db = getFirestore();
  const snap = await db.collection(USER_BYOK_AI_COLLECTION).doc(uid).get();
  if (!snap.exists) return null;

  const doc = snap.data() as UserByokAiDocument;
  const targetId = requestedAgentId ?? doc.activeAgentId;
  if (!targetId) return null;

  const rec = doc.agents?.[targetId];
  if (!rec?.encryptedKey) return null;

  const apiKey = decryptBrokerString('user_byok_ai_key', `${uid}:${targetId}`, rec.encryptedKey);
  if (!apiKey.trim()) return null;

  const catalog = BYOK_AGENT_CATALOG.find((item) => item.id === targetId) ?? BYOK_AGENT_CATALOG[0]!;
  return {
    agentId: targetId,
    apiKey,
    model: rec.model?.trim() || catalog.defaultModel,
  };
}

export async function deleteUserByokConfig(uid: string): Promise<void> {
  const db = getFirestore();
  await db.collection(USER_BYOK_AI_COLLECTION).doc(uid).delete();
}
