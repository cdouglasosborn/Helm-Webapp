import { config } from '../config.js';
import { getFirestore } from './firestore.js';
import { generateLicenseKey, hashIdentifier } from '../services/licenseCrypto.js';
import type { LicenseDocument, LicensePlan, LicenseStatus } from '../types.js';

export const LICENSES_COLLECTION = 'licenses';
export const TRIAL_DEVICES_COLLECTION = 'trial_devices';
export const TRIAL_EMAILS_COLLECTION = 'trial_emails';

export class LicenseDomainError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.name = 'LicenseDomainError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export async function getLicenseByKey(licenseKey: string): Promise<LicenseDocument | null> {
  const normalized = licenseKey.trim().toUpperCase();
  if (!normalized) return null;
  const db = getFirestore();
  const snap = await db.collection(LICENSES_COLLECTION).doc(normalized).get();
  if (!snap.exists) return null;
  return snap.data() as LicenseDocument;
}

export async function getLicenseBySubscriptionId(
  subscriptionId: string,
): Promise<LicenseDocument | null> {
  const db = getFirestore();
  const query = await db
    .collection(LICENSES_COLLECTION)
    .where('stripeSubscriptionId', '==', subscriptionId)
    .limit(1)
    .get();
  const doc = query.docs[0];
  return doc ? (doc.data() as LicenseDocument) : null;
}

export async function getLicenseByCheckoutSessionId(
  sessionId: string,
): Promise<LicenseDocument | null> {
  const db = getFirestore();
  const query = await db
    .collection(LICENSES_COLLECTION)
    .where('stripeCheckoutSessionId', '==', sessionId)
    .limit(1)
    .get();
  const doc = query.docs[0];
  return doc ? (doc.data() as LicenseDocument) : null;
}

export async function getLicenseByCustomerId(
  customerId: string,
): Promise<LicenseDocument | null> {
  const db = getFirestore();
  const query = await db
    .collection(LICENSES_COLLECTION)
    .where('stripeCustomerId', '==', customerId)
    .limit(1)
    .get();
  const doc = query.docs[0];
  return doc ? (doc.data() as LicenseDocument) : null;
}

function scoreLicensePriority(doc: LicenseDocument): number {
  const statusScore =
    doc.status === 'active'
      ? 400
      : doc.status === 'trialing'
        ? 300
        : doc.status === 'past_due'
          ? 200
          : 0;
  const planScore =
    doc.plan === 'pro_lifetime'
      ? 50
      : doc.plan === 'pro_annual'
        ? 40
        : doc.plan === 'pro_monthly'
          ? 30
          : doc.plan === 'pro_trial'
            ? 10
            : 0;
  return statusScore + planScore;
}

