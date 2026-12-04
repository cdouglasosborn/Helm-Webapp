import { randomUUID } from 'node:crypto';
import { FieldValue, Firestore, Timestamp } from '@google-cloud/firestore';
import { config } from '../config.js';
import { verifyS256Challenge } from '../services/stateJwt.js';
import {
  decryptBrokerJson,
  decryptBrokerString,
  decryptProviderClientSecret,
  encryptBrokerJson,
  encryptBrokerString,
  encryptProviderClientSecret,
} from '../services/brokerTokenCrypto.js';
import { safeLogError } from '../services/safeLogger.js';
import type {
  ClaimCodeDocument,
  ConnectionMetricsSummary,
  NormalizedTokens,
  OAuthAuthMethod,
  OAuthContentType,
  OAuthProviderConfig,
  OAuthProviderData,
  PkceVerifierDocument,
  ProviderAuthType,
  ProviderConnectionEventDocument,
} from '../types.js';

export const OAUTH_PROVIDERS_COLLECTION = 'oauth_providers';
export const CLAIM_CODES_COLLECTION = 'claim_codes';
export const PKCE_VERIFIERS_COLLECTION = 'pkce_verifiers';
export const PROVIDER_CONNECTIONS_COLLECTION = 'provider_connections';
export const SLACK_WORKSPACES_COLLECTION = 'slack_workspaces';

let firestoreInstance: Firestore | null = null;

function parseFirestoreServiceAccount(
  raw: string,
): { project_id?: string; client_email?: string; private_key?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const jsonText = trimmed.startsWith('{')
      ? trimmed
      : Buffer.from(trimmed, 'base64').toString('utf8');
    return JSON.parse(jsonText) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
  } catch (err) {
    safeLogError('firestore', 'Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON', err);
    return null;
  }
}

export function getFirestore(): Firestore {
  if (!firestoreInstance) {
    const serviceAccount = parseFirestoreServiceAccount(config.firebaseServiceAccountJson);
    const projectId =
      config.gcpProjectId || serviceAccount?.project_id || config.firebaseProjectId || undefined;
    const credentials =
      serviceAccount?.client_email && serviceAccount?.private_key
        ? {
            client_email: serviceAccount.client_email,
            private_key: serviceAccount.private_key,
          }
        : undefined;

    firestoreInstance = new Firestore({
      ...(projectId ? { projectId } : {}),
      ...(credentials ? { credentials } : {}),
      ...(config.firestoreDatabaseId ? { databaseId: config.firestoreDatabaseId } : {}),
      ignoreUndefinedProperties: true,
    });
  }
  return firestoreInstance;
}

function normalizeProviderDoc(id: string, data: Record<string, unknown>): OAuthProviderConfig {
  const authType: ProviderAuthType = data.authType === 'api_key' ? 'api_key' : 'oauth2';
  const authMethod: OAuthAuthMethod =
    data.authMethod === 'basic_header' ? 'basic_header' : 'body';
  const contentType: OAuthContentType = data.contentType === 'json' ? 'json' : 'form';

  const scopes = Array.isArray(data.scopes)
    ? data.scopes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  const extraAuthParams: Record<string, string> = {};
  if (
    data.extraAuthParams &&
    typeof data.extraAuthParams === 'object' &&
    !Array.isArray(data.extraAuthParams)
  ) {
    for (const [k, v] of Object.entries(data.extraAuthParams as Record<string, unknown>)) {
      if (typeof v === 'string') {
        extraAuthParams[k] = v;
      }
    }
  }

  const rawClientSecret = typeof data.clientSecret === 'string' ? data.clientSecret : '';
  let decryptedClientSecret = '';
  if (rawClientSecret) {
    try {
      decryptedClientSecret = decryptProviderClientSecret(id, rawClientSecret);
    } catch (err) {
      safeLogError('firestore', `Failed to decrypt clientSecret for provider "${id}"`, err);
      decryptedClientSecret = '';
    }
  }

  return {
    id,
    name: typeof data.name === 'string' ? data.name : id,
    authType,
    clientId: typeof data.clientId === 'string' ? data.clientId : '',
    clientSecret: decryptedClientSecret,
    authorizeUrl: typeof data.authorizeUrl === 'string' ? data.authorizeUrl : '',
    tokenUrl: typeof data.tokenUrl === 'string' ? data.tokenUrl : '',
    ...(typeof data.revokeUrl === 'string' && data.revokeUrl.trim().length > 0
      ? { revokeUrl: data.revokeUrl.trim() }
      : {}),
    scopes,
    scopeSeparator:
      typeof data.scopeSeparator === 'string' && data.scopeSeparator.length > 0
        ? data.scopeSeparator
        : ' ',
    authMethod,
    contentType,
    extraAuthParams,
    tokenPath:
      typeof data.tokenPath === 'string' && data.tokenPath.trim().length > 0
        ? data.tokenPath.trim()
        : 'access_token',
    pkce: Boolean(data.pkce),
    apiKeyDocsUrl: typeof data.apiKeyDocsUrl === 'string' ? data.apiKeyDocsUrl : '',
    apiKeyHeader: typeof data.apiKeyHeader === 'string' ? data.apiKeyHeader : '',
    enabled: Boolean(data.enabled),
    interestCount: typeof data.interestCount === 'number' ? data.interestCount : 0,
    connectionCount: typeof data.connectionCount === 'number' ? data.connectionCount : 0,
    lastConnectedAt:
      data.lastConnectedAt &&
      typeof (data.lastConnectedAt as { toDate?: unknown }).toDate === 'function'
        ? (data.lastConnectedAt as Timestamp).toDate().toISOString()
        : null,
  };
}

