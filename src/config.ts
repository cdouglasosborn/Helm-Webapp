import 'dotenv/config';
import type { CurrencyPricingConfig, SupportedCurrency } from './types.js';

export type AppEnv = 'dev' | 'staging' | 'production';

export interface AppConfig {
  port: number;
  defaultCallbackPort: number;
  nodeEnv: string;
  appEnv: AppEnv;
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
  foundingOfferEnabled: boolean;
  foundingMemberCap: number;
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
  oauthTokenEncryptionKey: string;
  resendApiKey: string;
  emailFrom: string;
  contactRecipientEmail: string;
  hcaptchaSiteKey: string;
  hcaptchaSecretKey: string;
  enableRestrictedGoogleScopes: boolean;
  entraAssociatedAppIds: string[];
  entraApplicationObjectId: string;
  entraMpnId: string;
  entraPublisherVerified: boolean;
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

function parseAppEnv(rawAppEnv: string | undefined, nodeEnv: string, appBaseUrl: string): AppEnv {
  const normalized = rawAppEnv?.trim().toLowerCase();
  if (normalized === 'dev' || normalized === 'development') return 'dev';
  if (normalized === 'staging' || normalized === 'stage') return 'staging';
  if (normalized === 'prod' || normalized === 'production') return 'production';
  if (appBaseUrl.toLowerCase().includes('staging')) return 'staging';
  return nodeEnv === 'production' ? 'production' : 'dev';
}

export function renderEnvBadgeHtml(env: AppEnv = config.appEnv): string {
  if (env === 'production') return '';
  const isDev = env === 'dev';
  const label = isDev ? 'DEV' : 'STAGING';
  const title = isDev ? 'Helm Development environment' : 'Helm Staging environment';
  return `<span class="helm-env-badge helm-env-badge--${env}" data-env="${env}" title="${title}">${label}</span>`;
}

export const PROD_OAUTH_CALLBACK_PORT = 13791;
export const DEV_OAUTH_CALLBACK_PORT = 23791;

export function resolveDefaultCallbackPort(
  rawPort: string | undefined,
  appEnv: AppEnv,
  isProd: boolean,
): number {
  if (isProd || appEnv === 'production') {
    return PROD_OAUTH_CALLBACK_PORT;
  }
  if (appEnv === 'dev') {
    return parsePort(rawPort, DEV_OAUTH_CALLBACK_PORT);
  }
  return parsePort(rawPort, PROD_OAUTH_CALLBACK_PORT);
}

export const HCAPTCHA_DEV_TEST_SITE_KEY = '10000000-ffff-ffff-ffff-000000000001';
export const HCAPTCHA_DEV_TEST_SECRET_KEY = '0x0000000000000000000000000000000000000000';

export function buildAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const usdStripeMonthly =
    env.STRIPE_PRICE_PRO_USD_MONTHLY ?? env.STRIPE_PRICE_PRO_MONTHLY ?? '';
  const usdStripeAnnual =
    env.STRIPE_PRICE_PRO_USD_ANNUAL ?? env.STRIPE_PRICE_PRO_ANNUAL ?? '';
  const resolvedNodeEnv = env.NODE_ENV ?? 'development';
  const resolvedAppBaseUrl = (env.APP_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, '');
  const resolvedAppEnv = parseAppEnv(env.APP_ENV, resolvedNodeEnv, resolvedAppBaseUrl);
  const resolvedIsProd = resolvedNodeEnv === 'production';

