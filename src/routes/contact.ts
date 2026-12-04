import { Timestamp } from '@google-cloud/firestore';
import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getFirestore } from '../db/firestore.js';
import { BoundedSlidingWindow } from '../middleware/rateLimit.js';
import { safeLogError } from '../services/safeLogger.js';

export const CONTACT_SUBMISSIONS_COLLECTION = 'contact_submissions';

const CONTACT_RATE_WINDOW_MS = 10 * 60 * 1000;
const CONTACT_RATE_MAX = 5;
const HCAPTCHA_VERIFY_URL = 'https://api.hcaptcha.com/siteverify';
const HCAPTCHA_TIMEOUT_MS = 6000;

export const CONTACT_TOPICS = [
  'general',
  'support',
  'integrations',
  'billing',
  'feedback',
  'privacy',
] as const;

export type ContactTopic = (typeof CONTACT_TOPICS)[number];

const TOPIC_LABELS: Record<ContactTopic, string> = {
  general: 'Product & General Question',
  support: 'Technical & Desktop Support',
  integrations: 'Integrations & OAuth Sync',
  billing: 'Billing, Trials & Founding Member',
  feedback: 'Feature Request or Story',
  privacy: 'Privacy & Data Inquiry',
};

const contactFormSchema = z.object({
  name: z
    .string({ required_error: 'Please enter your name.' })
    .trim()
    .min(1, 'Please enter your name.')
    .max(120, 'Name must be 120 characters or fewer.'),
  email: z
    .string({ required_error: 'Please enter your email address.' })
    .trim()
    .toLowerCase()
    .email('Please enter a valid email address.')
    .max(254, 'Email address must be 254 characters or fewer.'),
  topic: z.enum(CONTACT_TOPICS).default('general'),
  message: z
    .string({ required_error: 'Please enter a message.' })
    .trim()
    .min(10, 'Please include at least 10 characters in your message.')
    .max(5000, 'Message must be 5,000 characters or fewer.'),
  website: z.string().optional().default(''),
});

export interface ContactSubmissionRecord {
  name: string;
  email: string;
  topic: ContactTopic;
  message: string;
  createdAtIso: string;
}

export interface HCaptchaVerificationResult {
  success: boolean;
  errorCodes?: string[];
}

export interface ContactRouterDependencies {
  hcaptchaSiteKey?: string;
  hcaptchaSecretKey?: string;
  resendApiKey?: string;
  emailFrom?: string;
  contactRecipientEmail?: string;
  rateLimitMax?: number;
  verifyHCaptcha?: (params: {
    token: string;
    secretKey: string;
    siteKey?: string;
    remoteIp?: string;
  }) => Promise<HCaptchaVerificationResult>;
  storeSubmission?: (record: ContactSubmissionRecord) => Promise<void>;
  sendEmailNotification?: (record: ContactSubmissionRecord) => Promise<boolean>;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export async function defaultVerifyHCaptcha(params: {
  token: string;
  secretKey: string;
  siteKey?: string;
  remoteIp?: string;
}): Promise<HCaptchaVerificationResult> {
  const body = new URLSearchParams();
  body.set('secret', params.secretKey);
  body.set('response', params.token);
  if (params.siteKey) {
    body.set('sitekey', params.siteKey);
  }
  if (params.remoteIp && params.remoteIp !== 'unknown') {
    body.set('remoteip', params.remoteIp);
  }

  const response = await fetch(HCAPTCHA_VERIFY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(HCAPTCHA_TIMEOUT_MS),
  });

  if (!response.ok) {
    return { success: false, errorCodes: [`http_${response.status}`] };
  }

  const parsed = (await response.json()) as {
    success?: unknown;
    'error-codes'?: unknown;
  };

  const errorCodes = Array.isArray(parsed['error-codes'])
    ? parsed['error-codes'].filter((code): code is string => typeof code === 'string')
    : undefined;

  return {
    success: parsed.success === true,
    ...(errorCodes ? { errorCodes } : {}),
  };
}

async function defaultStoreSubmission(record: ContactSubmissionRecord): Promise<void> {
  const hasFirestoreEnv = Boolean(
    config.gcpProjectId ||
      config.firebaseProjectId ||
      config.firebaseServiceAccountJson ||
      process.env.FIRESTORE_EMULATOR_HOST,
  );
  if (!hasFirestoreEnv) {
    return;
  }

  const db = getFirestore();
  await db.collection(CONTACT_SUBMISSIONS_COLLECTION).add({
    name: record.name,
    email: record.email,
    topic: record.topic,
    message: record.message,
    status: 'new',
    createdAt: Timestamp.now(),
  });
}

function prefersHtmlRedirect(req: Request): boolean {
  const contentType = (req.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('application/json')) {
    return false;
  }
  const accept = (req.get('accept') ?? '').toLowerCase();
  return accept.includes('text/html') && !accept.includes('application/json');
}

