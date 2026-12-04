import { randomUUID } from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import Stripe from 'stripe';
import { z } from 'zod';
import { config, type AppConfig } from '../config.js';
import {
  LicenseDomainError,
  activateLicenseDevice,
  deactivateLicenseDevice,
  getLicenseByCheckoutSessionId,
  getLicenseByEmail,
  getLicenseByKey,
  getLicenseByUserId,
  linkLicenseToUser,
  startServerTrial,
  upsertStripeLicense,
} from '../db/licenses.js';
import { updateUserLicenseLink } from '../db/users.js';
import { optionalAuth, requireAuth, type AuthenticatedRequest } from '../middleware/requireAuth.js';
import { createIpRateLimiter } from '../middleware/rateLimit.js';
import {
  calculateDiscountPreview,
  formatPromoBenefitSummary,
  getPromoCode,
  recordStripePromoRedemption,
  redeemFreeProPromo,
  savePromoStripeCouponId,
  validatePromoForUse,
} from '../db/promos.js';
import { detectCurrencyFromRequest } from '../services/geoCurrency.js';
import { getLicensePublicKeyPem, signEntitlementToken } from '../services/licenseCrypto.js';
import {
  ALL_PRO_FEATURES,
  SUPPORTED_CURRENCIES,
  type LicenseDocument,
  type LicensePlan,
  type LicenseStatus,
  type PromoCodeDocument,
  type SignedEntitlementPayload,
  type SupportedCurrency,
} from '../types.js';

let stripeClient: Stripe | null = null;

function getStripe(): Stripe | null {
  if (!config.stripeSecretKey) return null;
  if (!stripeClient) {
    stripeClient = new Stripe(config.stripeSecretKey);
  }
  return stripeClient;
}

const currencySchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim().toUpperCase() : value),
  z.enum(['USD', 'GBP', 'EUR']),
);

const checkoutSchema = z.object({
  interval: z.enum(['monthly', 'annual', 'founding']).default('annual'),
  currency: currencySchema.optional(),
  email: z.string().email().optional(),
  includeTrial: z.boolean().optional().default(true),
  promoCode: z.string().trim().max(40).optional(),
  deviceId: z.string().min(8).max(128).optional(),
  desktopPort: z.number().int().min(1024).max(65535).optional(),
  cancelPath: z.string().trim().max(120).optional(),
  returnPath: z.string().trim().max(120).optional(),
  uiMode: z.enum(['hosted', 'embedded']).optional().default('hosted'),
});

const validatePromoSchema = z.object({
  code: z.string().trim().min(1, 'Please enter a promo code.').max(40),
  interval: z.enum(['monthly', 'annual', 'founding']).optional().default('annual'),
  currency: currencySchema.optional(),
});

const redeemPromoSchema = z.object({
  code: z.string().trim().min(1, 'Please enter a promo code.').max(40),
  email: z.string().trim().email('Please enter a valid email address.').optional(),
  deviceId: z.string().trim().min(8).max(128).optional(),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
});

const startTrialSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  deviceId: z.string().trim().min(8, 'Missing device identifier.').max(128),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
});

const activateSchema = z.object({
  licenseKey: z.string().trim().min(8).max(64).optional(),
  sessionId: z.string().trim().min(8).max(128).optional(),
  deviceId: z.string().trim().min(8).max(128),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
});

const refreshSchema = z.object({
  licenseKey: z.string().trim().min(8).max(64),
  deviceId: z.string().trim().min(8).max(128),
  deviceName: z.string().trim().max(80).optional().default('Helm Desktop'),
});

const portalSchema = z.object({
  licenseKey: z.string().trim().min(8).max(64).optional(),
  returnPath: z.string().trim().max(120).optional(),
  flow: z.enum(['payment_method_update', 'subscription_update', 'subscription_cancel']).optional(),
});

const changeIntervalSchema = z.object({
  interval: z.enum(['monthly', 'annual']),
});

export interface StripeSubscriptionSummary {
  interval: 'monthly' | 'annual' | null;
  amountCents: number | null;
  currency: SupportedCurrency | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  status: LicenseStatus | null;
  paymentMethod: {
    brand: string;
    last4: string;
    expMonth: number;
    expYear: number;
  } | null;
}

function extractCardSummary(
  pm: string | Stripe.PaymentMethod | null | undefined,
): StripeSubscriptionSummary['paymentMethod'] {
  if (!pm || typeof pm === 'string') return null;
  if (pm.type !== 'card' || !pm.card) return null;
  return {
    brand: pm.card.brand,
    last4: pm.card.last4,
    expMonth: pm.card.exp_month,
    expYear: pm.card.exp_year,
  };
}

export async function getStripeSubscriptionDetails(
  license: LicenseDocument,
): Promise<StripeSubscriptionSummary | null> {
  const stripe = getStripe();
  if (!stripe || !license.stripeSubscriptionId) return null;

  try {
    const sub = await stripe.subscriptions.retrieve(license.stripeSubscriptionId, {
      expand: ['default_payment_method'],
    });
    const item = sub.items.data[0];
    const recurringInterval = item?.price?.recurring?.interval;
    const interval =
      recurringInterval === 'year'
        ? 'annual'
        : recurringInterval === 'month'
          ? 'monthly'
          : null;
    const rawCurrency = (item?.price?.currency ?? '').toUpperCase();
    const currency: SupportedCurrency | null =
      rawCurrency === 'USD' || rawCurrency === 'GBP' || rawCurrency === 'EUR'
        ? rawCurrency
        : null;

    let paymentMethod = extractCardSummary(sub.default_payment_method);
    if (!paymentMethod && license.stripeCustomerId) {
      try {
        const customer = await stripe.customers.retrieve(license.stripeCustomerId, {
          expand: ['invoice_settings.default_payment_method'],
        });
        if (!customer.deleted) {
          paymentMethod = extractCardSummary(customer.invoice_settings?.default_payment_method);
        }
      } catch {
        // Ignore customer lookup failures
      }
    }

    return {
      interval,
      amountCents: typeof item?.price?.unit_amount === 'number' ? item.price.unit_amount : null,
      currency,
      cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
      currentPeriodEnd: getSubscriptionPeriodEndIso(sub),
      trialEndsAt: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
      status: mapStripeSubscriptionStatus(sub.status),
      paymentMethod,
    };
  } catch (err) {
    console.warn('[billing] Could not fetch live Stripe subscription details:', err);
    return null;
  }
}

