import { config } from '../config.js';
import { getFirestore } from './firestore.js';
import { LICENSES_COLLECTION, LicenseDomainError } from './licenses.js';
import { generateLicenseKey, hashIdentifier } from '../services/licenseCrypto.js';
import type {
  BillingInterval,
  CurrencyPricingConfig,
  FreeProDurationUnit,
  LicenseDocument,
  LicensePlan,
  PromoCodeData,
  PromoCodeDocument,
  PromoDiscountType,
  PromoDuration,
  PromoCodeKind,
  PromoPricingPreview,
  SupportedCurrency,
} from '../types.js';

export const PROMO_CODES_COLLECTION = 'promo_codes';
export const PROMO_REDEMPTIONS_COLLECTION = 'promo_redemptions';

export const PROMO_CODE_PATTERN = /^[A-Z0-9_-]{3,40}$/;

export function normalizePromoCode(raw: string): string {
  return raw.trim().toUpperCase();
}

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function addCalendarDuration(
  base: Date,
  unit: FreeProDurationUnit,
  count: number,
): Date {
  const safeCount = Math.max(1, Math.floor(count));
  const result = new Date(base.getTime());

  if (unit === 'days') {
    result.setUTCDate(result.getUTCDate() + safeCount);
    return result;
  }

  if (unit === 'month') {
    const day = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() + safeCount);
    const maxDay = new Date(
      Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
    ).getUTCDate();
    result.setUTCDate(Math.min(day, maxDay));
    return result;
  }

  // unit === 'year'
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCFullYear(result.getUTCFullYear() + safeCount);
  const maxDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, maxDay));
  return result;
}

function normalizePromoDoc(
  code: string,
  data: Record<string, unknown>,
): PromoCodeDocument {
  const kind: PromoCodeKind = data.kind === 'free_pro' ? 'free_pro' : 'discount';
  const duration: PromoDuration =
    data.duration === 'forever'
      ? 'forever'
      : data.duration === 'repeating' && kind === 'discount'
        ? 'repeating'
        : 'once';

  const discountType: PromoDiscountType | null =
    kind === 'discount'
      ? data.discountType === 'amount'
        ? 'amount'
        : 'percent'
      : null;

  const rawIntervals = Array.isArray(data.applicableIntervals)
    ? data.applicableIntervals.filter(
        (v): v is BillingInterval => v === 'monthly' || v === 'annual',
      )
    : [];
  const applicableIntervals: BillingInterval[] =
    rawIntervals.length > 0 ? rawIntervals : ['monthly', 'annual'];

  const freeDurationUnit: FreeProDurationUnit | null =
    kind === 'free_pro' && duration === 'once'
      ? data.freeDurationUnit === 'year' || data.freeDurationUnit === 'days'
        ? data.freeDurationUnit
        : 'month'
      : null;

  const amountOffCurrency: SupportedCurrency | null =
    data.amountOffCurrency === 'USD' ||
    data.amountOffCurrency === 'GBP' ||
    data.amountOffCurrency === 'EUR'
      ? data.amountOffCurrency
      : null;

  const stripeCouponIds: Partial<Record<SupportedCurrency, string>> = {};
  if (
    data.stripeCouponIds &&
    typeof data.stripeCouponIds === 'object' &&
    !Array.isArray(data.stripeCouponIds)
  ) {
    for (const [k, v] of Object.entries(data.stripeCouponIds as Record<string, unknown>)) {
      if ((k === 'USD' || k === 'GBP' || k === 'EUR') && typeof v === 'string' && v.trim()) {
        stripeCouponIds[k] = v.trim();
      }
    }
  }

  return {
    code,
    description: typeof data.description === 'string' ? data.description : '',
    kind,
    duration,
    durationInMonths:
      duration === 'repeating' && typeof data.durationInMonths === 'number' && data.durationInMonths > 0
        ? Math.floor(data.durationInMonths)
        : null,
    discountType,
    percentOff:
      discountType === 'percent' && typeof data.percentOff === 'number' && data.percentOff > 0
        ? roundMoney(data.percentOff)
        : null,
    amountOff:
      discountType === 'amount' && typeof data.amountOff === 'number' && data.amountOff > 0
        ? roundMoney(data.amountOff)
        : null,
    amountOffCurrency,
    applicableIntervals,
    skipTrial: Boolean(data.skipTrial),
    stripeCouponId:
      typeof data.stripeCouponId === 'string' && data.stripeCouponId.trim()
        ? data.stripeCouponId.trim()
        : null,
    stripeCouponIds,
    freeDurationUnit,
    freeDurationCount:
      kind === 'free_pro' && duration === 'once'
        ? typeof data.freeDurationCount === 'number' && data.freeDurationCount > 0
          ? Math.floor(data.freeDurationCount)
          : 1
        : null,
    maxRedemptions:
      typeof data.maxRedemptions === 'number' && data.maxRedemptions > 0
        ? Math.floor(data.maxRedemptions)
        : null,
    redemptionCount:
      typeof data.redemptionCount === 'number' && data.redemptionCount >= 0
        ? Math.floor(data.redemptionCount)
        : 0,
    expiresAt:
      typeof data.expiresAt === 'string' && data.expiresAt.trim()
        ? data.expiresAt.trim()
        : null,
    enabled: Boolean(data.enabled),
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : new Date().toISOString(),
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
  };
}