function pickBestLicense(docs: LicenseDocument[]): LicenseDocument | null {
  if (docs.length === 0) return null;
  const sorted = [...docs].sort((a, b) => {
    const scoreDiff = scoreLicensePriority(b) - scoreLicensePriority(a);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
  return sorted[0] ?? null;
}

export async function getLicenseByUserId(userId: string): Promise<LicenseDocument | null> {
  const trimmed = userId.trim();
  if (!trimmed) return null;
  const db = getFirestore();
  const query = await db
    .collection(LICENSES_COLLECTION)
    .where('userId', '==', trimmed)
    .limit(10)
    .get();
  if (query.empty) return null;
  const docs = query.docs.map((d) => d.data() as LicenseDocument);
  return pickBestLicense(docs);
}

export async function getLicenseByEmail(email: string): Promise<LicenseDocument | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const db = getFirestore();
  const query = await db
    .collection(LICENSES_COLLECTION)
    .where('email', '==', normalized)
    .limit(10)
    .get();
  if (query.empty) return null;
  const docs = query.docs.map((d) => d.data() as LicenseDocument);
  return pickBestLicense(docs);
}

export async function linkLicenseToUser(licenseKey: string, userId: string): Promise<LicenseDocument | null> {
  const normalizedKey = licenseKey.trim().toUpperCase();
  if (!normalizedKey || !userId.trim()) return null;
  const db = getFirestore();
  const ref = db.collection(LICENSES_COLLECTION).doc(normalizedKey);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const existing = snap.data() as LicenseDocument;
  const updated: LicenseDocument = {
    ...existing,
    userId: userId.trim(),
    updatedAt: new Date().toISOString(),
  };
  await ref.set(updated);
  return updated;
}

/**
 * Starts a server-tracked 30-day Pro trial bound to BOTH email and device fingerprint.
 * Uses a Firestore transaction so neither wiping local SQLite nor using a second email
 * on the same device can farm unlimited trials.
 */
export async function startServerTrial(input: {
  email: string;
  userId?: string | null;
  deviceId: string;
  deviceName: string;
}): Promise<LicenseDocument> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const deviceHash = hashIdentifier(input.deviceId);
  const emailHash = hashIdentifier(normalizedEmail);
  const db = getFirestore();

  const deviceRef = db.collection(TRIAL_DEVICES_COLLECTION).doc(deviceHash);
  const emailRef = db.collection(TRIAL_EMAILS_COLLECTION).doc(emailHash);

  return db.runTransaction(async (tx) => {
    const [deviceSnap, emailSnap] = await Promise.all([tx.get(deviceRef), tx.get(emailRef)]);

    if (deviceSnap.exists) {
      const existingKey = (deviceSnap.data() as { licenseKey?: string } | undefined)?.licenseKey;
      if (existingKey) {
        const existingLicenseSnap = await tx.get(db.collection(LICENSES_COLLECTION).doc(existingKey));
        if (existingLicenseSnap.exists) {
          const existingLicense = existingLicenseSnap.data() as LicenseDocument;
          if (
            existingLicense.email === normalizedEmail &&
            existingLicense.trialEndsAt &&
            new Date(existingLicense.trialEndsAt).getTime() > Date.now()
          ) {
            return existingLicense;
          }
        }
      }
      throw new LicenseDomainError(
        'trial_already_used',
        'A 30-day Helm Pro trial has already been used on this device. Upgrade to Helm Pro to continue.',
        409,
      );
    }

    if (emailSnap.exists) {
      throw new LicenseDomainError(
        'trial_already_used',
        'A 30-day Helm Pro trial has already been claimed for this email address.',
        409,
      );
    }

    const now = new Date();
    const trialEnd = new Date(now.getTime() + config.trialDays * 24 * 60 * 60 * 1000);
    const licenseKey = generateLicenseKey();

    const doc: LicenseDocument = {
      licenseKey,
      userId: input.userId ?? null,
      email: normalizedEmail,
      plan: 'pro_trial',
      status: 'trialing',
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      stripeCheckoutSessionId: null,
      currentPeriodEnd: trialEnd.toISOString(),
      trialEndsAt: trialEnd.toISOString(),
      maxDevices: config.maxDevicesPerLicense,
      devices: [
        {
          deviceId: input.deviceId,
          deviceName: input.deviceName.slice(0, 80),
          activatedAt: now.toISOString(),
          lastSeenAt: now.toISOString(),
        },
      ],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    tx.set(db.collection(LICENSES_COLLECTION).doc(licenseKey), doc);
    tx.set(deviceRef, { licenseKey, createdAt: now.toISOString() });
    tx.set(emailRef, { licenseKey, createdAt: now.toISOString() });

    return doc;
  });
}

export async function upsertStripeLicense(input: {
  email: string;
  userId?: string | null;
  plan?: LicensePlan;
  status: LicenseStatus;
  stripeCustomerId: string;
  stripeSubscriptionId: string | null;
  stripeCheckoutSessionId: string | null;
  currentPeriodEnd?: string | null;
  trialEndsAt?: string | null;
  promoCode?: string | null;
}): Promise<LicenseDocument> {
  const db = getFirestore();
  const normalizedEmail = input.email.trim().toLowerCase();
  const nowIso = new Date().toISOString();

  // Check if a license already exists for this subscription or customer
  let existing: LicenseDocument | null = null;
  if (input.stripeSubscriptionId) {
    existing = await getLicenseBySubscriptionId(input.stripeSubscriptionId);
  }
  if (!existing && input.stripeCheckoutSessionId) {
    existing = await getLicenseByCheckoutSessionId(input.stripeCheckoutSessionId);
  }
  if (!existing && input.stripeCustomerId) {
    existing = await getLicenseByCustomerId(input.stripeCustomerId);
  }

  if (existing) {
    const updated: LicenseDocument = {
      ...existing,
      userId: input.userId ?? existing.userId ?? null,
      email: normalizedEmail || existing.email,
      plan: input.plan ?? existing.plan,
      status: input.status,
      stripeCustomerId: input.stripeCustomerId || existing.stripeCustomerId,
      stripeSubscriptionId: input.stripeSubscriptionId ?? existing.stripeSubscriptionId,
      stripeCheckoutSessionId: input.stripeCheckoutSessionId ?? existing.stripeCheckoutSessionId,
      currentPeriodEnd:
        input.currentPeriodEnd !== undefined ? input.currentPeriodEnd : existing.currentPeriodEnd,
      trialEndsAt: input.trialEndsAt !== undefined ? input.trialEndsAt : existing.trialEndsAt,
      promoCode: input.promoCode !== undefined ? input.promoCode : (existing.promoCode ?? null),
      updatedAt: nowIso,
    };
    await db.collection(LICENSES_COLLECTION).doc(existing.licenseKey).set(updated);
    return updated;
  }

  const licenseKey = generateLicenseKey();
  const created: LicenseDocument = {
    licenseKey,
    userId: input.userId ?? null,
    email: normalizedEmail,
    plan: input.plan ?? 'pro_annual',
    status: input.status,
    stripeCustomerId: input.stripeCustomerId,
    stripeSubscriptionId: input.stripeSubscriptionId,
    stripeCheckoutSessionId: input.stripeCheckoutSessionId,
    currentPeriodEnd: input.currentPeriodEnd ?? null,
    trialEndsAt: input.trialEndsAt ?? null,
    promoCode: input.promoCode ?? null,
    promoExpiresAt: null,
    maxDevices: config.maxDevicesPerLicense,
    devices: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await db.collection(LICENSES_COLLECTION).doc(licenseKey).set(created);
  return created;
}

export async function activateLicenseDevice(input: {
  licenseKey: string;
  deviceId: string;
  deviceName: string;
}): Promise<LicenseDocument> {
  const normalizedKey = input.licenseKey.trim().toUpperCase();
  const db = getFirestore();
  const ref = db.collection(LICENSES_COLLECTION).doc(normalizedKey);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      throw new LicenseDomainError('license_not_found', 'License key was not found.', 404);
    }

    const doc = snap.data() as LicenseDocument;
    const nowIso = new Date().toISOString();

    if (doc.status === 'canceled' || doc.status === 'expired') {
      throw new LicenseDomainError(
        'license_inactive',
        'This Helm Pro subscription is no longer active. Renew in the billing portal to reactivate.',
        403,
      );
    }

    if (doc.plan === 'pro_trial' && doc.trialEndsAt && new Date(doc.trialEndsAt).getTime() < Date.now()) {
      tx.update(ref, { status: 'expired', updatedAt: nowIso });
      throw new LicenseDomainError(
        'trial_expired',
        'Your 30-day Helm Pro trial has ended. Upgrade to Helm Pro to keep Pro features.',
        403,
      );
    }

    if (doc.promoExpiresAt && new Date(doc.promoExpiresAt).getTime() < Date.now()) {
      tx.update(ref, { status: 'expired', updatedAt: nowIso });
      throw new LicenseDomainError(
        'promo_expired',
        'Your promotional Helm Pro period has ended. Upgrade to Helm Pro to keep Pro features.',
        403,
      );
    }

    const existingIdx = doc.devices.findIndex((d) => d.deviceId === input.deviceId);
    const updatedDevices = [...doc.devices];

    if (existingIdx >= 0) {
      updatedDevices[existingIdx] = {
        ...updatedDevices[existingIdx]!,
        deviceName: input.deviceName.slice(0, 80) || updatedDevices[existingIdx]!.deviceName,
        lastSeenAt: nowIso,
      };
    } else {
      if (updatedDevices.length >= (doc.maxDevices || config.maxDevicesPerLicense)) {
        throw new LicenseDomainError(
          'device_limit_reached',
          `This license is already active on ${doc.maxDevices} devices. Deactivate an older device first.`,
          403,
        );
      }
      updatedDevices.push({
        deviceId: input.deviceId,
        deviceName: input.deviceName.slice(0, 80) || 'Helm Desktop',
        activatedAt: nowIso,
        lastSeenAt: nowIso,
      });
    }

    const updated: LicenseDocument = {
      ...doc,
      devices: updatedDevices,
      updatedAt: nowIso,
    };
    tx.set(ref, updated);
    return updated;
  });
}

