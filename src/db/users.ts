import { randomUUID } from 'node:crypto';
import { Timestamp } from '@google-cloud/firestore';
import { config } from '../config.js';
import { getFirestore } from './firestore.js';
import { decryptBrokerJson, encryptBrokerJson } from '../services/brokerTokenCrypto.js';
import { decryptCloudSnapshot, encryptCloudSnapshot } from '../services/cloudSnapshotCrypto.js';
import { safeLogError } from '../services/safeLogger.js';
import { verifyS256Challenge } from '../services/stateJwt.js';
import type {
  AuthUserProfile,
  CloudBackupDocument,
  CloudBackupMeta,
  DesktopAuthClaimDocument,
  UserDocument,
} from '../types.js';

export const USERS_COLLECTION = 'users';
export const DESKTOP_AUTH_CLAIMS_COLLECTION = 'desktop_auth_claims';
export const CLOUD_BACKUPS_COLLECTION = 'cloud_backups';
const USER_BYOK_AI_COLLECTION = 'user_byok_ai';

export async function getUserById(uid: string): Promise<UserDocument | null> {
  const db = getFirestore();
  const snap = await db.collection(USERS_COLLECTION).doc(uid).get();
  if (!snap.exists) return null;
  return snap.data() as UserDocument;
}

export async function upsertUserProfile(profile: AuthUserProfile): Promise<UserDocument> {
  const db = getFirestore();
  const ref = db.collection(USERS_COLLECTION).doc(profile.uid);
  const nowIso = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const existing = snap.data() as UserDocument;
      const updated: UserDocument = {
        ...existing,
        email: profile.email.trim().toLowerCase(),
        displayName: profile.displayName ?? existing.displayName,
        photoURL: profile.photoURL ?? existing.photoURL,
        provider: profile.provider || existing.provider,
        updatedAt: nowIso,
      };
      tx.set(ref, updated);
      return updated;
    }

    const created: UserDocument = {
      uid: profile.uid,
      email: profile.email.trim().toLowerCase(),
      displayName: profile.displayName,
      photoURL: profile.photoURL,
      provider: profile.provider,
      cloudSyncEnabled: false,
      cloudBackupUpdatedAt: null,
      licenseKey: null,
      stripeCustomerId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    tx.set(ref, created);
    return created;
  });
}