export function createContactApiRouter(deps: ContactRouterDependencies = {}): Router {
  const router = Router();
  const rateLimitMax = deps.rateLimitMax ?? CONTACT_RATE_MAX;
  const rateWindow = new BoundedSlidingWindow(CONTACT_RATE_WINDOW_MS, rateLimitMax);

  function isRateLimited(ip: string): boolean {
    return rateWindow.consume(ip).limited;
  }

  router.get('/contact/config', (_req: Request, res: Response) => {
    const siteKey = deps.hcaptchaSiteKey ?? config.hcaptchaSiteKey;
    const secretKey = deps.hcaptchaSecretKey ?? config.hcaptchaSecretKey;
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      hcaptchaSiteKey: siteKey,
      captchaConfigured: Boolean(siteKey && secretKey),
    });
  });

  router.post(
    '/contact',
    express.urlencoded({ extended: false, limit: '64kb' }),
    async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const parsed = contactFormSchema.safeParse({
        name: body.name,
        email: body.email,
        topic: typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim() : 'general',
        message: body.message,
        website: typeof body.website === 'string' ? body.website : '',
      });

      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        res.status(400).json({
          error: 'validation_error',
          field: String(firstIssue?.path[0] ?? ''),
          message: firstIssue?.message ?? 'Please check the form fields and try again.',
        });
        return;
      }

      // Honeypot filled by automated bots: acknowledge quietly without processing
      if (parsed.data.website.trim().length > 0) {
        if (prefersHtmlRedirect(req)) {
          res.redirect(303, '/contact?sent=1');
          return;
        }
        res.status(200).json({
          ok: true,
          message: 'Thanks for reaching out! We have received your message.',
        });
        return;
      }

      const rawCaptchaToken =
        typeof body.hCaptchaToken === 'string' && body.hCaptchaToken.trim()
          ? body.hCaptchaToken.trim()
          : typeof body['h-captcha-response'] === 'string'
            ? body['h-captcha-response'].trim()
            : '';

      if (!rawCaptchaToken) {
        res.status(400).json({
          error: 'captcha_required',
          field: 'h-captcha-response',
          message: 'Please complete the hCaptcha verification challenge before sending.',
        });
        return;
      }

      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (isRateLimited(clientIp)) {
        res.status(429).json({
          error: 'rate_limited',
          message: 'Too many messages sent recently. Please wait a few minutes and try again.',
        });
        return;
      }

      const siteKey = deps.hcaptchaSiteKey ?? config.hcaptchaSiteKey;
      const secretKey = deps.hcaptchaSecretKey ?? config.hcaptchaSecretKey;
      if (!secretKey) {
        res.status(503).json({
          error: 'captcha_not_configured',
          message: 'Contact verification is temporarily unavailable. Please try again shortly.',
        });
        return;
      }

      const verifyFn = deps.verifyHCaptcha ?? defaultVerifyHCaptcha;
      let verification: HCaptchaVerificationResult;
      try {
        verification = await verifyFn({
          token: rawCaptchaToken,
          secretKey,
          ...(siteKey ? { siteKey } : {}),
          remoteIp: clientIp,
        });
      } catch (err) {
        safeLogError('contact', 'hCaptcha verification request failed', err);
        res.status(502).json({
          error: 'captcha_unavailable',
          message: 'Could not verify hCaptcha right now. Please try again in a moment.',
        });
        return;
      }

      if (!verification.success) {
        res.status(400).json({
          error: 'captcha_failed',
          field: 'h-captcha-response',
          message: 'hCaptcha verification expired or failed. Please complete the challenge again.',
        });
        return;
      }

      const record: ContactSubmissionRecord = {
        name: parsed.data.name,
        email: parsed.data.email,
        topic: parsed.data.topic,
        message: parsed.data.message,
        createdAtIso: new Date().toISOString(),
      };

      const storeFn = deps.storeSubmission ?? defaultStoreSubmission;
      try {
        await storeFn(record);
      } catch (err) {
        safeLogError('contact', 'Failed to persist contact submission to Firestore', err);
      }

      const resendApiKey = deps.resendApiKey ?? config.resendApiKey;
      const emailFrom = deps.emailFrom ?? config.emailFrom;
      const recipient = deps.contactRecipientEmail ?? config.contactRecipientEmail;

      if (deps.sendEmailNotification) {
        try {
          await deps.sendEmailNotification(record);
        } catch (err) {
          safeLogError('contact', 'Custom contact email notification failed', err);
        }
      } else if (resendApiKey && recipient) {
        try {
          const topicLabel = TOPIC_LABELS[record.topic];
          const safeName = escapeHtml(record.name);
          const safeEmail = escapeHtml(record.email);
          const safeTopic = escapeHtml(topicLabel);
          const safeMessageHtml = escapeHtml(record.message).replaceAll('\n', '<br />');

          const html = `
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px 20px;color:#1c1917;line-height:1.6;">
              <p style="font-size:18px;font-weight:800;margin:0 0 12px;color:#1e293b;">helm &middot; Contact Us</p>
              <h1 style="font-size:20px;margin:0 0 16px;color:#1c1917;">New message: ${safeTopic}</h1>
              <p style="margin:0 0 6px;"><strong>From:</strong> ${safeName} &lt;${safeEmail}&gt;</p>
              <p style="margin:0 0 16px;"><strong>Topic:</strong> ${safeTopic}</p>
              <div style="padding:16px;border-radius:10px;background:#faf8f5;border:1px solid #e7e2da;color:#1c1917;">
                ${safeMessageHtml}
              </div>
            </div>
          `;
          const text = `New Helm Contact Us submission\n\nFrom: ${record.name} <${record.email}>\nTopic: ${topicLabel}\nSent: ${record.createdAtIso}\n\n${record.message}`;

          const upstream = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: emailFrom,
              to: [recipient],
              reply_to: record.email,
              subject: `[Helm Contact · ${topicLabel}] from ${record.name}`,
              html,
              text,
            }),
            signal: AbortSignal.timeout(8000),
          });

          if (!upstream.ok) {
            const detail = await upstream.text().catch(() => '');
            safeLogError('contact', `Resend contact delivery failed (${upstream.status})`, detail);
          }
        } catch (err) {
          safeLogError('contact', 'Resend contact delivery error', err);
        }
      }

      if (prefersHtmlRedirect(req)) {
        res.redirect(303, '/contact?sent=1');
        return;
      }

      res.status(200).json({
        ok: true,
        message: `Thanks for reaching out, ${record.name}! We’ve received your message and will reply to ${record.email} soon.`,
      });
    },
  );

  return router;
}
