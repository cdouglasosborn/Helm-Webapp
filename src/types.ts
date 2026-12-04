import type { Timestamp } from '@google-cloud/firestore';

export type ProviderAuthType = 'oauth2' | 'api_key';
export type OAuthAuthMethod = 'body' | 'basic_header';
export type OAuthContentType = 'form' | 'json';

export interface OAuthProviderData {
  name: string;
  authType: ProviderAuthType;
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl?: string;
  scopes: string[];
  scopeSeparator: string;
  authMethod: OAuthAuthMethod;
  contentType: OAuthContentType;
  extraAuthParams: Record<string, string>;
  tokenPath: string;
  pkce: boolean;
  apiKeyDocsUrl: string;
  apiKeyHeader: string;
  enabled: boolean;
}

export interface OAuthProviderConfig extends OAuthProviderData {
  id: string;
  interestCount?: number;
  connectionCount?: number;
  lastConnectedAt?: string | null;
}

export interface ProviderConnectionEventDocument {
  providerId: string;
  authType: ProviderAuthType;
  createdAt: Timestamp;
}

export interface ConnectionMetricsSummary {
  totalConnections: number;
  last7Days: number;
  last30Days: number;
  slackUniqueWorkspaces?: number;
}

export interface NormalizedTokens {
  access_token: string;
  refresh_token: string | null;
  expires_in: number | null;
  raw: Record<string, unknown>;
}

export interface ClaimCodeDocument {
  providerId: string;
  /** AES-256-GCM encrypted JSON serialization of NormalizedTokens */
  encryptedTokens?: string;
  /** Legacy plaintext field (read-only fallback during zero-downtime rollout; never written) */
  tokens?: NormalizedTokens;
  /** Optional S256 PKCE challenge binding this claim code to the Desktop/Mobile requester */
  claimChallenge?: string;
  expiresAt: Timestamp;
}

export interface PkceVerifierDocument {
  providerId: string;
  /** AES-256-GCM encrypted PKCE code_verifier */
  encryptedCodeVerifier?: string;
  /** Legacy plaintext field (read-only fallback during zero-downtime rollout; never written) */
  codeVerifier?: string;
  expiresAt: Timestamp;
}

export interface OAuthStateClaims {
  providerId: string;
  port?: number;
  clientState?: string;
  pkceId?: string;
  claimChallenge?: string;
  exp: number;
}

// ==================== Licensing & Stripe Billing ====================

export type SupportedCurrency = 'USD' | 'GBP' | 'EUR';
export type BillingInterval = 'monthly' | 'annual';
export type CheckoutInterval = 'monthly' | 'annual' | 'founding';

export const SUPPORTED_CURRENCIES: readonly SupportedCurrency[] = ['USD', 'GBP', 'EUR'] as const;

export interface CurrencyPricingConfig {
  code: SupportedCurrency;
  symbol: string;
  monthly: number;
  annual: number;
  foundingAnnual: number;
  vatIncluded: boolean;
  stripePriceIds: {
    monthly: string;
    annual: string;
    founding: string;
  };
}

export type LicensePlan = 'free' | 'pro_trial' | 'pro_monthly' | 'pro_annual' | 'pro_lifetime';
export type LicenseStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired';

export type ProFeatureFlag =
  | 'unlimited_integrations'
  | 'two_way_sync'
  | 'multi_day_calendar'
  | 'auto_schedule'
  | 'shield_mode'
  | 'slack_status_sync'
  | 'ai_agents'
  | 'pattern_coach'
  | 'voice_capture'
  | 'seasons_goals'
  | 'zapier_automation'
  | 'monetary_roi'
  | 'cloud_sync'
  | 'local_mcp';

export const ALL_PRO_FEATURES: readonly ProFeatureFlag[] = [
  'unlimited_integrations',
  'two_way_sync',
  'multi_day_calendar',
  'auto_schedule',
  'shield_mode',
  'slack_status_sync',
  'ai_agents',
  'pattern_coach',
  'voice_capture',
  'seasons_goals',
  'zapier_automation',
  'monetary_roi',
  'cloud_sync',
  'local_mcp',
] as const;