export function formatPromoBenefitSummary(
  promo: PromoCodeDocument,
  currencySymbol?: string,
): string {
  if (promo.kind === 'free_pro') {
    if (promo.duration === 'forever') {
      return 'Free Helm Pro forever — no credit card required';
    }
    const count = promo.freeDurationCount ?? 1;
    const unit = promo.freeDurationUnit ?? 'month';
    const unitLabel =
      unit === 'days'
        ? count === 1
          ? 'day'
          : 'days'
        : count === 1
          ? unit
          : `${unit}s`;
    return `Free Helm Pro for ${count} ${unitLabel} — no credit card required`;
  }

  const symbol =
    currencySymbol ??
    (promo.amountOffCurrency ? config.pricing[promo.amountOffCurrency].symbol : '$');

  const valueText =
    promo.discountType === 'amount' && promo.amountOff
      ? `${symbol}${Number.isInteger(promo.amountOff) ? promo.amountOff : promo.amountOff.toFixed(2)} off`
      : `${promo.percentOff ?? 0}% off`;

  if (promo.duration === 'forever') {
    return `${valueText} forever`;
  }
  if (promo.duration === 'repeating' && promo.durationInMonths) {
    return `${valueText} for ${promo.durationInMonths} month${promo.durationInMonths === 1 ? '' : 's'}`;
  }

  if (promo.applicableIntervals.length === 1) {
    return promo.applicableIntervals[0] === 'annual'
      ? `${valueText} your first year`
      : `${valueText} your first month`;
  }
  return `${valueText} your first billing period`;
}