export async function updateUserLicenseLink(
  uid: string,
  patch: { licenseKey?: string | null; stripeCustomerId?: string | null },
): Promise<void> {
  const db = getFirestore();
  await db
    .collection(USERS_COLLECTION)
    .doc(uid)
    .set(
      {
        ...(patch.licenseKey !== undefined ? { licenseKey: patch.licenseKey } : {}),
        ...(patch.stripeCustomerId !== undefined ? { stripeCustomerId: patch.stripeCustomerId } : {}),
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
}

export async function setUserCloudSyncPreference(
  uid: string,
  enabled: boolean,
): Promise<UserDocument | null> {
  const db = getFirestore();
  const ref = db.collection(USERS_COLLECTION).doc(uid);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const updated: UserDocument = {
    ...(snap.data() as UserDocument),
    cloudSyncEnabled: enabled,
    updatedAt: new Date().toISOString(),
  };
  await ref.set(updated);
  return updated;
}

export async function createDesktopAuthClaim(input: {
  uid: string;
  idToken: string;
  refreshToken: string;
  expiresIn: number;
  codeChallenge?: string;
}): Promise<{ claimCode: string; expiresAt: Date }> {
  const db = getFirestore();
  const claimCode = randomUUID();
  const expiresAtDate = new Date(Date.now() + config.claimTtlSeconds * 1000);
  const encryptedTokens = encryptBrokerJson(
    'desktop_auth_claim',
    `${claimCode}:${input.uid}`,
    {
      idToken: input.idToken,
      refreshToken: input.refreshToken,
    },
  );
  const doc: DesktopAuthClaimDocument = {
    uid: input.uid,
    encryptedTokens,
    ...(input.codeChallenge ? { codeChallenge: input.codeChallenge } : {}),
    expiresIn: input.expiresIn,
    expiresAt: Timestamp.fromDate(expiresAtDate),
  };
  await db.collection(DESKTOP_AUTH_CLAIMS_COLLECTION).doc(claimCode).set(doc);
  return { claimCode, expiresAt: expiresAtDate };
}

export async function consumeDesktopAuthClaim(
  claimCode: string,
  options?: { codeVerifier?: string },
): Promise<{
  uid: string;
  idToken: string;
  refreshToken: string;
  expiresIn: number;
} | null> {
  const db = getFirestore();
  const ref = db.collection(DESKTOP_AUTH_CLAIMS_COLLECTION).doc(claimCode);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;

    const data = snap.data() as Partial<DesktopAuthClaimDocument> | undefined;
    tx.delete(ref);

    if (!data?.expiresAt || !data.uid) {
      return null;
    }

    if (data.codeChallenge && !verifyS256Challenge(options?.codeVerifier, data.codeChallenge)) {
      return null;
    }

    const expiresAtMs =
      typeof data.expiresAt.toMillis === 'function' ? data.expiresAt.toMillis() : 0;
    if (expiresAtMs < Date.now()) {
      return null;
    }

    let idToken: string | undefined;
    let refreshToken: string | undefined;
    if (data.encryptedTokens) {
      try {
        const decrypted = decryptBrokerJson<{ idToken?: string; refreshToken?: string }>(
          'desktop_auth_claim',
          `${claimCode}:${data.uid}`,
          data.encryptedTokens,
        );
        idToken = decrypted.idToken;
        refreshToken = decrypted.refreshToken;
      } catch (err) {
        safeLogError('users', 'Failed to decrypt desktop auth claim payload', err);
        return null;
      }
    } else {
      idToken = data.idToken;
      refreshToken = data.refreshToken;
    }

    if (!idToken || !refreshToken) {
      return null;
    }

    return {
      uid: data.uid,
      idToken,
      refreshToken,
      expiresIn: typeof data.expiresIn === 'number' ? data.expiresIn : 3600,
    };
  });
}

export async function purgeUserDesktopAuthClaims(uid: string): Promise<number> {
  const db = getFirestore();
  const snap = await db
    .collection(DESKTOP_AUTH_CLAIMS_COLLECTION)
    .where('uid', '==', uid)
    .get();
  if (snap.empty) return 0;

  const batch = db.batch();
  for (const doc of snap.docs) {
    batch.delete(doc.ref);
  }
  await batch.commit();
  return snap.size;
}

// ==================== Encrypted Cloud Backups ====================

export const CLOUD_BACKUP_CHUNKS_SUBCOLLECTION = 'chunks';
const MAX_INLINE_ENCRYPTED_CHARS = 700_000;
const CHUNK_SIZE_CHARS = 700_000;

export class CloudBackupConflictError extends Error {
  public readonly meta: CloudBackupMeta;
  public readonly snapshot: Record<string, unknown>;

  constructor(meta: CloudBackupMeta, snapshot: Record<string, unknown>) {
    super('Cloud backup was updated by another device. Merge and retry.');
    this.name = 'CloudBackupConflictError';
    this.meta = meta;
    this.snapshot = snapshot;
  }
}

async function readAndDecryptBackupDoc(
  uid: string,
  doc: CloudBackupDocument,
): Promise<Record<string, unknown>> {
  const db = getFirestore();
  const backupRef = db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid);
  let encryptedBlob = doc.encryptedSnapshot;

  if (doc.chunkCount && doc.chunkCount > 0) {
    const chunkSnaps = await backupRef.collection(CLOUD_BACKUP_CHUNKS_SUBCOLLECTION).get();
    const parts = new Array<string>(doc.chunkCount);
    for (const chunkDoc of chunkSnaps.docs) {
      const data = chunkDoc.data() as { batchId?: string; index?: number; data?: string };
      if (doc.chunkBatchId) {
        if (data.batchId !== doc.chunkBatchId && !chunkDoc.id.startsWith(`${doc.chunkBatchId}_`)) {
          continue;
        }
      } else if (data.batchId) {
        continue;
      }
      const fallbackIdx = Number.parseInt(chunkDoc.id, 10);
      const idx = typeof data.index === 'number' ? data.index : fallbackIdx;
      if (Number.isInteger(idx) && idx >= 0 && idx < doc.chunkCount && typeof data.data === 'string') {
        parts[idx] = data.data;
      }
    }
    if (parts.some((p) => typeof p !== 'string')) {
      throw new Error('Encrypted cloud backup chunks are incomplete.');
    }
    encryptedBlob = parts.join('');
  }

  return decryptCloudSnapshot<Record<string, unknown>>(uid, encryptedBlob);
}