export async function cancelStripeSubscriptionIfActive(subscriptionId: string | null): Promise<void> {
  const stripe = getStripe();
  if (!stripe || !subscriptionId) return;
  try {
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    if (sub.status !== 'canceled' && sub.status !== 'incomplete_expired') {
      await stripe.subscriptions.cancel(subscriptionId);
    }
  } catch (err) {
    console.warn('[billing] Could not cancel Stripe subscription during account deletion:', err);
  }
}

export function buildSignedEntitlement(doc: LicenseDocument, deviceId: string): {
  token: string;
  payload: SignedEntitlementPayload;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const isEntitled = doc.status === 'active' || doc.status === 'trialing' || doc.status === 'past_due';

  // Cap lease expiration at trial end or time-limited promo end, otherwise 7-day offline lease
  let expSec = nowSec + config.licenseLeaseSeconds;
  if (doc.plan === 'pro_trial' && doc.trialEndsAt) {
    const trialEndSec = Math.floor(new Date(doc.trialEndsAt).getTime() / 1000);
    expSec = Math.min(expSec, Math.max(nowSec, trialEndSec));
  }
  if (doc.promoExpiresAt) {
    const promoEndSec = Math.floor(new Date(doc.promoExpiresAt).getTime() / 1000);
    expSec = Math.min(expSec, Math.max(nowSec, promoEndSec));
  }

  const payload: SignedEntitlementPayload = {
    v: 1,
    jti: randomUUID(),
    sub: doc.email,
    licenseKey: doc.licenseKey,
    plan: isEntitled ? doc.plan : 'free',
    status: doc.status,
    features: isEntitled ? [...ALL_PRO_FEATURES] : [],
    deviceId,
    iat: nowSec,
    exp: expSec,
    currentPeriodEnd: doc.currentPeriodEnd,
    trialEndsAt: doc.trialEndsAt,
  };

  return {
    token: signEntitlementToken(payload),
    payload,
  };
}

function mapStripeSubscriptionStatus(status: Stripe.Subscription.Status): LicenseStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
    case 'unpaid':
      return 'past_due';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    default:
      return 'expired';
  }
}

function inferPlanFromSubscription(sub: Stripe.Subscription): LicensePlan {
  const item = sub.items?.data?.[0];
  const interval = item?.price?.recurring?.interval;
  if (interval === 'year') return 'pro_annual';
  return 'pro_monthly';
}

function getSubscriptionPeriodEndIso(sub: Stripe.Subscription): string | null {
  const itemEnd = sub.items?.data?.[0]?.current_period_end;
  if (typeof itemEnd === 'number' && Number.isFinite(itemEnd)) {
    return new Date(itemEnd * 1000).toISOString();
  }
  // Support older Stripe webhook API versions where current_period_end lived on the Subscription root
  const legacyEnd = (sub as unknown as { current_period_end?: unknown }).current_period_end;
  if (typeof legacyEnd === 'number' && Number.isFinite(legacyEnd)) {
    return new Date(legacyEnd * 1000).toISOString();
  }
  return null;
}

function extractInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const parentSub = invoice.parent?.subscription_details?.subscription;
  if (typeof parentSub === 'string' && parentSub) return parentSub;
  if (parentSub && typeof parentSub === 'object' && 'id' in parentSub && typeof parentSub.id === 'string') {
    return parentSub.id;
  }
  const legacySub = (invoice as unknown as { subscription?: string | { id?: string } | null }).subscription;
  if (typeof legacySub === 'string' && legacySub) return legacySub;
  if (legacySub && typeof legacySub === 'object' && typeof legacySub.id === 'string') {
    return legacySub.id;
  }
  return null;
}

function sanitizeWebhookErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Unknown webhook error';
  const firstLine = raw.split('\n')[0] ?? 'Unknown webhook error';
  return firstLine
    .replace(/\b(?:whsec|sk_live|sk_test|rk_live|rk_test|pk_live|pk_test)_[A-Za-z0-9]+\b/g, '[redacted]')
    .replace(/\bv\d+=[0-9a-fA-F]+\b/g, 'v1=[redacted]');
}

export interface StripeWebhookDependencies {
  getStripe?: () => Stripe | null;
  webhookSecret?: string;
  upsertStripeLicense?: typeof upsertStripeLicense;
  updateUserLicenseLink?: typeof updateUserLicenseLink;
  recordStripePromoRedemption?: typeof recordStripePromoRedemption;
  logger?: Pick<Console, 'error' | 'warn'>;
}

