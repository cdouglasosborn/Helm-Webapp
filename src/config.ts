import 'dotenv/config';
import type { CurrencyPricingConfig, SupportedCurrency } from './types.js';

export interface AppConfig {
  port: number;
  defaultCallbackPort: number;
  nodeEnv: string;
  isProd: boolean;
  stateSigningSecret: string;
  adminUser: string;
  adminPassword: string;
  gcpProjectId?: string;
  firestoreDatabaseId?: string;
  claimTtlSeconds: number;
  stateTtlSeconds: number;
  appBaseUrl: string;
  stripeSecretKey: string;
  stripePublishableKey: string;
  stripeWebhookSecret: string;
  stripePriceProMonthly: string;
  stripePriceProAnnual: string;
  defaultCurrency: SupportedCurrency;
  pricing: Record<SupportedCurrency, CurrencyPricingConfig>;
  licenseSigningPrivateKey: string;
  licenseSigningPublicKey: string;
  trialDays: number;
  maxDevicesPerLicense: number;
  licenseLeaseSeconds: number;
  firebaseProjectId: string;
  firebaseWebApiKey: string;
  firebaseAuthDomain: string;
  firebaseAppId: string;
  firebaseServiceAccountJson: string;
  cloudSyncEncryptionKey: string;
  resendApiKey: string;
  emailFrom: string;
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return parsed;
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.round(parsed * 100) / 100;
}

function parseCurrency(raw: string | undefined, fallback: SupportedCurrency): SupportedCurrency {
  const normalized = raw?.trim().toUpperCase();
  if (normalized === 'USD' || normalized === 'GBP' || normalized === 'EUR') {
    return normalized;
  }
  return fallback;
}

const usdStripeMonthly =
  process.env.STRIPE_PRICE_PRO_USD_MONTHLY ?? process.env.STRIPE_PRICE_PRO_MONTHLY ?? '';
const usdStripeAnnual =
  process.env.STRIPE_PRICE_PRO_USD_ANNUAL ?? process.env.STRIPE_PRICE_PRO_ANNUAL ?? '';

export const config: AppConfig = {
  port: parsePort(process.env.PORT, 8080),
  defaultCallbackPort: parsePort(process.env.DEFAULT_CALLBACK_PORT, 13791),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  stateSigningSecret: process.env.STATE_SIGNING_SECRET ?? '',
  adminUser: process.env.ADMIN_USER ?? '',
  adminPassword: process.env.ADMIN_PASSWORD ?? '',
  gcpProjectId: process.env.GOOGLE_CLOUD_PROJECT || undefined,
  firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID || undefined,
  claimTtlSeconds: 60,
  stateTtlSeconds: 600,
  appBaseUrl: (process.env.APP_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, ''),
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  stripePriceProMonthly: usdStripeMonthly,
  stripePriceProAnnual: usdStripeAnnual,
  defaultCurrency: parseCurrency(process.env.DEFAULT_CURRENCY, 'USD'),
  pricing: {
    USD: {
      code: 'USD',
      symbol: '$',
      monthly: parsePositiveNumber(process.env.PRICE_USD_MONTHLY, 15),
      annual: parsePositiveNumber(process.env.PRICE_USD_ANNUAL, 144),
      stripePriceIds: {
        monthly: usdStripeMonthly,
        annual: usdStripeAnnual,
      },
    },
    GBP: {
      code: 'GBP',
      symbol: '£',
      monthly: parsePositiveNumber(process.env.PRICE_GBP_MONTHLY, 12),
      annual: parsePositiveNumber(process.env.PRICE_GBP_ANNUAL, 120),
      stripePriceIds: {
        monthly: process.env.STRIPE_PRICE_PRO_GBP_MONTHLY ?? '',
        annual: process.env.STRIPE_PRICE_PRO_GBP_ANNUAL ?? '',
      },
    },
    EUR: {
      code: 'EUR',
      symbol: '€',
      monthly: parsePositiveNumber(process.env.PRICE_EUR_MONTHLY, 14),
      annual: parsePositiveNumber(process.env.PRICE_EUR_ANNUAL, 132),
      stripePriceIds: {
        monthly: process.env.STRIPE_PRICE_PRO_EUR_MONTHLY ?? '',
        annual: process.env.STRIPE_PRICE_PRO_EUR_ANNUAL ?? '',
      },
    },
  },
  licenseSigningPrivateKey: process.env.LICENSE_SIGNING_PRIVATE_KEY ?? '',
  licenseSigningPublicKey: process.env.LICENSE_SIGNING_PUBLIC_KEY ?? '',
  trialDays: parsePositiveInt(process.env.TRIAL_DAYS, 30),
  maxDevicesPerLicense: parsePositiveInt(process.env.MAX_DEVICES_PER_LICENSE, 5),
  licenseLeaseSeconds: parsePositiveInt(process.env.LICENSE_LEASE_SECONDS, 7 * 24 * 60 * 60),
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID ?? process.env.GOOGLE_CLOUD_PROJECT ?? '',
  firebaseWebApiKey: process.env.FIREBASE_WEB_API_KEY ?? '',
  firebaseAuthDomain: process.env.FIREBASE_AUTH_DOMAIN ?? '',
  firebaseAppId: process.env.FIREBASE_APP_ID ?? '',
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '',
  cloudSyncEncryptionKey: process.env.CLOUD_SYNC_ENCRYPTION_KEY ?? '',
  resendApiKey: process.env.RESEND_API_KEY ?? '',
  emailFrom: process.env.EMAIL_FROM ?? 'Captain Pip at Helm <hello@helmplanner.com>',
};

export function requireStateSigningSecret(): string {
  if (!config.stateSigningSecret) {
    throw new Error('STATE_SIGNING_SECRET environment variable is not configured.');
  }
  return config.stateSigningSecret;
}