export async function deactivateLicenseDevice(
  licenseKey: string,
  deviceId: string,
): Promise<boolean> {
  const normalizedKey = licenseKey.trim().toUpperCase();
  const db = getFirestore();
  const ref = db.collection(LICENSES_COLLECTION).doc(normalizedKey);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const doc = snap.data() as LicenseDocument;
    const filtered = doc.devices.filter((d) => d.deviceId !== deviceId);
    if (filtered.length === doc.devices.length) return false;
    tx.update(ref, {
      devices: filtered,
      updatedAt: new Date().toISOString(),
    });
    return true;
  });
}

export async function revokeUserLicenses(uid: string, email: string): Promise<LicenseDocument[]> {
  const db = getFirestore();
  const seen = new Map<string, LicenseDocument>();

  if (uid.trim()) {
    const byUid = await db.collection(LICENSES_COLLECTION).where('userId', '==', uid.trim()).get();
    for (const snap of byUid.docs) {
      const doc = snap.data() as LicenseDocument;
      seen.set(doc.licenseKey, doc);
    }
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail) {
    const byEmail = await db.collection(LICENSES_COLLECTION).where('email', '==', normalizedEmail).get();
    for (const snap of byEmail.docs) {
      const doc = snap.data() as LicenseDocument;
      seen.set(doc.licenseKey, doc);
    }
  }

  const revoked: LicenseDocument[] = [];
  if (seen.size === 0) return revoked;

  const nowIso = new Date().toISOString();
  const batch = db.batch();
  for (const doc of seen.values()) {
    revoked.push(doc);
    const ref = db.collection(LICENSES_COLLECTION).doc(doc.licenseKey);
    batch.update(ref, {
      userId: null,
      status: 'canceled',
      devices: [],
      updatedAt: nowIso,
    });
  }
  await batch.commit();
  return revoked;
}