async function resolveStripeCouponForPromo(
  stripe: Stripe,
  promo: PromoCodeDocument,
  currency: SupportedCurrency,
): Promise<string> {
  if (promo.discountType === 'amount') {
    const targetCurrency = promo.amountOffCurrency ?? currency;
    const cached = promo.stripeCouponIds?.[targetCurrency];
    if (cached) return cached;
    if (promo.stripeCouponId && (!promo.amountOffCurrency || promo.amountOffCurrency === currency)) {
      return promo.stripeCouponId;
    }

    const amountOffCents = Math.round((promo.amountOff ?? 0) * 100);
    if (amountOffCents <= 0) {
      throw new LicenseDomainError('invalid_promo_config', 'Promo discount amount is invalid.', 400);
    }

    const coupon = await stripe.coupons.create({
      amount_off: amountOffCents,
      currency: targetCurrency.toLowerCase(),
      duration: promo.duration,
      ...(promo.duration === 'repeating' && promo.durationInMonths
        ? { duration_in_months: promo.durationInMonths }
        : {}),
      name: `${promo.code} (${targetCurrency})`.slice(0, 40),
      metadata: { helmPromoCode: promo.code },
    });

    await savePromoStripeCouponId(promo.code, coupon.id, targetCurrency).catch((err) => {
      console.error('[billing/promo] Failed to cache Stripe coupon ID:', err);
    });
    return coupon.id;
  }

  // Percentage discount
  if (promo.stripeCouponId) return promo.stripeCouponId;

  const percentOff = promo.percentOff ?? 0;
  if (percentOff <= 0 || percentOff > 100) {
    throw new LicenseDomainError('invalid_promo_config', 'Promo discount percentage is invalid.', 400);
  }

  const coupon = await stripe.coupons.create({
    percent_off: percentOff,
    duration: promo.duration,
    ...(promo.duration === 'repeating' && promo.durationInMonths
      ? { duration_in_months: promo.durationInMonths }
      : {}),
    name: promo.code.slice(0, 40),
    metadata: { helmPromoCode: promo.code },
  });

  await savePromoStripeCouponId(promo.code, coupon.id).catch((err) => {
    console.error('[billing/promo] Failed to cache Stripe coupon ID:', err);
  });
  return coupon.id;
}

/**
 * Stripe Webhook handler — MUST be mounted with `express.raw({ type: 'application/json' })`
 * BEFORE `express.json()` so Stripe signature verification inspects the exact raw bytes.
 */
export function createStripeWebhookHandler(
  deps: StripeWebhookDependencies = {},
): express.RequestHandler {
  const resolveStripe = deps.getStripe ?? getStripe;
  const upsertLicense = deps.upsertStripeLicense ?? upsertStripeLicense;
  const linkUserLicense = deps.updateUserLicenseLink ?? updateUserLicenseLink;
  const recordPromoRedemption = deps.recordStripePromoRedemption ?? recordStripePromoRedemption;
  const logger = deps.logger ?? console;

  return async (req: Request, res: Response) => {
    const stripe = resolveStripe();
    const webhookSecret = (deps.webhookSecret ?? config.stripeWebhookSecret).trim();
    if (!stripe || !webhookSecret) {
      res.status(503).json({
        error: 'stripe_not_configured',
        message: 'Stripe webhook secret is not configured on this server.',
      });
      return;
    }

    const sig = req.header('stripe-signature')?.trim();
    if (!sig) {
      res.status(400).json({ error: 'invalid_signature', message: 'Missing Stripe signature.' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'invalid_signature', message: 'Missing raw webhook payload.' });
      return;
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
    } catch (err) {
      // Log only a sanitized summary — never log STRIPE_WEBHOOK_SECRET, raw stripe-signature header, or raw body bytes.
      logger.error(
        `[stripe/webhook] Signature verification failed: ${sanitizeWebhookErrorMessage(err)}`,
      );
      res.status(400).json({ error: 'invalid_signature', message: 'Webhook signature invalid.' });
      return;
    }

    try {
      switch (event.type) {
        case 'checkout.session.completed': {
          const session = event.data.object as Stripe.Checkout.Session;
          const customerId =
            typeof session.customer === 'string' ? session.customer : session.customer?.id ?? '';
          const subscriptionId =
            typeof session.subscription === 'string'
              ? session.subscription
              : session.subscription?.id ?? null;
          if (!customerId && !subscriptionId) {
            break;
          }
          const email =
            session.customer_details?.email ?? session.customer_email ?? 'customer@helmplanner.com';
          const interval = session.metadata?.interval === 'monthly' ? 'pro_monthly' : 'pro_annual';

          let status: LicenseStatus = 'active';
          let currentPeriodEnd: string | null = null;
          let trialEndsAt: string | null = null;
          let plan: LicensePlan = interval;

          if (subscriptionId) {
            const sub = await stripe.subscriptions.retrieve(subscriptionId);
            status = mapStripeSubscriptionStatus(sub.status);
            plan = inferPlanFromSubscription(sub);
            currentPeriodEnd = getSubscriptionPeriodEndIso(sub);
            trialEndsAt = sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null;
          }

          const promoCode = session.metadata?.promoCode || null;
          const userId = session.metadata?.userId || null;

          const createdLicense = await upsertLicense({
            email,
            userId,
            plan,
            status,
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscriptionId,
            stripeCheckoutSessionId: session.id,
            currentPeriodEnd,
            trialEndsAt,
            promoCode,
          });
          if (userId) {
            await linkUserLicense(userId, {
              licenseKey: createdLicense.licenseKey,
              stripeCustomerId: customerId,
            }).catch(() => {});
          }

          if (promoCode) {
            await recordPromoRedemption({
              code: promoCode,
              checkoutSessionId: session.id,
              email,
            }).catch((err) => {
              logger.error(
                `[stripe/webhook] Failed to record promo redemption: ${sanitizeWebhookErrorMessage(err)}`,
              );
            });
          }
          break;
        }

        case 'customer.subscription.created':
        case 'customer.subscription.updated':
        case 'customer.subscription.deleted': {
          const sub = event.data.object as Stripe.Subscription;
          const customerId =
            typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? '';
          let email = '';
          if (customerId) {
            try {
              const customer = await stripe.customers.retrieve(customerId);
              if (!customer.deleted && customer.email) {
                email = customer.email;
              }
            } catch {
              // Non-fatal: existing license record keeps its email
            }
          }

          const userId = sub.metadata?.userId || null;
          const license = await upsertLicense({
            email,
            userId,
            plan: inferPlanFromSubscription(sub),
            status: mapStripeSubscriptionStatus(sub.status),
            stripeCustomerId: customerId,
            stripeSubscriptionId: sub.id,
            stripeCheckoutSessionId: null,
            currentPeriodEnd: getSubscriptionPeriodEndIso(sub),
            trialEndsAt: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
          });
          if (userId && customerId) {
            await linkUserLicense(userId, {
              licenseKey: license.licenseKey,
              stripeCustomerId: customerId,
            }).catch(() => {});
          }
          break;
        }

        case 'invoice.payment_failed': {
          const invoice = event.data.object as Stripe.Invoice;
          const customerId =
            typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id ?? '';
          const subscriptionId = extractInvoiceSubscriptionId(invoice);
          if (customerId) {
            await upsertLicense({
              email: invoice.customer_email ?? '',
              status: 'past_due',
              stripeCustomerId: customerId,
              stripeSubscriptionId: subscriptionId,
              stripeCheckoutSessionId: null,
            });
          }
          break;
        }

        default:
          // Valid, signature-verified Stripe event types that Helm does not act on
          // (e.g. payout.paid, charge.succeeded) must return HTTP 200 to avoid retry storms.
          break;
      }

      res.status(200).json({ received: true });
    } catch (err) {
      logger.error(
        `[stripe/webhook] Handler failed for ${event.type} (${event.id}): ${sanitizeWebhookErrorMessage(err)}`,
      );
      res.status(500).json({ error: 'webhook_handler_failed' });
    }
  };
}