export function validatePromoForUse(
  promo: PromoCodeDocument | null,
  options?: {
    interval?: BillingInterval;
    currency?: SupportedCurrency;
    nowMs?: number;
  },
): PromoCodeDocument {
  if (!promo) {
    throw new LicenseDomainError('promo_not_found', 'Promo code not found.', 404);
  }

  if (!promo.enabled) {
    throw new LicenseDomainError('promo_inactive', 'This promo code is no longer active.', 410);
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (promo.expiresAt) {
    const expMs = new Date(promo.expiresAt).getTime();
    if (Number.isFinite(expMs) && expMs < nowMs) {
      throw new LicenseDomainError('promo_expired', 'This promo code has expired.', 410);
    }
  }

  if (promo.maxRedemptions !== null && promo.redemptionCount >= promo.maxRedemptions) {
    throw new LicenseDomainError(
      'promo_exhausted',
      'This promo code has reached its redemption limit.',
      409,
    );
  }

  if (promo.kind === 'discount') {
    if (
      options?.interval &&
      promo.applicableIntervals.length > 0 &&
      !promo.applicableIntervals.includes(options.interval)
    ) {
      const only = promo.applicableIntervals[0] === 'annual' ? 'Annual' : 'Monthly';
      throw new LicenseDomainError(
        'promo_interval_mismatch',
        `This promo code only applies to ${only} billing. Switch to ${only} to use it.`,
        400,
      );
    }

    if (
      promo.discountType === 'amount' &&
      promo.amountOffCurrency &&
      options?.currency &&
      promo.amountOffCurrency !== options.currency
    ) {
      throw new LicenseDomainError(
        'promo_currency_mismatch',
        `This promo code is only valid for ${promo.amountOffCurrency} pricing.`,
        400,
      );
    }
  }

  return promo;
}

export function calculateDiscountPreview(
  promo: PromoCodeDocument,
  tier: CurrencyPricingConfig,
  interval: BillingInterval,
): PromoPricingPreview {
  const originalTotal = interval === 'annual' ? tier.annual : tier.monthly;
  let discountedTotal = originalTotal;

  if (promo.kind === 'free_pro') {
    discountedTotal = 0;
  } else if (promo.discountType === 'percent' && promo.percentOff) {
    discountedTotal = Math.max(0, roundMoney(originalTotal * (1 - promo.percentOff / 100)));
  } else if (promo.discountType === 'amount' && promo.amountOff) {
    discountedTotal = Math.max(0, roundMoney(originalTotal - promo.amountOff));
  }

  const savingsAmount = roundMoney(Math.max(0, originalTotal - discountedTotal));
  const originalMonthlyEquivalent =
    interval === 'annual' ? roundMoney(originalTotal / 12) : originalTotal;
  const discountedMonthlyEquivalent =
    interval === 'annual' ? roundMoney(discountedTotal / 12) : discountedTotal;

  return {
    currency: tier.code,
    symbol: tier.symbol,
    interval,
    originalTotal,
    discountedTotal,
    originalMonthlyEquivalent,
    discountedMonthlyEquivalent,
    savingsAmount,
  };
}

export async function getPromoCode(rawCode: string): Promise<PromoCodeDocument | null> {
  const code = normalizePromoCode(rawCode);
  if (!code || !PROMO_CODE_PATTERN.test(code)) return null;
  const db = getFirestore();
  const snap = await db.collection(PROMO_CODES_COLLECTION).doc(code).get();
  if (!snap.exists) return null;
  return normalizePromoDoc(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
}

export async function listPromoCodes(): Promise<PromoCodeDocument[]> {
  const db = getFirestore();
  const snapshot = await db
    .collection(PROMO_CODES_COLLECTION)
    .orderBy('createdAt', 'desc')
    .get();
  return snapshot.docs.map((doc) =>
    normalizePromoDoc(doc.id, doc.data() as Record<string, unknown>),
  );
}

export async function upsertPromoCode(
  rawCode: string,
  data: PromoCodeData,
): Promise<PromoCodeDocument> {
  const code = normalizePromoCode(rawCode);
  if (!PROMO_CODE_PATTERN.test(code)) {
    throw new LicenseDomainError(
      'invalid_promo_code',
      'Promo code must be 3–40 characters using A-Z, 0-9, - or _.',
      400,
    );
  }

  const db = getFirestore();
  const ref = db.collection(PROMO_CODES_COLLECTION).doc(code);
  const existingSnap = await ref.get();
  const existing = existingSnap.exists
    ? normalizePromoDoc(code, (existingSnap.data() ?? {}) as Record<string, unknown>)
    : null;
  const nowIso = new Date().toISOString();

  // If discount terms changed, clear cached auto-created Stripe coupon IDs so a fresh one is created
  const termsChanged =
    existing !== null &&
    (existing.kind !== data.kind ||
      existing.duration !== data.duration ||
      existing.durationInMonths !== data.durationInMonths ||
      existing.discountType !== data.discountType ||
      existing.percentOff !== data.percentOff ||
      existing.amountOff !== data.amountOff ||
      existing.amountOffCurrency !== data.amountOffCurrency);

  const doc: PromoCodeDocument = {
    code,
    description: data.description.trim(),
    kind: data.kind,
    duration: data.duration,
    durationInMonths: data.duration === 'repeating' ? data.durationInMonths : null,
    discountType: data.kind === 'discount' ? data.discountType : null,
    percentOff: data.kind === 'discount' && data.discountType === 'percent' ? data.percentOff : null,
    amountOff: data.kind === 'discount' && data.discountType === 'amount' ? data.amountOff : null,
    amountOffCurrency:
      data.kind === 'discount' && data.discountType === 'amount' ? data.amountOffCurrency : null,
    applicableIntervals:
      data.applicableIntervals.length > 0 ? data.applicableIntervals : ['monthly', 'annual'],
    skipTrial: Boolean(data.skipTrial),
    stripeCouponId: data.stripeCouponId?.trim() || (termsChanged ? null : existing?.stripeCouponId ?? null),
    stripeCouponIds: termsChanged ? {} : (data.stripeCouponIds ?? existing?.stripeCouponIds ?? {}),
    freeDurationUnit:
      data.kind === 'free_pro' && data.duration === 'once'
        ? data.freeDurationUnit ?? 'month'
        : null,
    freeDurationCount:
      data.kind === 'free_pro' && data.duration === 'once'
        ? Math.max(1, Math.floor(data.freeDurationCount ?? 1))
        : null,
    maxRedemptions: data.maxRedemptions && data.maxRedemptions > 0 ? Math.floor(data.maxRedemptions) : null,
    redemptionCount: existing?.redemptionCount ?? 0,
    expiresAt: data.expiresAt?.trim() || null,
    enabled: Boolean(data.enabled),
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  await ref.set(doc);
  return doc;
}

export async function setPromoCodeEnabled(rawCode: string, enabled: boolean): Promise<boolean> {
  const code = normalizePromoCode(rawCode);
  const db = getFirestore();
  const ref = db.collection(PROMO_CODES_COLLECTION).doc(code);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.update({
    enabled,
    updatedAt: new Date().toISOString(),
  });
  return true;
}

export async function deletePromoCode(rawCode: string): Promise<boolean> {
  const code = normalizePromoCode(rawCode);
  const db = getFirestore();
  const ref = db.collection(PROMO_CODES_COLLECTION).doc(code);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.delete();
  return true;
}

export async function savePromoStripeCouponId(
  rawCode: string,
  couponId: string,
  currency?: SupportedCurrency,
): Promise<void> {
  const code = normalizePromoCode(rawCode);
  const db = getFirestore();
  const ref = db.collection(PROMO_CODES_COLLECTION).doc(code);
  const nowIso = new Date().toISOString();

  if (currency) {
    await ref.set(
      {
        stripeCouponIds: { [currency]: couponId },
        updatedAt: nowIso,
      },
      { merge: true },
    );
  } else {
    await ref.update({
      stripeCouponId: couponId,
      updatedAt: nowIso,
    });
  }
}

/**
 * Atomically redeems a `free_pro` promo code without requiring any credit card or Stripe session.
 * Grants either forever Helm Pro (`pro_lifetime`) or a one-off free period (e.g. 1 month or 1 year).
 */
export async function redeemFreeProPromo(input: {
  code: string;
  email: string;
  userId?: string | null;
  deviceId?: string;
  deviceName?: string;
}): Promise<{ license: LicenseDocument; promo: PromoCodeDocument }> {
  const code = normalizePromoCode(input.code);
  const normalizedEmail = input.email.trim().toLowerCase();
  const emailHash = hashIdentifier(normalizedEmail);
  const db = getFirestore();

  const promoRef = db.collection(PROMO_CODES_COLLECTION).doc(code);
  const redemptionRef = db
    .collection(PROMO_REDEMPTIONS_COLLECTION)
    .doc(`${code}__email_${emailHash}`);

  return db.runTransaction(async (tx) => {
    const [promoSnap, redemptionSnap] = await Promise.all([
      tx.get(promoRef),
      tx.get(redemptionRef),
    ]);

    const promo = promoSnap.exists
      ? normalizePromoDoc(promoSnap.id, (promoSnap.data() ?? {}) as Record<string, unknown>)
      : null;

    const validPromo = validatePromoForUse(promo);

    if (validPromo.kind !== 'free_pro') {
      throw new LicenseDomainError(
        'promo_requires_checkout',
        'This is a discount promo code and must be applied during Stripe Checkout.',
        400,
      );
    }

    if (redemptionSnap.exists) {
      throw new LicenseDomainError(
        'promo_already_redeemed',
        'This promo code has already been redeemed for this email address.',
        409,
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();

    let promoExpiresAt: string | null = null;
    let plan: LicensePlan = 'pro_lifetime';

    if (validPromo.duration === 'once') {
      const unit = validPromo.freeDurationUnit ?? 'month';
      const count = validPromo.freeDurationCount ?? 1;
      promoExpiresAt = addCalendarDuration(now, unit, count).toISOString();
      plan = unit === 'year' ? 'pro_annual' : 'pro_monthly';
    }

    const licenseKey = generateLicenseKey();
    const license: LicenseDocument = {
      licenseKey,
      userId: input.userId ?? null,
      email: normalizedEmail,
      plan,
      status: 'active',
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      stripeCheckoutSessionId: null,
      currentPeriodEnd: promoExpiresAt,
      trialEndsAt: null,
      promoCode: validPromo.code,
      promoExpiresAt,
      maxDevices: config.maxDevicesPerLicense,
      devices: input.deviceId
        ? [
            {
              deviceId: input.deviceId,
              deviceName: (input.deviceName ?? 'Helm Desktop').slice(0, 80) || 'Helm Desktop',
              activatedAt: nowIso,
              lastSeenAt: nowIso,
            },
          ]
        : [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextCount = validPromo.redemptionCount + 1;

    tx.set(db.collection(LICENSES_COLLECTION).doc(licenseKey), license);
    tx.set(redemptionRef, {
      code: validPromo.code,
      emailHash,
      licenseKey,
      type: 'free_pro',
      redeemedAt: nowIso,
    });
    tx.update(promoRef, {
      redemptionCount: nextCount,
      updatedAt: nowIso,
    });

    return {
      license,
      promo: { ...validPromo, redemptionCount: nextCount, updatedAt: nowIso },
    };
  });
}

/**
 * Records a Stripe Checkout promo code redemption idempotently per checkout session ID.
 */
export async function recordStripePromoRedemption(input: {
  code: string;
  checkoutSessionId: string;
  email: string;
}): Promise<void> {
  const code = normalizePromoCode(input.code);
  if (!code || !PROMO_CODE_PATTERN.test(code)) return;

  const db = getFirestore();
  const promoRef = db.collection(PROMO_CODES_COLLECTION).doc(code);
  const redemptionRef = db
    .collection(PROMO_REDEMPTIONS_COLLECTION)
    .doc(`${code}__session_${input.checkoutSessionId}`);

  await db.runTransaction(async (tx) => {
    const [promoSnap, redemptionSnap] = await Promise.all([
      tx.get(promoRef),
      tx.get(redemptionRef),
    ]);

    if (!promoSnap.exists || redemptionSnap.exists) {
      return;
    }

    const currentCount =
      typeof promoSnap.data()?.redemptionCount === 'number'
        ? (promoSnap.data()!.redemptionCount as number)
        : 0;
    const nowIso = new Date().toISOString();

    tx.set(redemptionRef, {
      code,
      checkoutSessionId: input.checkoutSessionId,
      emailHash: input.email ? hashIdentifier(input.email) : null,
      type: 'stripe_discount',
      redeemedAt: nowIso,
    });
    tx.update(promoRef, {
      redemptionCount: currentCount + 1,
      updatedAt: nowIso,
    });
  });
}