function buildCloudBackupMeta(doc: CloudBackupDocument | null): CloudBackupMeta {
  if (!doc) {
    return {
      hasBackup: false,
      updatedAt: null,
      deviceName: null,
      settingsCount: 0,
      integrationsCount: 0,
      icsFeedsCount: 0,
      aiAgentsCount: 0,
      tasksCount: 0,
      calendarBlocksCount: 0,
      goalsCount: 0,
      focusSessionsCount: 0,
      detourStatsCount: 0,
      snapshotVersion: 0,
    };
  }
  return {
    hasBackup: true,
    updatedAt: doc.updatedAt,
    deviceName: doc.deviceName,
    settingsCount: doc.settingsCount ?? 0,
    integrationsCount: doc.integrationsCount ?? 0,
    icsFeedsCount: doc.icsFeedsCount ?? 0,
    aiAgentsCount: doc.aiAgentsCount ?? 0,
    tasksCount: doc.tasksCount ?? 0,
    calendarBlocksCount: doc.calendarBlocksCount ?? 0,
    goalsCount: doc.goalsCount ?? 0,
    focusSessionsCount: doc.focusSessionsCount ?? 0,
    detourStatsCount: doc.detourStatsCount ?? 0,
    snapshotVersion: doc.snapshotVersion ?? 1,
  };
}

async function deleteStagedChunkBatch(uid: string, batchId: string, count: number): Promise<void> {
  if (count <= 0) return;
  const db = getFirestore();
  const chunksRef = db
    .collection(CLOUD_BACKUPS_COLLECTION)
    .doc(uid)
    .collection(CLOUD_BACKUP_CHUNKS_SUBCOLLECTION);
  const batch = db.batch();
  for (let i = 0; i < count; i += 1) {
    batch.delete(chunksRef.doc(`${batchId}_${i}`));
  }
  await batch.commit();
}

async function deleteObsoleteChunks(uid: string, activeBatchId?: string): Promise<void> {
  const db = getFirestore();
  const chunksRef = db
    .collection(CLOUD_BACKUPS_COLLECTION)
    .doc(uid)
    .collection(CLOUD_BACKUP_CHUNKS_SUBCOLLECTION);
  const existing = await chunksRef.get();
  if (existing.empty) return;

  const batch = db.batch();
  let deletes = 0;
  for (const chunkDoc of existing.docs) {
    if (activeBatchId && chunkDoc.id.startsWith(`${activeBatchId}_`)) {
      continue;
    }
    batch.delete(chunkDoc.ref);
    deletes += 1;
  }
  if (deletes > 0) {
    await batch.commit();
  }
}

async function deleteExistingChunks(uid: string, startIndex = 0): Promise<void> {
  const db = getFirestore();
  const chunksRef = db
    .collection(CLOUD_BACKUPS_COLLECTION)
    .doc(uid)
    .collection(CLOUD_BACKUP_CHUNKS_SUBCOLLECTION);
  const existing = await chunksRef.get();
  if (existing.empty) return;

  const batch = db.batch();
  let deletes = 0;
  for (const chunkDoc of existing.docs) {
    if (startIndex === 0) {
      batch.delete(chunkDoc.ref);
      deletes += 1;
      continue;
    }
    const idx = Number.parseInt(chunkDoc.id, 10);
    if (!Number.isFinite(idx) || idx >= startIndex) {
      batch.delete(chunkDoc.ref);
      deletes += 1;
    }
  }
  if (deletes > 0) {
    await batch.commit();
  }
}