export interface LicenseDeviceBinding {
  deviceId: string;
  deviceName: string;
  activatedAt: string;
  lastSeenAt: string;
}

export interface LicenseDocument {
  licenseKey: string;
  userId?: string | null;
  email: string;
  plan: LicensePlan;
  status: LicenseStatus;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripeCheckoutSessionId: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  promoCode?: string | null;
  promoExpiresAt?: string | null;
  maxDevices: number;
  devices: LicenseDeviceBinding[];
  createdAt: string;
  updatedAt: string;
}

// ==================== Firebase Accounts & Encrypted Cloud Backup ====================

export interface AuthUserProfile {
  uid: string;
  email: string;
  displayName: string | null;
  photoURL: string | null;
  provider: string;
}

export interface UserDocument extends AuthUserProfile {
  cloudSyncEnabled: boolean;
  cloudBackupUpdatedAt: string | null;
  licenseKey: string | null;
  stripeCustomerId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DesktopAuthClaimDocument {
  uid: string;
  /** AES-256-GCM encrypted JSON serialization of { idToken, refreshToken } */
  encryptedTokens?: string;
  /** Legacy plaintext fields (read-only fallback during zero-downtime rollout; never written) */
  idToken?: string;
  refreshToken?: string;
  /** Optional S256 PKCE challenge binding this handoff claim to the Desktop/Mobile requester */
  codeChallenge?: string;
  expiresIn: number;
  expiresAt: Timestamp;
}

export interface CloudBackupMeta {
  hasBackup: boolean;
  updatedAt: string | null;
  deviceName: string | null;
  settingsCount: number;
  integrationsCount: number;
  icsFeedsCount: number;
  aiAgentsCount: number;
  tasksCount: number;
  calendarBlocksCount: number;
  goalsCount: number;
  focusSessionsCount: number;
  detourStatsCount: number;
  snapshotVersion: number;
}

export interface CloudBackupDocument {
  uid: string;
  encryptedSnapshot: string;
  chunkCount?: number;
  chunkBatchId?: string;
  updatedAt: string;
  deviceName: string;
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
}

export interface SignedEntitlementPayload {
  v: 1;
  jti: string;
  sub: string;
  licenseKey: string;
  plan: LicensePlan;
  status: LicenseStatus;
  features: ProFeatureFlag[];
  deviceId: string;
  iat: number;
  exp: number;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
}

// ==================== Promo Codes ====================

export type PromoCodeKind = 'discount' | 'free_pro';
export type PromoDuration = 'once' | 'forever' | 'repeating';
export type PromoDiscountType = 'percent' | 'amount';
export type FreeProDurationUnit = 'month' | 'year' | 'days';

export interface PromoCodeData {
  description: string;
  kind: PromoCodeKind;
  duration: PromoDuration;
  durationInMonths: number | null;
  discountType: PromoDiscountType | null;
  percentOff: number | null;
  amountOff: number | null;
  amountOffCurrency: SupportedCurrency | null;
  applicableIntervals: BillingInterval[];
  skipTrial: boolean;
  stripeCouponId: string | null;
  stripeCouponIds?: Partial<Record<SupportedCurrency, string>>;
  freeDurationUnit: FreeProDurationUnit | null;
  freeDurationCount: number | null;
  maxRedemptions: number | null;
  expiresAt: string | null;
  enabled: boolean;
}

export interface PromoCodeDocument extends PromoCodeData {
  code: string;
  redemptionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PromoPricingPreview {
  currency: SupportedCurrency;
  symbol: string;
  interval: BillingInterval;
  originalTotal: number;
  discountedTotal: number;
  originalMonthlyEquivalent: number;
  discountedMonthlyEquivalent: number;
  savingsAmount: number;
}
