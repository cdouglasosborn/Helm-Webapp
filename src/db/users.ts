import { randomUUID } from 'node:crypto';
import { Timestamp } from '@google-cloud/firestore';
import { config } from '../config.js';
import { getFirestore } from './firestore.js';
import { decryptCloudSnapshot, encryptCloudSnapshot } from '../services/cloudSnapshotCrypto.js';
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
}): Promise<{ claimCode: string; expiresAt: Date }> {
  const db = getFirestore();
  const claimCode = randomUUID();
  const expiresAtDate = new Date(Date.now() + config.claimTtlSeconds * 1000);
  const doc: DesktopAuthClaimDocument = {
    uid: input.uid,
    idToken: input.idToken,
    refreshToken: input.refreshToken,
    expiresIn: input.expiresIn,
    expiresAt: Timestamp.fromDate(expiresAtDate),
  };
  await db.collection(DESKTOP_AUTH_CLAIMS_COLLECTION).doc(claimCode).set(doc);
  return { claimCode, expiresAt: expiresAtDate };
}

export async function consumeDesktopAuthClaim(claimCode: string): Promise<{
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

    if (!data?.expiresAt || !data.idToken || !data.refreshToken || !data.uid) {
      return null;
    }

    const expiresAtMs =
      typeof data.expiresAt.toMillis === 'function' ? data.expiresAt.toMillis() : 0;
    if (expiresAtMs < Date.now()) {
      return null;
    }

    return {
      uid: data.uid,
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      expiresIn: typeof data.expiresIn === 'number' ? data.expiresIn : 3600,
    };
  });
}

// ==================== Encrypted Cloud Backups ====================

export async function getCloudBackupMeta(uid: string): Promise<CloudBackupMeta> {
  const db = getFirestore();
  const snap = await db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid).get();
  if (!snap.exists) {
    return {
      hasBackup: false,
      updatedAt: null,
      deviceName: null,
      settingsCount: 0,
      integrationsCount: 0,
      icsFeedsCount: 0,
      aiAgentsCount: 0,
    };
  }
  const doc = snap.data() as CloudBackupDocument;
  return {
    hasBackup: true,
    updatedAt: doc.updatedAt,
    deviceName: doc.deviceName,
    settingsCount: doc.settingsCount ?? 0,
    integrationsCount: doc.integrationsCount ?? 0,
    icsFeedsCount: doc.icsFeedsCount ?? 0,
    aiAgentsCount: doc.aiAgentsCount ?? 0,
  };
}

export async function saveCloudBackup(input: {
  uid: string;
  deviceName: string;
  snapshot: Record<string, unknown>;
  counts: {
    settingsCount: number;
    integrationsCount: number;
    icsFeedsCount: number;
    aiAgentsCount: number;
  };
}): Promise<CloudBackupMeta> {
  const db = getFirestore();
  const nowIso = new Date().toISOString();
  const encryptedSnapshot = encryptCloudSnapshot(input.uid, input.snapshot);

  const doc: CloudBackupDocument = {
    uid: input.uid,
    encryptedSnapshot,
    updatedAt: nowIso,
    deviceName: input.deviceName.slice(0, 80) || 'Helm Desktop',
    settingsCount: input.counts.settingsCount,
    integrationsCount: input.counts.integrationsCount,
    icsFeedsCount: input.counts.icsFeedsCount,
    aiAgentsCount: input.counts.aiAgentsCount,
  };

  const batch = db.batch();
  batch.set(db.collection(CLOUD_BACKUPS_COLLECTION).doc(input.uid), doc);
  batch.set(
    db.collection(USERS_COLLECTION).doc(input.uid),
    {
      cloudSyncEnabled: true,
      cloudBackupUpdatedAt: nowIso,
      updatedAt: nowIso,
    },
    { merge: true },
  );
  await batch.commit();

  return {
    hasBackup: true,
    updatedAt: nowIso,
    deviceName: doc.deviceName,
    settingsCount: doc.settingsCount,
    integrationsCount: doc.integrationsCount,
    icsFeedsCount: doc.icsFeedsCount,
    aiAgentsCount: doc.aiAgentsCount,
  };
}

export async function loadCloudBackup(uid: string): Promise<{
  meta: CloudBackupMeta;
  snapshot: Record<string, unknown>;
} | null> {
  const db = getFirestore();
  const snap = await db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid).get();
  if (!snap.exists) return null;

  const doc = snap.data() as CloudBackupDocument;
  const snapshot = decryptCloudSnapshot<Record<string, unknown>>(uid, doc.encryptedSnapshot);

  return {
    meta: {
      hasBackup: true,
      updatedAt: doc.updatedAt,
      deviceName: doc.deviceName,
      settingsCount: doc.settingsCount ?? 0,
      integrationsCount: doc.integrationsCount ?? 0,
      icsFeedsCount: doc.icsFeedsCount ?? 0,
      aiAgentsCount: doc.aiAgentsCount ?? 0,
    },
    snapshot,
  };
}

export async function deleteCloudBackup(uid: string): Promise<void> {
  const db = getFirestore();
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

export async function deleteUserAccountData(uid: string): Promise<void> {
  const db = getFirestore();
  const batch = db.batch();
  batch.delete(db.collection(CLOUD_BACKUPS_COLLECTION).doc(uid));
  batch.delete(db.collection(USERS_COLLECTION).doc(uid));
  await batch.commit();
}