export async function getCloudBackupMeta(uid: string): Promise<CloudBackupMeta> {
  const db = getFirestore();
  const snap = await db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid).get();
  if (!snap.exists) {
    return buildCloudBackupMeta(null);
  }
  return buildCloudBackupMeta(snap.data() as CloudBackupDocument);
}

export function stripSnapshotSecrets(
  snapshot: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...snapshot,
    oauthConnections: [],
    secrets: {},
  };
}

export async function saveCloudBackup(input: {
  uid: string;
  deviceName: string;
  expectedUpdatedAt?: string | null;
  preserveOAuthConnections?: boolean;
  preserveSecrets?: boolean;
  snapshot: Record<string, unknown>;
  counts: {
    settingsCount: number;
    integrationsCount: number;
    icsFeedsCount: number;
    aiAgentsCount: number;
    tasksCount?: number;
    calendarBlocksCount?: number;
    goalsCount?: number;
    focusSessionsCount?: number;
    detourStatsCount?: number;
    snapshotVersion?: number;
  };
}): Promise<CloudBackupMeta> {
  const db = getFirestore();
  const backupRef = db.collection(CLOUD_BACKUPS_COLLECTION).doc(input.uid);

  const existingSnap = await backupRef.get();
  const existingDoc = existingSnap.exists ? (existingSnap.data() as CloudBackupDocument) : null;

  if (input.expectedUpdatedAt !== undefined) {
    const currentUpdatedAt = existingDoc?.updatedAt ?? null;
    if (currentUpdatedAt !== input.expectedUpdatedAt && existingDoc) {
      const existingSnapshot = await readAndDecryptBackupDoc(input.uid, existingDoc);
      throw new CloudBackupConflictError(buildCloudBackupMeta(existingDoc), existingSnapshot);
    }
  }

  let effectiveSnapshot = { ...input.snapshot };
  let effectiveIntegrationsCount = input.counts.integrationsCount;
  let effectiveAiAgentsCount = input.counts.aiAgentsCount;

  if ((input.preserveOAuthConnections || input.preserveSecrets) && existingDoc) {
    const existingSnapshot = await readAndDecryptBackupDoc(input.uid, existingDoc);
    if (input.preserveOAuthConnections && Array.isArray(existingSnapshot['oauthConnections'])) {
      effectiveSnapshot = {
        ...effectiveSnapshot,
        oauthConnections: existingSnapshot['oauthConnections'],
      };
      effectiveIntegrationsCount = existingSnapshot['oauthConnections'].length;
    }
    if (
      input.preserveSecrets &&
      existingSnapshot['secrets'] &&
      typeof existingSnapshot['secrets'] === 'object' &&
      !Array.isArray(existingSnapshot['secrets'])
    ) {
      effectiveSnapshot = {
        ...effectiveSnapshot,
        secrets: existingSnapshot['secrets'],
      };
      if (effectiveAiAgentsCount === 0 && (existingDoc.aiAgentsCount ?? 0) > 0) {
        effectiveAiAgentsCount = existingDoc.aiAgentsCount;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const encryptedBlob = encryptCloudSnapshot(input.uid, effectiveSnapshot);

  const useChunks = encryptedBlob.length > MAX_INLINE_ENCRYPTED_CHARS;
  const chunks: string[] = [];
  if (useChunks) {
    for (let offset = 0; offset < encryptedBlob.length; offset += CHUNK_SIZE_CHARS) {
      chunks.push(encryptedBlob.slice(offset, offset + CHUNK_SIZE_CHARS));
    }
  }

  const snapshotVersion =
    typeof input.counts.snapshotVersion === 'number' && input.counts.snapshotVersion >= 1
      ? input.counts.snapshotVersion
      : typeof effectiveSnapshot['version'] === 'number'
        ? (effectiveSnapshot['version'] as number)
        : 1;

  const chunkBatchId = useChunks ? randomUUID() : undefined;
  const doc: CloudBackupDocument = {
    uid: input.uid,
    encryptedSnapshot: useChunks ? '' : encryptedBlob,
    chunkCount: useChunks ? chunks.length : 0,
    ...(chunkBatchId ? { chunkBatchId } : {}),
    updatedAt: nowIso,
    deviceName: input.deviceName.slice(0, 80) || 'Helm Desktop',
    settingsCount: input.counts.settingsCount,
    integrationsCount: effectiveIntegrationsCount,
    icsFeedsCount: input.counts.icsFeedsCount,
    aiAgentsCount: effectiveAiAgentsCount,
    tasksCount: input.counts.tasksCount ?? 0,
    calendarBlocksCount: input.counts.calendarBlocksCount ?? 0,
    goalsCount: input.counts.goalsCount ?? 0,
    focusSessionsCount: input.counts.focusSessionsCount ?? 0,
    detourStatsCount: input.counts.detourStatsCount ?? 0,
    snapshotVersion,
  };

  if (useChunks && chunkBatchId) {
    const chunksRef = backupRef.collection(CLOUD_BACKUP_CHUNKS_SUBCOLLECTION);
    for (let i = 0; i < chunks.length; i += 1) {
      await chunksRef.doc(`${chunkBatchId}_${i}`).set({
        batchId: chunkBatchId,
        index: i,
        data: chunks[i],
        updatedAt: nowIso,
      });
    }
  }

  // Atomic CAS check inside Firestore transaction before committing backup metadata
  let txConflictDoc: CloudBackupDocument | null = null;
  await db.runTransaction(async (tx) => {
    const freshSnap = await tx.get(backupRef);
    if (input.expectedUpdatedAt !== undefined && freshSnap.exists) {
      const freshDoc = freshSnap.data() as CloudBackupDocument;
      if (freshDoc.updatedAt !== input.expectedUpdatedAt) {
        txConflictDoc = freshDoc;
        return;
      }
    }
    tx.set(backupRef, doc);
    tx.set(
      db.collection(USERS_COLLECTION).doc(input.uid),
      {
        cloudSyncEnabled: true,
        cloudBackupUpdatedAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true },
    );
  });

  if (txConflictDoc) {
    if (chunkBatchId) {
      await deleteStagedChunkBatch(input.uid, chunkBatchId, chunks.length).catch(() => {});
    }
    const conflictSnapshot = await readAndDecryptBackupDoc(input.uid, txConflictDoc);
    throw new CloudBackupConflictError(buildCloudBackupMeta(txConflictDoc), conflictSnapshot);
  }

  await deleteObsoleteChunks(input.uid, chunkBatchId).catch((err) => {
    safeLogError('users', 'Failed to delete obsolete cloud backup chunks', err);
  });

  return buildCloudBackupMeta(doc);
}

export async function loadCloudBackup(uid: string): Promise<{
  meta: CloudBackupMeta;
  snapshot: Record<string, unknown>;
} | null> {
  const db = getFirestore();
  const backupRef = db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid);
  const snap = await backupRef.get();
  if (!snap.exists) return null;

  const doc = snap.data() as CloudBackupDocument;
  const snapshot = await readAndDecryptBackupDoc(uid, doc);

  return {
    meta: buildCloudBackupMeta(doc),
    snapshot,
  };
}

export async function deleteCloudBackup(uid: string): Promise<void> {
  const db = getFirestore();
  await deleteExistingChunks(uid, 0);
  const batch = db.batch();
  batch.delete(db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid));
  batch.set(
    db.collection(USERS_COLLECTION).doc(uid),
    {
      cloudBackupUpdatedAt: null,
      updatedAt: new Date().toISOString(),
    },
    { merge: true },
  );
  await batch.commit();
}

export async function deleteUserAccountData(uid: string): Promise<{
  deletedDesktopAuthClaims: number;
}> {
  const db = getFirestore();
  const [, deletedDesktopAuthClaims] = await Promise.all([
    deleteExistingChunks(uid, 0),
    purgeUserDesktopAuthClaims(uid),
  ]);
  const batch = db.batch();
  batch.delete(db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid));
  batch.delete(db.collection(USER_BYOK_AI_COLLECTION).doc(uid));
  batch.delete(db.collection(USERS_COLLECTION).doc(uid));
  await batch.commit();
  return { deletedDesktopAuthClaims };
}