export async function getProvider(providerId: string): Promise<OAuthProviderConfig | null> {
  const db = getFirestore();
  const snap = await db.collection(OAUTH_PROVIDERS_COLLECTION).doc(providerId).get();
  if (!snap.exists) {
    return null;
  }
  return normalizeProviderDoc(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
}

export async function listProviders(): Promise<OAuthProviderConfig[]> {
  const db = getFirestore();
  const snapshot = await db.collection(OAUTH_PROVIDERS_COLLECTION).orderBy('name').get();
  return snapshot.docs.map((doc) =>
    normalizeProviderDoc(doc.id, doc.data() as Record<string, unknown>),
  );
}

export async function upsertProvider(
  providerId: string,
  data: OAuthProviderData,
): Promise<OAuthProviderConfig> {
  const db = getFirestore();
  const plaintextSecret = data.clientSecret.trim();
  const encryptedSecret = encryptProviderClientSecret(providerId, plaintextSecret);
  const storedPayload: OAuthProviderData = {
    name: data.name.trim(),
    authType: data.authType === 'api_key' ? 'api_key' : 'oauth2',
    clientId: data.clientId.trim(),
    clientSecret: encryptedSecret,
    authorizeUrl: data.authorizeUrl.trim(),
    tokenUrl: data.tokenUrl.trim(),
    ...(data.revokeUrl?.trim() ? { revokeUrl: data.revokeUrl.trim() } : {}),
    scopes: data.scopes.map((s) => s.trim()).filter(Boolean),
    scopeSeparator: data.scopeSeparator || ' ',
    authMethod: data.authMethod,
    contentType: data.contentType,
    extraAuthParams: data.extraAuthParams,
    tokenPath: data.tokenPath.trim() || 'access_token',
    pkce: Boolean(data.pkce),
    apiKeyDocsUrl: data.apiKeyDocsUrl.trim(),
    apiKeyHeader: data.apiKeyHeader.trim(),
    enabled: Boolean(data.enabled),
  };

  await db
    .collection(OAUTH_PROVIDERS_COLLECTION)
    .doc(providerId)
    .set(storedPayload, { mergeFields: Object.keys(storedPayload) });
  return { id: providerId, ...storedPayload, clientSecret: plaintextSecret };
}

export async function recordProviderInterest(providerId: string): Promise<void> {
  const db = getFirestore();
  await db
    .collection(OAUTH_PROVIDERS_COLLECTION)
    .doc(providerId)
    .update({
      interestCount: FieldValue.increment(1),
      lastInterestAt: Timestamp.now(),
    });
}

/**
 * Records an individual provider-added metric event without storing any OAuth
 * tokens, API keys, secrets, or user identifiers.
 */
export async function recordProviderConnection(
  providerId: string,
  authType: ProviderAuthType,
  workspaceHash?: string,
): Promise<void> {
  const db = getFirestore();
  const now = Timestamp.now();
  const batch = db.batch();

  const eventRef = db.collection(PROVIDER_CONNECTIONS_COLLECTION).doc();
  const eventDoc: ProviderConnectionEventDocument = {
    providerId,
    authType,
    createdAt: now,
  };
  batch.set(eventRef, eventDoc);

  const providerRef = db.collection(OAUTH_PROVIDERS_COLLECTION).doc(providerId);
  batch.set(
    providerRef,
    {
      connectionCount: FieldValue.increment(1),
      lastConnectedAt: now,
    },
    { merge: true },
  );

  // Anonymously track unique Slack workspace installs (SHA-256 hash only; zero PII/names)
  // to verify the Slack App Directory 10+ workspace threshold.
  if (providerId === 'slack' && workspaceHash) {
    const wsRef = db.collection(SLACK_WORKSPACES_COLLECTION).doc(workspaceHash);
    batch.set(
      wsRef,
      {
        lastConnectedAt: now,
      },
      { merge: true },
    );
  }

  await batch.commit();
}

export async function getSlackWorkspaceCount(): Promise<number> {
  const db = getFirestore();
  const snap = await db.collection(SLACK_WORKSPACES_COLLECTION).count().get();
  return snap.data().count;
}

export async function getConnectionMetricsSummary(): Promise<ConnectionMetricsSummary> {
  const db = getFirestore();
  const col = db.collection(PROVIDER_CONNECTIONS_COLLECTION);
  const nowMs = Date.now();
  const sevenDaysAgo = Timestamp.fromMillis(nowMs - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = Timestamp.fromMillis(nowMs - 30 * 24 * 60 * 60 * 1000);

  const [totalSnap, last7Snap, last30Snap, slackUniqueWorkspaces] = await Promise.all([
    col.count().get(),
    col.where('createdAt', '>=', sevenDaysAgo).count().get(),
    col.where('createdAt', '>=', thirtyDaysAgo).count().get(),
    getSlackWorkspaceCount().catch(() => 0),
  ]);

  return {
    totalConnections: totalSnap.data().count,
    last7Days: last7Snap.data().count,
    last30Days: last30Snap.data().count,
    slackUniqueWorkspaces,
  };
}

export async function setProviderEnabled(providerId: string, enabled: boolean): Promise<boolean> {
  const db = getFirestore();
  const ref = db.collection(OAUTH_PROVIDERS_COLLECTION).doc(providerId);
  const snap = await ref.get();
  if (!snap.exists) {
    return false;
  }
  await ref.update({ enabled });
  return true;
}

export async function deleteProvider(providerId: string): Promise<boolean> {
  const db = getFirestore();
  const ref = db.collection(OAUTH_PROVIDERS_COLLECTION).doc(providerId);
  const snap = await ref.get();
  if (!snap.exists) {
    return false;
  }
  await ref.delete();
  return true;
}

export async function createClaimCode(
  providerId: string,
  tokens: NormalizedTokens,
  ttlSeconds: number = config.claimTtlSeconds,
  options?: { claimChallenge?: string },
): Promise<{ claimId: string; expiresAt: Date }> {
  const db = getFirestore();
  const claimId = randomUUID();
  const expiresAtDate = new Date(Date.now() + ttlSeconds * 1000);
  const encryptedTokens = encryptBrokerJson('claim_code', `${claimId}:${providerId}`, tokens);
  const doc: ClaimCodeDocument = {
    providerId,
    encryptedTokens,
    ...(options?.claimChallenge ? { claimChallenge: options.claimChallenge } : {}),
    expiresAt: Timestamp.fromDate(expiresAtDate),
  };

  await db.collection(CLAIM_CODES_COLLECTION).doc(claimId).set(doc);
  return { claimId, expiresAt: expiresAtDate };
}

export async function consumeClaimCode(
  claimId: string,
  options?: { claimVerifier?: string },
): Promise<{ providerId: string; tokens: NormalizedTokens } | null> {
  const db = getFirestore();
  const ref = db.collection(CLAIM_CODES_COLLECTION).doc(claimId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return null;
    }

    const data = snap.data() as Partial<ClaimCodeDocument> | undefined;
    // Always delete the claim document atomically so codes are strictly single-use
    tx.delete(ref);

    if (!data?.expiresAt || !data.providerId || (!data.encryptedTokens && !data.tokens)) {
      return null;
    }

    if (data.claimChallenge && !verifyS256Challenge(options?.claimVerifier, data.claimChallenge)) {
      return null;
    }

    const expiresAtMs =
      typeof data.expiresAt.toMillis === 'function' ? data.expiresAt.toMillis() : 0;

    if (expiresAtMs < Date.now()) {
      return null;
    }

    let tokens: NormalizedTokens;
    if (data.encryptedTokens) {
      try {
        tokens = decryptBrokerJson<NormalizedTokens>(
          'claim_code',
          `${claimId}:${data.providerId}`,
          data.encryptedTokens,
        );
      } catch (err) {
        safeLogError('firestore', 'Failed to decrypt OAuth claim payload', err);
        return null;
      }
    } else if (data.tokens) {
      tokens = data.tokens;
    } else {
      return null;
    }

    return {
      providerId: data.providerId,
      tokens,
    };
  });
}