  return {
    port: parsePort(env.PORT, 8080),
    defaultCallbackPort: resolveDefaultCallbackPort(
      env.DEFAULT_CALLBACK_PORT,
      resolvedAppEnv,
      resolvedIsProd,
    ),
    nodeEnv: resolvedNodeEnv,
    appEnv: resolvedAppEnv,
    isProd: resolvedIsProd,
    stateSigningSecret: env.STATE_SIGNING_SECRET ?? '',
    adminUser: env.ADMIN_USER ?? '',
    adminPassword: env.ADMIN_PASSWORD ?? '',
    gcpProjectId: env.GOOGLE_CLOUD_PROJECT || undefined,
    firestoreDatabaseId: env.FIRESTORE_DATABASE_ID || undefined,
    claimTtlSeconds: 60,
    stateTtlSeconds: 600,
    appBaseUrl: resolvedAppBaseUrl,
    stripeSecretKey: (env.STRIPE_SECRET_KEY ?? '').trim(),
    stripePublishableKey: (env.STRIPE_PUBLISHABLE_KEY ?? '').trim(),
    stripeWebhookSecret: (env.STRIPE_WEBHOOK_SECRET ?? '').trim(),
    stripePriceProMonthly: usdStripeMonthly,
    stripePriceProAnnual: usdStripeAnnual,
    defaultCurrency: parseCurrency(env.DEFAULT_CURRENCY, 'USD'),
    pricing: {
      USD: {
        code: 'USD',
        symbol: '$',
        monthly: parsePositiveNumber(env.PRICE_USD_MONTHLY, 12),
        annual: parsePositiveNumber(env.PRICE_USD_ANNUAL, 108),
        foundingAnnual: parsePositiveNumber(env.PRICE_USD_FOUNDING, 79),
        vatIncluded: false,
        stripePriceIds: {
          monthly: usdStripeMonthly,
          annual: usdStripeAnnual,
          founding: env.STRIPE_PRICE_PRO_USD_FOUNDING ?? '',
        },
      },
      GBP: {
        code: 'GBP',
        symbol: '£',
        monthly: parsePositiveNumber(env.PRICE_GBP_MONTHLY, 9),
        annual: parsePositiveNumber(env.PRICE_GBP_ANNUAL, 84),
        foundingAnnual: parsePositiveNumber(env.PRICE_GBP_FOUNDING, 64),
        vatIncluded: true,
        stripePriceIds: {
          monthly: env.STRIPE_PRICE_PRO_GBP_MONTHLY ?? '',
          annual: env.STRIPE_PRICE_PRO_GBP_ANNUAL ?? '',
          founding: env.STRIPE_PRICE_PRO_GBP_FOUNDING ?? '',
        },
      },
      EUR: {
        code: 'EUR',
        symbol: '€',
        monthly: parsePositiveNumber(env.PRICE_EUR_MONTHLY, 10),
        annual: parsePositiveNumber(env.PRICE_EUR_ANNUAL, 96),
        foundingAnnual: parsePositiveNumber(env.PRICE_EUR_FOUNDING, 72),
        vatIncluded: false,
        stripePriceIds: {
          monthly: env.STRIPE_PRICE_PRO_EUR_MONTHLY ?? '',
          annual: env.STRIPE_PRICE_PRO_EUR_ANNUAL ?? '',
          founding: env.STRIPE_PRICE_PRO_EUR_FOUNDING ?? '',
        },
      },
    },
    foundingOfferEnabled: env.FOUNDING_OFFER_ENABLED !== 'false',
    foundingMemberCap: parsePositiveInt(env.FOUNDING_MEMBER_CAP, 500),
    licenseSigningPrivateKey: env.LICENSE_SIGNING_PRIVATE_KEY ?? '',
    licenseSigningPublicKey: env.LICENSE_SIGNING_PUBLIC_KEY ?? '',
    trialDays: parsePositiveInt(env.TRIAL_DAYS, 30),
    maxDevicesPerLicense: parsePositiveInt(env.MAX_DEVICES_PER_LICENSE, 5),
    licenseLeaseSeconds: parsePositiveInt(env.LICENSE_LEASE_SECONDS, 7 * 24 * 60 * 60),
    firebaseProjectId: env.FIREBASE_PROJECT_ID ?? env.GOOGLE_CLOUD_PROJECT ?? '',
    firebaseWebApiKey: env.FIREBASE_WEB_API_KEY ?? '',
    firebaseAuthDomain: env.FIREBASE_AUTH_DOMAIN ?? '',
    firebaseAppId: env.FIREBASE_APP_ID ?? '',
    firebaseServiceAccountJson: env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '',
    cloudSyncEncryptionKey: env.CLOUD_SYNC_ENCRYPTION_KEY ?? '',
    oauthTokenEncryptionKey: env.OAUTH_TOKEN_ENCRYPTION_KEY ?? '',
    resendApiKey: env.RESEND_API_KEY ?? '',
    emailFrom: env.EMAIL_FROM ?? 'Captain Pip at Helm <hello@helmplanner.com>',
    contactRecipientEmail: (env.CONTACT_TO_EMAIL ?? 'hello@helmplanner.com').trim(),
    hcaptchaSiteKey:
      (env.HCAPTCHA_SITE_KEY ?? '').trim() ||
      (resolvedIsProd ? '' : HCAPTCHA_DEV_TEST_SITE_KEY),
    hcaptchaSecretKey:
      (env.HCAPTCHA_SECRET_KEY ?? '').trim() ||
      (resolvedIsProd ? '' : HCAPTCHA_DEV_TEST_SECRET_KEY),
    enableRestrictedGoogleScopes:
      env.ENABLE_RESTRICTED_GOOGLE_SCOPES?.trim().toLowerCase() === 'true',
    entraAssociatedAppIds: (env.ENTRA_ASSOCIATED_APP_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
    entraApplicationObjectId: (env.ENTRA_APPLICATION_OBJECT_ID ?? '').trim(),
    entraMpnId: (env.ENTRA_MPN_ID ?? '').trim(),
    entraPublisherVerified: env.ENTRA_PUBLISHER_VERIFIED === 'true',
  };
}

export const config: AppConfig = buildAppConfig();

export function requireStateSigningSecret(): string {
  if (!config.stateSigningSecret) {
    throw new Error('STATE_SIGNING_SECRET environment variable is not configured.');
  }
  return config.stateSigningSecret;
}