export interface BillingApiDependencies {
  stripeClient?: Stripe | null;
  optionalAuthMiddleware?: typeof optionalAuth;
  getLicenseByUserId?: typeof getLicenseByUserId;
  getLicenseByEmail?: typeof getLicenseByEmail;
  getLicenseByKey?: typeof getLicenseByKey;
}

export function createBillingApiRouter(
  cfg: AppConfig = config,
  deps: BillingApiDependencies = {},
): Router {
  const router = Router();
  const resolveStripe = (): Stripe | null =>
    deps.stripeClient !== undefined ? deps.stripeClient : getStripe();
  const optionalAuthMw = deps.optionalAuthMiddleware ?? optionalAuth;
  const lookupLicenseByUserId = deps.getLicenseByUserId ?? getLicenseByUserId;
  const lookupLicenseByEmail = deps.getLicenseByEmail ?? getLicenseByEmail;
  const lookupLicenseByKey = deps.getLicenseByKey ?? getLicenseByKey;
  const licenseEndpointLimiter = createIpRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
  });

  // Public Ed25519 key for desktop verification pinning
  router.get('/license/public-key', (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(200).json({
        algorithm: 'Ed25519',
        publicKeyPem: getLicensePublicKeyPem(),
      });
    } catch (err) {
      console.error('[license/public-key] Error:', err);
      res.status(500).json({ error: 'key_unavailable', message: 'License key unavailable.' });
    }
  });

  // Public multi-currency pricing catalog (USD, GBP, EUR — monthly, annual & founding) with geo detection
  router.get('/billing/pricing', (req: Request, res: Response) => {
    const detected = detectCurrencyFromRequest(req, cfg.defaultCurrency);
    const currencies = Object.fromEntries(
      SUPPORTED_CURRENCIES.map((code: SupportedCurrency) => {
        const entry = cfg.pricing[code];
        const annualMonthly = Math.round((entry.annual / 12) * 100) / 100;
        const foundingMonthly = Math.round((entry.foundingAnnual / 12) * 100) / 100;
        const yearlyAtMonthlyRate = entry.monthly * 12;
        const savePercent =
          yearlyAtMonthlyRate > 0
            ? Math.max(0, Math.round((1 - entry.annual / yearlyAtMonthlyRate) * 100))
            : 0;
        const monthlyMarkupPercent =
          annualMonthly > 0
            ? Math.max(0, Math.round(((entry.monthly - annualMonthly) / annualMonthly) * 1000) / 10)
            : 0;

        return [
          code,
          {
            code: entry.code,
            symbol: entry.symbol,
            monthly: entry.monthly,
            annual: entry.annual,
            annualMonthly,
            foundingAnnual: entry.foundingAnnual,
            foundingMonthly,
            vatIncluded: entry.vatIncluded,
            savePercent,
            monthlyMarkupPercent,
            checkoutConfigured: {
              monthly: Boolean(entry.stripePriceIds.monthly),
              annual: Boolean(entry.stripePriceIds.annual),
              founding: Boolean(entry.stripePriceIds.founding),
            },
          },
        ];
      }),
    );

    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({
      defaultCurrency: cfg.defaultCurrency,
      detectedCurrency: detected.currency,
      detectedCountry: detected.country,
      detectionSource: detected.source,
      trialDays: cfg.trialDays,
      trialRequiresCard: false,
      maxDevices: cfg.maxDevicesPerLicense,
      foundingOfferEnabled: cfg.foundingOfferEnabled,
      foundingMemberCap: cfg.foundingMemberCap,
      stripePublishableKey: cfg.stripePublishableKey || null,
      currencies,
    });
  });

  // Validate a promo code and return its reward details & discounted price preview
  router.post('/billing/promo/validate', async (req: Request, res: Response) => {
    const parsed = validatePromoSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Please enter a valid promo code.',
      });
      return;
    }

    try {
      const { code, interval: rawInterval, currency: requestedCurrency } = parsed.data;
      const interval = rawInterval === 'founding' ? 'annual' : rawInterval;
      const currency: SupportedCurrency =
        requestedCurrency ?? detectCurrencyFromRequest(req, config.defaultCurrency).currency;
      const promo = await getPromoCode(code);
      const validPromo = validatePromoForUse(promo, { interval, currency });
      const tier = config.pricing[currency];
      const preview = calculateDiscountPreview(validPromo, tier, interval);

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        valid: true,
        code: validPromo.code,
        kind: validPromo.kind,
        duration: validPromo.duration,
        durationInMonths: validPromo.durationInMonths,
        description: validPromo.description,
        summary: formatPromoBenefitSummary(validPromo, tier.symbol),
        requiresCard: validPromo.kind !== 'free_pro',
        discountType: validPromo.discountType,
        percentOff: validPromo.percentOff,
        amountOff: validPromo.amountOff,
        amountOffCurrency: validPromo.amountOffCurrency,
        applicableIntervals: validPromo.applicableIntervals,
        skipTrial: validPromo.skipTrial,
        freeDurationUnit: validPromo.freeDurationUnit,
        freeDurationCount: validPromo.freeDurationCount,
        preview,
      });
    } catch (err) {
      if (err instanceof LicenseDomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[billing/promo/validate] Error:', err);
      res.status(500).json({
        error: 'server_error',
        message: 'Could not validate promo code right now. Please try again.',
      });
    }
  });

  // Redeem a no-card-required free Pro promo code (web account or desktop app)
  router.post('/billing/promo/redeem', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = redeemPromoSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid promo redemption request.',
      });
      return;
    }

    const authUser = req.authUser;
    const targetEmail = authUser?.email || parsed.data.email;
    if (!targetEmail) {
      res.status(400).json({
        error: 'missing_email',
        message: 'Please sign in to your Helm account to redeem this promo code.',
      });
      return;
    }

    try {
      const { license, promo } = await redeemFreeProPromo({
        code: parsed.data.code,
        email: targetEmail,
        userId: authUser?.uid ?? null,
        deviceId: parsed.data.deviceId,
        deviceName: parsed.data.deviceName,
      });

      if (authUser) {
        await updateUserLicenseLink(authUser.uid, {
          licenseKey: license.licenseKey,
        }).catch(() => {});
      }

      const summary = formatPromoBenefitSummary(promo);

      res.setHeader('Cache-Control', 'no-store');
      if (parsed.data.deviceId) {
        const { token, payload } = buildSignedEntitlement(license, parsed.data.deviceId);
        res.status(200).json({
          email: license.email,
          plan: license.plan,
          status: license.status,
          promoCode: promo.code,
          promoExpiresAt: license.promoExpiresAt ?? null,
          currentPeriodEnd: license.currentPeriodEnd,
          summary,
          entitlementToken: token,
          entitlement: payload,
          serverTime: Math.floor(Date.now() / 1000),
        });
        return;
      }

      res.status(200).json({
        email: license.email,
        plan: license.plan,
        status: license.status,
        promoCode: promo.code,
        promoExpiresAt: license.promoExpiresAt ?? null,
        currentPeriodEnd: license.currentPeriodEnd,
        summary,
        linkedToAccount: Boolean(authUser),
      });
    } catch (err) {
      if (err instanceof LicenseDomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[billing/promo/redeem] Error:', err);
      res.status(500).json({
        error: 'server_error',
        message: 'Failed to redeem promo code. Please try again.',
      });
    }
  });

  // Create Stripe Checkout Session for Helm Pro (Monthly, Annual, or Founding Member — USD / GBP / EUR)
  router.post('/billing/checkout', optionalAuthMw, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = checkoutSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid checkout request.',
      });
      return;
    }

    const stripe = resolveStripe();
    const {
      interval,
      currency: requestedCurrency,
      email,
      includeTrial,
      promoCode: rawPromoCode,
      deviceId,
      desktopPort,
      cancelPath,
      returnPath,
      uiMode,
    } = parsed.data;

    const isFounding = interval === 'founding';
    const billingInterval = isFounding ? 'annual' : interval;

    if (isFounding && !cfg.foundingOfferEnabled) {
      res.status(410).json({
        error: 'founding_offer_ended',
        message: 'The Founding Member launch offer is no longer available.',
      });
      return;
    }

    let currency: SupportedCurrency;
    if (requestedCurrency) {
      currency = requestedCurrency;
    } else {
      const detected = detectCurrencyFromRequest(req, cfg.defaultCurrency);
      currency = cfg.pricing[detected.currency].stripePriceIds[interval]
        ? detected.currency
        : cfg.defaultCurrency;
    }

    const priceId = cfg.pricing[currency].stripePriceIds[interval];

    if (!stripe || !priceId) {
      const envVarName = `STRIPE_PRICE_PRO_${currency}_${interval.toUpperCase()}`;
      res.status(503).json({
        error: 'stripe_not_configured',
        message: `Stripe checkout for ${currency} (${interval}) is not configured yet on this environment. Set STRIPE_SECRET_KEY and ${envVarName} in .env.`,
      });
      return;
    }

    let appliedPromo: PromoCodeDocument | null = null;
    let stripeCouponId: string | null = null;

    if (rawPromoCode && rawPromoCode.trim()) {
      try {
        const promo = await getPromoCode(rawPromoCode);
        appliedPromo = validatePromoForUse(promo, { interval: billingInterval, currency });
        if (appliedPromo.kind === 'free_pro') {
          res.status(400).json({
            error: 'promo_no_card_required',
            message:
              'This promo code gives you Helm Pro for free with no credit card required. Redeem it directly with your email.',
          });
          return;
        }
        stripeCouponId = await resolveStripeCouponForPromo(stripe, appliedPromo, currency);
      } catch (err) {
        if (err instanceof LicenseDomainError) {
          res.status(err.statusCode).json({ error: err.code, message: err.message });
          return;
        }
        console.error('[billing/checkout] Promo validation error:', err);
        res.status(500).json({
          error: 'promo_apply_failed',
          message: 'Could not apply promo code to Stripe Checkout. Please try again.',
        });
        return;
      }
    }

    try {
      const origin = cfg.appBaseUrl || `${req.protocol}://${req.get('host')}`;
      const safeReturnPath =
        returnPath && returnPath.startsWith('/') && !returnPath.startsWith('//')
          ? returnPath
          : '/billing';
      const successUrl = new URL(`${origin}${safeReturnPath}`);
      successUrl.searchParams.set('session_id', '{CHECKOUT_SESSION_ID}');
      if (desktopPort) {
        successUrl.searchParams.set('desktop_port', String(desktopPort));
      }

      const effectiveIncludeTrial = appliedPromo?.skipTrial ? false : includeTrial;
      const authUser = req.authUser;
      const checkoutEmail = authUser?.email || email;
      const checkoutUserId = authUser?.uid;

      let existingStripeCustomerId: string | null = null;
      if (authUser) {
        const existingLicense =
          (await lookupLicenseByUserId(authUser.uid)) ??
          (await lookupLicenseByEmail(authUser.email));
        if (existingLicense?.stripeCustomerId) {
          existingStripeCustomerId = existingLicense.stripeCustomerId;
        }
      }

      const safeCancelPath =
        cancelPath && cancelPath.startsWith('/') && !cancelPath.startsWith('//')
          ? cancelPath
          : '/billing';
      const cancelUrl = new URL(`${origin}${safeCancelPath}`);
      cancelUrl.searchParams.set('checkout', 'canceled');

      const useEmbedded = uiMode === 'embedded' && Boolean(cfg.stripePublishableKey);
      const formattedReturnUrl = successUrl
        .toString()
        .replace('%7BCHECKOUT_SESSION_ID%7D', '{CHECKOUT_SESSION_ID}');

      const baseSessionParams: Stripe.Checkout.SessionCreateParams = {
        mode: 'subscription',
        line_items: [{ price: priceId, quantity: 1 }],
        // Zero-trap 30-day trial: never require a credit card up front when starting a free trial;
        // if no payment method is added before day 30, Stripe cleanly cancels so the user reverts to Helm Free.
        ...(effectiveIncludeTrial ? { payment_method_collection: 'if_required' } : {}),
        ...(stripeCouponId
          ? { discounts: [{ coupon: stripeCouponId }] }
          : { allow_promotion_codes: true }),
        ...(existingStripeCustomerId
          ? { customer: existingStripeCustomerId }
          : checkoutEmail
            ? { customer_email: checkoutEmail }
            : {}),
        subscription_data: {
          ...(effectiveIncludeTrial
            ? {
                trial_period_days: cfg.trialDays,
                trial_settings: {
                  end_behavior: {
                    missing_payment_method: 'cancel',
                  },
                },
              }
            : {}),
          metadata: {
            interval: billingInterval,
            ...(isFounding ? { foundingMember: 'true' } : {}),
            currency,
            ...(checkoutUserId ? { userId: checkoutUserId } : {}),
            ...(appliedPromo ? { promoCode: appliedPromo.code } : {}),
            ...(deviceId ? { deviceId } : {}),
          },
        },
        metadata: {
          interval: billingInterval,
          ...(isFounding ? { foundingMember: 'true' } : {}),
          currency,
          ...(checkoutUserId ? { userId: checkoutUserId } : {}),
          ...(appliedPromo ? { promoCode: appliedPromo.code } : {}),
          ...(deviceId ? { deviceId } : {}),
        },
      };

      const session = useEmbedded
        ? await stripe.checkout.sessions.create({
            ...baseSessionParams,
            ui_mode: 'embedded',
            return_url: formattedReturnUrl,
          })
        : await stripe.checkout.sessions.create({
            ...baseSessionParams,
            success_url: formattedReturnUrl,
            cancel_url: cancelUrl.toString(),
          });

      res.status(200).json({
        sessionId: session.id,
        url: session.url ?? null,
        clientSecret: session.client_secret ?? null,
        uiMode: useEmbedded ? 'embedded' : 'hosted',
      });
    } catch (err) {
      console.error('[billing/checkout] Stripe error:', err);
      res.status(500).json({
        error: 'checkout_failed',
        message: 'Could not start Stripe Checkout session. Please try again.',
      });
    }
  });

  // Lookup Checkout Session status/summary (used by /billing/success page; never returns raw license key)
  router.get('/billing/session/:sessionId', licenseEndpointLimiter, async (req: Request, res: Response) => {
    const rawSessionId = req.params['sessionId'];
    const sessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : '';
    if (!sessionId) {
      res.status(400).json({ error: 'invalid_request', message: 'Missing session ID.' });
      return;
    }

    try {
      let license = await getLicenseByCheckoutSessionId(sessionId);

      // If webhook hasn't landed yet, verify directly with Stripe API so UX is instant
      if (!license) {
        const stripe = getStripe();
        if (stripe) {
          const session = await stripe.checkout.sessions.retrieve(sessionId, {
            expand: ['subscription'],
          });
          if (session.status === 'complete' && session.customer) {
            const customerId =
              typeof session.customer === 'string' ? session.customer : session.customer.id;
            const sub =
              typeof session.subscription === 'object' && session.subscription
                ? session.subscription
                : null;
            const promoCode = session.metadata?.promoCode || null;
            const userId = session.metadata?.userId || null;
            const sessionEmail = session.customer_details?.email ?? session.customer_email ?? '';
            license = await upsertStripeLicense({
              email: sessionEmail,
              userId,
              plan: sub ? inferPlanFromSubscription(sub) : 'pro_annual',
              status: sub ? mapStripeSubscriptionStatus(sub.status) : 'active',
              stripeCustomerId: customerId,
              stripeSubscriptionId: sub?.id ?? null,
              stripeCheckoutSessionId: session.id,
              currentPeriodEnd: sub ? getSubscriptionPeriodEndIso(sub) : null,
              trialEndsAt: sub?.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
              promoCode,
            });
            if (userId) {
              await updateUserLicenseLink(userId, {
                licenseKey: license.licenseKey,
                stripeCustomerId: customerId,
              }).catch(() => {});
            }
            if (promoCode) {
              await recordStripePromoRedemption({
                code: promoCode,
                checkoutSessionId: session.id,
                email: sessionEmail,
              }).catch((err) => {
                console.error('[billing/session] Failed to record promo redemption:', err);
              });
            }
          }
        }
      }

      if (!license) {
        res.status(404).json({
          error: 'session_pending',
          message: 'Your subscription is being finalized. Please refresh in a moment.',
        });
        return;
      }

      const tail = license.licenseKey.trim().slice(-4);
      const maskedLicenseKey = tail ? `HELM-••••-${tail}` : '••••';
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        maskedLicenseKey,
        email: license.email,
        plan: license.plan,
        status: license.status,
        trialEndsAt: license.trialEndsAt,
        currentPeriodEnd: license.currentPeriodEnd,
      });
    } catch (err) {
      console.error('[billing/session] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to look up checkout session.' });
    }
  });

  // Create Stripe Billing Portal session (authenticated user OR legacy licenseKey)
  router.post('/billing/portal', optionalAuthMw, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = portalSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid billing portal request.' });
      return;
    }

    const stripe = resolveStripe();
    if (!stripe) {
      res.status(503).json({
        error: 'stripe_not_configured',
        message: 'Stripe billing portal is not configured on this server.',
      });
      return;
    }

    try {
      let license: LicenseDocument | null = null;
      if (req.authUser) {
        license =
          (await lookupLicenseByUserId(req.authUser.uid)) ??
          (await lookupLicenseByEmail(req.authUser.email));
      }
      if (!license && parsed.data.licenseKey) {
        license = await lookupLicenseByKey(parsed.data.licenseKey);
      }
      if (!license || !license.stripeCustomerId) {
        res.status(404).json({
          error: 'customer_not_found',
          message: 'No Stripe billing profile is attached to this account yet.',
        });
        return;
      }

      const origin = cfg.appBaseUrl || `${req.protocol}://${req.get('host')}`;
      const rawReturnPath = parsed.data.returnPath;
      const safeReturnPath =
        rawReturnPath && rawReturnPath.startsWith('/') && !rawReturnPath.startsWith('//')
          ? rawReturnPath
          : '/login';
      const returnUrl = `${origin}${safeReturnPath}`;

      let portalSession: Stripe.BillingPortal.Session;
      if (parsed.data.flow === 'payment_method_update') {
        try {
          portalSession = await stripe.billingPortal.sessions.create({
            customer: license.stripeCustomerId,
            return_url: returnUrl,
            flow_data: {
              type: 'payment_method_update',
              after_completion: {
                type: 'redirect',
                redirect: { return_url: returnUrl },
              },
            },
          });
        } catch {
          portalSession = await stripe.billingPortal.sessions.create({
            customer: license.stripeCustomerId,
            return_url: returnUrl,
          });
        }
      } else if (parsed.data.flow === 'subscription_update' && license.stripeSubscriptionId) {
        try {
          portalSession = await stripe.billingPortal.sessions.create({
            customer: license.stripeCustomerId,
            return_url: returnUrl,
            flow_data: {
              type: 'subscription_update',
              subscription_update: {
                subscription: license.stripeSubscriptionId,
              },
              after_completion: {
                type: 'redirect',
                redirect: { return_url: returnUrl },
              },
            },
          });
        } catch {
          portalSession = await stripe.billingPortal.sessions.create({
            customer: license.stripeCustomerId,
            return_url: returnUrl,
          });
        }
      } else if (parsed.data.flow === 'subscription_cancel' && license.stripeSubscriptionId) {
        // Direct 1-click cancellation deep-link with zero retention loops
        try {
          portalSession = await stripe.billingPortal.sessions.create({
            customer: license.stripeCustomerId,
            return_url: returnUrl,
            flow_data: {
              type: 'subscription_cancel',
              subscription_cancel: {
                subscription: license.stripeSubscriptionId,
              },
              after_completion: {
                type: 'redirect',
                redirect: { return_url: returnUrl },
              },
            },
          });
        } catch {
          portalSession = await stripe.billingPortal.sessions.create({
            customer: license.stripeCustomerId,
            return_url: returnUrl,
          });
        }
      } else {
        portalSession = await stripe.billingPortal.sessions.create({
          customer: license.stripeCustomerId,
          return_url: returnUrl,
        });
      }

      res.status(200).json({ url: portalSession.url });
    } catch (err) {
      console.error('[billing/portal] Error:', err);
      res.status(500).json({ error: 'portal_failed', message: 'Could not open billing portal.' });
    }
  });

  // Switch active Stripe subscription billing interval (monthly <-> annual) directly
  router.post(
    '/billing/subscription/interval',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = changeIntervalSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'invalid_request', message: 'Choose monthly or annual billing.' });
        return;
      }

      const stripe = getStripe();
      if (!stripe) {
        res.status(503).json({
          error: 'stripe_not_configured',
          message: 'Stripe billing is not configured on this server.',
        });
        return;
      }

      const user = req.authUser!;
      try {
        const license =
          (await getLicenseByUserId(user.uid)) ?? (await getLicenseByEmail(user.email));
        if (!license || !license.stripeSubscriptionId || !license.stripeCustomerId) {
          res.status(404).json({
            error: 'subscription_not_found',
            message: 'No active Stripe subscription was found for this account.',
          });
          return;
        }

        const sub = await stripe.subscriptions.retrieve(license.stripeSubscriptionId);
        if (sub.status !== 'active' && sub.status !== 'trialing' && sub.status !== 'past_due') {
          res.status(409).json({
            error: 'subscription_inactive',
            message: 'Your subscription is not active. Start a new subscription to upgrade.',
          });
          return;
        }

        const item = sub.items.data[0];
        if (!item) {
          res.status(500).json({
            error: 'subscription_item_missing',
            message: 'Could not find subscription item to update.',
          });
          return;
        }

        const rawCurrency = (item.price?.currency ?? '').toUpperCase();
        const currency: SupportedCurrency =
          rawCurrency === 'GBP' || rawCurrency === 'EUR' || rawCurrency === 'USD'
            ? rawCurrency
            : config.defaultCurrency;
        const targetInterval = parsed.data.interval;
        const targetPriceId = config.pricing[currency].stripePriceIds[targetInterval];

        if (!targetPriceId) {
          res.status(503).json({
            error: 'price_not_configured',
            message: `Stripe price for ${currency} (${targetInterval}) is not configured.`,
          });
          return;
        }

        const updatedSub =
          item.price?.id === targetPriceId
            ? sub
            : await stripe.subscriptions.update(sub.id, {
                items: [{ id: item.id, price: targetPriceId }],
                proration_behavior: 'create_prorations',
                cancel_at_period_end: false,
              });

        const updatedLicense = await upsertStripeLicense({
          email: user.email,
          userId: user.uid,
          plan: inferPlanFromSubscription(updatedSub),
          status: mapStripeSubscriptionStatus(updatedSub.status),
          stripeCustomerId: license.stripeCustomerId,
          stripeSubscriptionId: updatedSub.id,
          stripeCheckoutSessionId: license.stripeCheckoutSessionId,
          currentPeriodEnd: getSubscriptionPeriodEndIso(updatedSub),
          trialEndsAt: updatedSub.trial_end
            ? new Date(updatedSub.trial_end * 1000).toISOString()
            : null,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          plan: updatedLicense.plan,
          status: updatedLicense.status,
          interval: targetInterval,
          currentPeriodEnd: updatedLicense.currentPeriodEnd,
          trialEndsAt: updatedLicense.trialEndsAt,
        });
      } catch (err) {
        console.error('[billing/subscription/interval] Error:', err);
        res.status(500).json({
          error: 'interval_update_failed',
          message: 'Could not change your billing cycle right now. Please try again.',
        });
      }
    },
  );

  // Start server-tracked 30-day Pro trial (no credit card required, anti-abuse device + email bound)
  router.post('/license/start-trial', licenseEndpointLimiter, async (req: Request, res: Response) => {
    const parsed = startTrialSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid trial request.',
      });
      return;
    }

    try {
      const doc = await startServerTrial(parsed.data);
      const { token, payload } = buildSignedEntitlement(doc, parsed.data.deviceId);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        entitlementToken: token,
        licenseKey: doc.licenseKey,
        entitlement: payload,
        serverTime: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      if (err instanceof LicenseDomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[license/start-trial] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to start 30-day trial.' });
    }
  });

  // Activate a license key (or Stripe checkout sessionId) on a desktop device
  router.post('/license/activate', licenseEndpointLimiter, optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = activateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid activation request.',
      });
      return;
    }

    try {
      let licenseKey = parsed.data.licenseKey;
      if (!licenseKey && parsed.data.sessionId) {
        const bySession = await getLicenseByCheckoutSessionId(parsed.data.sessionId);
        licenseKey = bySession?.licenseKey;
      }

      if (!licenseKey) {
        res.status(400).json({
          error: 'missing_license_key',
          message: 'Provide a valid Helm license key or completed checkout session ID.',
        });
        return;
      }

      const doc = await activateLicenseDevice({
        licenseKey,
        deviceId: parsed.data.deviceId,
        deviceName: parsed.data.deviceName,
      });

      if (req.authUser && !doc.userId) {
        await linkLicenseToUser(doc.licenseKey, req.authUser.uid).catch(() => {});
        await updateUserLicenseLink(req.authUser.uid, {
          licenseKey: doc.licenseKey,
          stripeCustomerId: doc.stripeCustomerId,
        }).catch(() => {});
      }

      const { token, payload } = buildSignedEntitlement(doc, parsed.data.deviceId);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        entitlementToken: token,
        licenseKey: doc.licenseKey,
        entitlement: payload,
        serverTime: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      if (err instanceof LicenseDomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[license/activate] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to activate license.' });
    }
  });

  // Refresh a desktop device's short-lived Ed25519 entitlement lease
  router.post('/license/refresh', licenseEndpointLimiter, async (req: Request, res: Response) => {
    const parsed = refreshSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_request',
        message: parsed.error.issues[0]?.message ?? 'Invalid refresh request.',
      });
      return;
    }

    try {
      const doc = await activateLicenseDevice({
        licenseKey: parsed.data.licenseKey,
        deviceId: parsed.data.deviceId,
        deviceName: parsed.data.deviceName,
      });
      const { token, payload } = buildSignedEntitlement(doc, parsed.data.deviceId);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        entitlementToken: token,
        entitlement: payload,
        serverTime: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      if (err instanceof LicenseDomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[license/refresh] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to refresh license.' });
    }
  });

  // Deactivate a device seat so the user can move Helm Pro to a new computer
  router.post('/license/deactivate', licenseEndpointLimiter, async (req: Request, res: Response) => {
    const parsed = refreshSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', message: 'Invalid deactivation request.' });
      return;
    }

    try {
      const removed = await deactivateLicenseDevice(parsed.data.licenseKey, parsed.data.deviceId);
      res.status(200).json({ deactivated: removed });
    } catch (err) {
      console.error('[license/deactivate] Error:', err);
      res.status(500).json({ error: 'server_error', message: 'Failed to deactivate device.' });
    }
  });

  return router;
}