export async function createPkceVerifier(
  providerId: string,
  codeVerifier: string,
  ttlSeconds: number = config.stateTtlSeconds,
): Promise<string> {
  const db = getFirestore();
  const pkceId = randomUUID();
  const encryptedCodeVerifier = encryptBrokerString(
    'pkce_verifier',
    `${pkceId}:${providerId}`,
    codeVerifier,
  );
  const doc: PkceVerifierDocument = {
    providerId,
    encryptedCodeVerifier,
    expiresAt: Timestamp.fromDate(new Date(Date.now() + ttlSeconds * 1000)),
  };
  await db.collection(PKCE_VERIFIERS_COLLECTION).doc(pkceId).set(doc);
  return pkceId;
}

export async function consumePkceVerifier(
  pkceId: string,
  expectedProviderId: string,
): Promise<string | null> {
  const db = getFirestore();
  const ref = db.collection(PKCE_VERIFIERS_COLLECTION).doc(pkceId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return null;
    }

    const data = snap.data() as Partial<PkceVerifierDocument> | undefined;
    tx.delete(ref);

    if (
      !data?.expiresAt ||
      data.providerId !== expectedProviderId ||
      (!data.encryptedCodeVerifier && !data.codeVerifier)
    ) {
      return null;
    }

    const expiresAtMs =
      typeof data.expiresAt.toMillis === 'function' ? data.expiresAt.toMillis() : 0;
    if (expiresAtMs < Date.now()) {
      return null;
    }

    if (data.encryptedCodeVerifier) {
      try {
        return decryptBrokerString(
          'pkce_verifier',
          `${pkceId}:${expectedProviderId}`,
          data.encryptedCodeVerifier,
        );
      } catch (err) {
        safeLogError('firestore', 'Failed to decrypt PKCE verifier', err);
        return null;
      }
    }

    return data.codeVerifier ?? null;
  });
}

/**
 * Purges expired ephemeral OAuth claim codes and PKCE verifiers from Firestore.
 * Complements Firestore native TTL policies on the `expiresAt` field.
 */
export async function purgeExpiredBrokerDocuments(maxPerCollection = 200): Promise<{
  claimCodesDeleted: number;
  pkceVerifiersDeleted: number;
}> {
  const db = getFirestore();
  const now = Timestamp.now();

  const purgeCollection = async (collectionName: string): Promise<number> => {
    const snap = await db
      .collection(collectionName)
      .where('expiresAt', '<', now)
      .limit(maxPerCollection)
      .get();
    if (snap.empty) return 0;
    const batch = db.batch();
    for (const doc of snap.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    return snap.size;
  };

  const [claimCodesDeleted, pkceVerifiersDeleted] = await Promise.all([
    purgeCollection(CLAIM_CODES_COLLECTION),
    purgeCollection(PKCE_VERIFIERS_COLLECTION),
  ]);

  return { claimCodesDeleted, pkceVerifiersDeleted };
}
