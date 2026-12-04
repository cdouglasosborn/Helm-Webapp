import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { config, renderEnvBadgeHtml } from '../config.js';
import {
  deleteProvider,
  getConnectionMetricsSummary,
  getProvider,
  getSlackWorkspaceCount,
  listProviders,
  setProviderEnabled,
  upsertProvider,
} from '../db/firestore.js';
import {
  PROMO_CODE_PATTERN,
  deletePromoCode,
  formatPromoBenefitSummary,
  listPromoCodes,
  normalizePromoCode,
  setPromoCodeEnabled,
  upsertPromoCode,
} from '../db/promos.js';
import { basicAuthMiddleware } from '../middleware/basicAuth.js';
import {
  PROVIDER_CSV_HEADERS,
  parseProvidersCsv,
  serializeProvidersCsv,
} from '../services/csv.js';
import {
  GOOGLE_CALENDAR_MINIMAL_SCOPES,
  buildOAuthCallbackRedirectUri,
  validateGoogleCalendarScopes,
} from '../services/googleCalendarPolicy.js';
import {
  findRestrictedGoogleScopes,
  findRestrictedGoogleScopesInExtraParams,
  isRestrictedGoogleProviderId,
} from '../services/googleScopes.js';
import { auditOAuthReadiness } from '../services/oauthReadiness.js';
import type {
  BillingInterval,
  ConnectionMetricsSummary,
  OAuthProviderConfig,
  PromoCodeDocument,
  SupportedCurrency,
} from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../../public');

const providerFormSchema = z.object({
  providerId: z
    .string()
    .trim()
    .min(1, 'Provider ID is required')
    .max(64)
    .regex(/^[a-z0-9_-]+$/, 'Provider ID must contain lowercase letters, numbers, - or _'),
  name: z.string().trim().min(1, 'Display name is required').max(120),
  authType: z.enum(['oauth2', 'api_key']).default('oauth2'),
  clientId: z.string().trim().optional().default(''),
  clientSecret: z.string().optional().default(''),
  authorizeUrl: z.string().trim().optional().default(''),
  tokenUrl: z.string().trim().optional().default(''),
  scopes: z.string().optional().default(''),
  scopeSeparator: z.string().optional().default(' '),
  authMethod: z.enum(['body', 'basic_header']).default('body'),
  contentType: z.enum(['form', 'json']).default('form'),
  extraAuthParams: z.string().optional().default('{}'),
  tokenPath: z.string().trim().optional().default('access_token'),
  pkce: z.union([z.literal('on'), z.literal('true'), z.undefined()]).optional(),
  apiKeyDocsUrl: z.string().trim().optional().default(''),
  apiKeyHeader: z.string().trim().optional().default(''),
  enabled: z.union([z.literal('on'), z.literal('true'), z.undefined()]).optional(),
});

const promoFormSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine(
      (v) => PROMO_CODE_PATTERN.test(v),
      'Promo code must be 3–40 characters using A-Z, 0-9, - or _.',
    ),
  description: z.string().trim().max(180).optional().default(''),
  kind: z.enum(['discount', 'free_pro']).default('discount'),
  duration: z.enum(['once', 'forever', 'repeating']).default('once'),
  durationInMonths: z.string().trim().optional().default(''),
  discountType: z.enum(['percent', 'amount']).optional().default('percent'),
  percentOff: z.string().trim().optional().default(''),
  amountOff: z.string().trim().optional().default(''),
  amountOffCurrency: z.enum(['', 'USD', 'GBP', 'EUR']).optional().default(''),
  intervalMonthly: z.union([z.literal('on'), z.literal('true'), z.undefined()]).optional(),
  intervalAnnual: z.union([z.literal('on'), z.literal('true'), z.undefined()]).optional(),
  skipTrial: z.union([z.literal('on'), z.literal('true'), z.undefined()]).optional(),
  stripeCouponId: z.string().trim().max(120).optional().default(''),
  freeDurationUnit: z.enum(['month', 'year', 'days']).optional().default('month'),
  freeDurationCount: z.string().trim().optional().default('1'),
  maxRedemptions: z.string().trim().optional().default(''),
  expiresAt: z.string().trim().optional().default(''),
  enabled: z.union([z.literal('on'), z.literal('true'), z.undefined()]).optional(),
});

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function maskSecret(secret: string): string {
  if (!secret) return '—';
  if (secret.length <= 6) return '••••••';
  return `${secret.slice(0, 3)}••••••${secret.slice(-3)}`;
}

const ADMIN_CSRF_TTL_SECONDS = 12 * 60 * 60;

function getAdminCsrfSecret(): string {
  return (
    config.stateSigningSecret ||
    `admin-csrf:${config.adminUser}:${config.adminPassword}`
  );
}

export function createAdminCsrfToken(nowSec: number = Math.floor(Date.now() / 1000)): string {
  const payload = String(nowSec);
  const sig = crypto
    .createHmac('sha256', getAdminCsrfSecret())
    .update(`helm-admin-csrf:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminCsrfToken(
  token: unknown,
  nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
  if (typeof token !== 'string') return false;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return false;
  const [issuedRaw, sig] = parts;
  if (!issuedRaw || !sig || !/^\d+$/.test(issuedRaw)) return false;
  const issuedSec = Number.parseInt(issuedRaw, 10);
  if (!Number.isFinite(issuedSec) || issuedSec > nowSec + 60 || nowSec - issuedSec > ADMIN_CSRF_TTL_SECONDS) {
    return false;
  }
  const expectedSig = crypto
    .createHmac('sha256', getAdminCsrfSecret())
    .update(`helm-admin-csrf:${issuedRaw}`)
    .digest('base64url');
  const a = crypto.createHash('sha256').update(sig).digest();
  const b = crypto.createHash('sha256').update(expectedSig).digest();
  return crypto.timingSafeEqual(a, b);
}

function isSafeHttpUrlOrEmpty(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidUrlOrPlaceholder(value: string): boolean {
  try {
    const normalized = value.replace(/\{[a-zA-Z0-9_-]+\}/g, 'placeholder');
    const url = new URL(normalized);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function renderAdminPage(options: {
  providers: OAuthProviderConfig[];
  editing: OAuthProviderConfig | null;
  promos: PromoCodeDocument[];
  editingPromo: PromoCodeDocument | null;
  metrics: ConnectionMetricsSummary;
  host: string;
  csrfToken: string;
  notice?: string;
  error?: string;
}): string {
  const { providers, editing, promos, editingPromo, metrics, host, csrfToken, notice, error } = options;
  const csrfInputHtml = `<input type="hidden" name="_csrf" value="${escapeHtml(csrfToken)}" />`;

  const clientProviders = providers.map((p) => ({
    id: p.id,
    name: p.name,
    authType: p.authType,
    clientId: p.clientId,
    hasClientSecret: Boolean(p.clientSecret),
    authorizeUrl: p.authorizeUrl,
    tokenUrl: p.tokenUrl,
    scopes: p.scopes,
    scopeSeparator: p.scopeSeparator,
    authMethod: p.authMethod,
    contentType: p.contentType,
    extraAuthParams: p.extraAuthParams,
    tokenPath: p.tokenPath,
    pkce: p.pkce,
    apiKeyDocsUrl: p.apiKeyDocsUrl,
    apiKeyHeader: p.apiKeyHeader,
    enabled: p.enabled,
  }));

  const providerRows =
    providers.length === 0
      ? `<tr><td colspan="7" class="empty">No providers configured yet. Click <strong>Add Provider</strong> above, upload a CSV below, or run <code>npm run seed</code>.</td></tr>`
      : providers
          .map((p) => {
            const isApiKey = p.authType === 'api_key';
            const endpointUrl = isApiKey
              ? `https://${host}/oauth/start?provider=${encodeURIComponent(p.id)}`
              : buildOAuthCallbackRedirectUri({
                  protocol: 'https',
                  host,
                  providerId: p.id,
                  authorizeUrl: p.authorizeUrl,
                });
            const statusClass = p.enabled ? 'badge-enabled' : 'badge-disabled';
            const statusLabel = p.enabled ? 'Enabled' : 'Disabled';
            const toggleLabel = p.enabled ? 'Disable' : 'Enable';
            const missingKeys = !isApiKey && (!p.clientId || !p.clientSecret);
            const connectionCount = p.connectionCount ?? 0;
            const lastConnected = formatShortDate(p.lastConnectedAt);

            const protocolHtml = isApiKey
              ? `<div class="meta"><span class="badge badge-apikey">API Key</span></div>
                 ${p.apiKeyHeader ? `<div class="meta">header: <code>${escapeHtml(p.apiKeyHeader)}</code></div>` : ''}`
              : `<div class="meta"><code>${escapeHtml(p.authMethod)}</code> / <code>${escapeHtml(p.contentType)}</code>${p.pkce ? ' · <code>PKCE</code>' : ''}</div>
                 <div class="meta">token: <code>${escapeHtml(p.tokenPath)}</code></div>`;

            const credsHtml = isApiKey
              ? `<div class="meta">User-supplied token</div>`
              : `${missingKeys ? `<div class="meta"><span class="badge badge-warn">Needs Keys</span></div>` : ''}
                 <div class="meta">ID: <code>${escapeHtml(p.clientId || '—')}</code></div>
                 <div class="meta">Secret: <code>${escapeHtml(maskSecret(p.clientSecret))}</code></div>`;

            const metricsHtml = `
              <div><strong>${connectionCount.toLocaleString('en-US')}</strong> <span class="meta-inline">added</span></div>
              ${lastConnected ? `<div class="meta">Last: ${escapeHtml(lastConnected)}</div>` : ''}
              ${p.interestCount ? `<div class="meta"><span class="badge badge-apikey">${p.interestCount} interested</span></div>` : ''}
            `;

            return `
            <tr>
              <td>
                <strong>${escapeHtml(p.name)}</strong>
                <div class="meta"><code>${escapeHtml(p.id)}</code></div>
              </td>
              <td><span class="badge ${statusClass}">${statusLabel}</span></td>
              <td>${protocolHtml}</td>
              <td>${credsHtml}</td>
              <td>${metricsHtml}</td>
              <td>
                <code class="callback-url">${escapeHtml(endpointUrl)}</code>
              </td>
              <td class="actions">
                <a class="btn btn-secondary edit-provider-btn" href="/admin?edit=${encodeURIComponent(p.id)}" data-provider-id="${escapeHtml(p.id)}">Edit</a>
                <form method="post" action="/admin/providers/${encodeURIComponent(p.id)}/toggle" class="inline-form">
                  ${csrfInputHtml}
                  <input type="hidden" name="enabled" value="${p.enabled ? 'false' : 'true'}" />
                  <button type="submit" class="btn btn-secondary">${toggleLabel}</button>
                </form>
                <form method="post" action="/admin/providers/${encodeURIComponent(p.id)}/delete" class="inline-form delete-provider-form" data-provider-id="${escapeHtml(p.id)}">
                  ${csrfInputHtml}
                  <button type="submit" class="btn btn-danger">Delete</button>
                </form>
              </td>
            </tr>`;
          })
          .join('\n');

  const formTitle = editing ? `Edit Provider: ${escapeHtml(editing.name)}` : 'Add Provider';
  const scopesValue = editing ? editing.scopes.join(', ') : '';
  const extraParamsValue = editing
    ? JSON.stringify(editing.extraAuthParams, null, 2)
    : '{}';

  const readiness = auditOAuthReadiness({
    liveProviders: providers,
    publicDir,
    uniqueSlackWorkspaces: metrics.slackUniqueWorkspaces ?? 0,
    applicationObjectId: config.entraApplicationObjectId,
    mpnId: config.entraMpnId,
    associatedAppIds: config.entraAssociatedAppIds,
    publisherVerified: config.entraPublisherVerified,
  });

  const readinessProviderRows = readiness.providers
    .map((p) => {
      const scopeBadge = p.leastPrivilegeOk
        ? '<span class="badge badge-enabled">Least-Privilege OK</span>'
        : '<span class="badge badge-warn">Scope Issue</span>';
      const credsBadge = p.credentialsConfigured && p.enabled
        ? '<span class="badge badge-enabled">Live Keys Set</span>'
        : p.credentialsConfigured
          ? '<span class="badge badge-disabled">Disabled</span>'
          : '<span class="badge badge-warn">Needs Keys</span>';
      const issueText = p.issues.length > 0 ? `<div class="meta">${escapeHtml(p.issues.join(' '))}</div>` : '';
      return `<tr>
        <td><code>${escapeHtml(p.providerId)}</code></td>
        <td>${scopeBadge}</td>
        <td>${credsBadge}</td>
        <td><code class="callback-url">${escapeHtml(p.redirectUri)}</code>${issueText}</td>
      </tr>`;
    })
    .join('\n');

  const nowMs = Date.now();
  const promoRows =
    promos.length === 0
      ? `<tr><td colspan="7" class="empty">No promo codes created yet. Click <strong>+ Add Promo Code</strong> above to create a discount or no-card Free Pro code.</td></tr>`
      : promos
          .map((promo) => {
            const isExpired = Boolean(promo.expiresAt && new Date(promo.expiresAt).getTime() < nowMs);
            const isExhausted =
              promo.maxRedemptions !== null && promo.redemptionCount >= promo.maxRedemptions;
            const statusClass = !promo.enabled
              ? 'badge-disabled'
              : isExpired || isExhausted
                ? 'badge-warn'
                : 'badge-enabled';
            const statusLabel = !promo.enabled
              ? 'Disabled'
              : isExpired
                ? 'Expired'
                : isExhausted
                  ? 'Limit Reached'
                  : 'Active';
            const toggleLabel = promo.enabled ? 'Disable' : 'Enable';
            const typeBadge =
              promo.kind === 'free_pro'
                ? `<span class="badge badge-enabled">Free Pro · No Card</span>`
                : `<span class="badge badge-apikey">Stripe Discount</span>`;
            const summary = formatPromoBenefitSummary(promo);
            const durationLabel =
              promo.duration === 'forever'
                ? 'Forever'
                : promo.duration === 'repeating' && promo.durationInMonths
                  ? `Repeating (${promo.durationInMonths} mo)`
                  : 'One-off';
            const intervalMeta =
              promo.kind === 'discount'
                ? `<div class="meta">Plans: ${escapeHtml(promo.applicableIntervals.join(', '))}${promo.skipTrial ? ' · Skips trial' : ''}</div>`
                : '';
            const redemptionsText =
              promo.maxRedemptions !== null
                ? `${promo.redemptionCount} / ${promo.maxRedemptions}`
                : `${promo.redemptionCount} / ∞`;
            const expiresText = promo.expiresAt ? formatShortDate(promo.expiresAt) : 'Never';

            return `
            <tr>
              <td>
                <strong><code>${escapeHtml(promo.code)}</code></strong>
                ${promo.description ? `<div class="meta">${escapeHtml(promo.description)}</div>` : ''}
              </td>
              <td><span class="badge ${statusClass}">${statusLabel}</span></td>
              <td>${typeBadge}</td>
              <td>
                <div>${escapeHtml(summary)}</div>
                ${intervalMeta}
              </td>
              <td><span class="meta-inline">${escapeHtml(durationLabel)}</span></td>
              <td>
                <div><strong>${escapeHtml(redemptionsText)}</strong></div>
                <div class="meta">Expires: ${escapeHtml(expiresText)}</div>
              </td>
              <td class="actions">
                <a class="btn btn-secondary edit-promo-btn" href="/admin?editPromo=${encodeURIComponent(promo.code)}" data-promo-code="${escapeHtml(promo.code)}">Edit</a>
                <form method="post" action="/admin/promo-codes/${encodeURIComponent(promo.code)}/toggle" class="inline-form">
                  ${csrfInputHtml}
                  <input type="hidden" name="enabled" value="${promo.enabled ? 'false' : 'true'}" />
                  <button type="submit" class="btn btn-secondary">${toggleLabel}</button>
                </form>
                <form method="post" action="/admin/promo-codes/${encodeURIComponent(promo.code)}/delete" class="inline-form delete-promo-form" data-promo-code="${escapeHtml(promo.code)}">
                  ${csrfInputHtml}
                  <button type="submit" class="btn btn-danger">Delete</button>
                </form>
              </td>
            </tr>`;
          })
          .join('\n');

  const promoFormTitle = editingPromo
    ? `Edit Promo Code: ${escapeHtml(editingPromo.code)}`
    : 'Add Promo Code';
  const promoExpiresValue = editingPromo?.expiresAt ? editingPromo.expiresAt.slice(0, 10) : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>Helm OAuth Broker — Admin</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0a0d14;
      --surface: #121722;
      --surface-elevated: #181f2e;
      --border: #252f44;
      --text: #e6edf7;
      --muted: #93a1b8;
      --accent: #6366f1;
      --accent-hover: #818cf8;
      --success: #34d399;
      --warn: #fbbf24;
      --danger: #f87171;
      --scrollbar-track: #0a0d14;
      --scrollbar-thumb: #334155;
      scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track);
      accent-color: var(--accent);
    }
    @supports not (scrollbar-color: auto) {
      ::-webkit-scrollbar { width: 10px; height: 10px; }
      ::-webkit-scrollbar-track { background: var(--scrollbar-track); }
      ::-webkit-scrollbar-thumb { background: var(--scrollbar-thumb); border-radius: 5px; }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container {
      max-width: 1200px;
      margin: 0 auto;
      padding: 2rem 1.25rem 4rem;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 1rem;
      margin-bottom: 1.75rem;
      padding-bottom: 1rem;
      border-bottom: 1px solid var(--border);
    }
    .header-actions { display: flex; gap: 0.6rem; flex-wrap: wrap; }
    .admin-brand-row {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      flex-wrap: wrap;
    }
    .admin-brand-logo {
      width: 28px;
      height: 28px;
      flex-shrink: 0;
      display: block;
    }
    .helm-env-badge {
      display: inline-flex;
      align-items: center;
      padding: 0.18rem 0.48rem;
      border-radius: 9999px;
      font-size: 0.65rem;
      font-weight: 800;
      line-height: 1;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      border: 1px solid transparent;
      user-select: none;
    }
    .helm-env-badge--dev {
      background: rgba(16, 185, 129, 0.18);
      color: #6ee7b7;
      border-color: rgba(52, 211, 153, 0.4);
    }
    .helm-env-badge--staging {
      background: rgba(249, 115, 22, 0.18);
      color: #fdba74;
      border-color: rgba(251, 146, 60, 0.4);
    }
    h1 { margin: 0; font-size: 1.4rem; letter-spacing: -0.02em; }
    h2 { margin: 0 0 1rem; font-size: 1.1rem; }
    .subtitle { color: var(--muted); font-size: 0.9rem; margin: 0.25rem 0 0; }
    .alert {
      padding: 0.75rem 1rem;
      border-radius: 8px;
      margin-bottom: 1.25rem;
      font-size: 0.9rem;
    }
    .alert-notice { background: rgba(52, 211, 153, 0.12); border: 1px solid rgba(52, 211, 153, 0.35); color: #a7f3d0; }
    .alert-error { background: rgba(248, 113, 113, 0.12); border: 1px solid rgba(248, 113, 113, 0.35); color: #fecaca; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.25rem;
      margin-bottom: 1.5rem;
    }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    th, td { text-align: left; padding: 0.75rem 0.65rem; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-weight: 600; font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; }
    tr:last-child td { border-bottom: 0; }
    .empty { text-align: center; color: var(--muted); padding: 2rem 1rem; }
    .meta { color: var(--muted); font-size: 0.8rem; margin-top: 0.2rem; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.82rem;
      background: var(--surface-elevated);
      padding: 0.12rem 0.35rem;
      border-radius: 4px;
      color: #c7d2fe;
    }
    .callback-url { word-break: break-all; display: inline-block; }
    .badge {
      display: inline-block;
      padding: 0.2rem 0.55rem;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 600;
    }
    .badge-enabled { background: rgba(52, 211, 153, 0.16); color: var(--success); }
    .badge-disabled { background: rgba(148, 163, 184, 0.16); color: var(--muted); }
    .badge-apikey { background: rgba(99, 102, 241, 0.18); color: #a5b4fc; }
    .badge-warn { background: rgba(251, 191, 36, 0.16); color: var(--warn); }
    .actions { white-space: nowrap; }
    .inline-form { display: inline; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.45rem 0.85rem;
      border-radius: 7px;
      border: 1px solid transparent;
      font-size: 0.84rem;
      font-weight: 500;
      cursor: pointer;
      text-decoration: none;
      color: var(--text);
      background: var(--accent);
    }
    .btn:hover { background: var(--accent-hover); }
    .btn-secondary { background: var(--surface-elevated); border-color: var(--border); }
    .btn-secondary:hover { border-color: #475569; background: #1e2738; }
    .btn-danger { background: rgba(248, 113, 113, 0.14); border-color: rgba(248, 113, 113, 0.35); color: #fca5a5; }
    .btn-danger:hover { background: rgba(248, 113, 113, 0.24); }
    .form-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 1rem;
    }
    .field { display: flex; flex-direction: column; gap: 0.35rem; }
    .field-full { grid-column: 1 / -1; }
    label { font-size: 0.83rem; font-weight: 500; color: #cbd5e1; }
    input[type="text"], input[type="url"], input[type="password"], input[type="file"], input[type="number"], input[type="date"], select, textarea {
      width: 100%;
      padding: 0.55rem 0.7rem;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font: inherit;
      font-size: 0.9rem;
    }
    fieldset.radio-fieldset {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.65rem 0.85rem 0.75rem;
      margin: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem 1.25rem;
    }
    fieldset.radio-fieldset legend {
      font-size: 0.82rem;
      font-weight: 600;
      color: #cbd5e1;
      padding: 0 0.35rem;
    }
    .radio-option {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      cursor: pointer;
      font-size: 0.86rem;
      color: var(--text);
    }
    textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; min-height: 88px; resize: vertical; }
    textarea.csv-input { min-height: 140px; font-size: 0.82rem; }
    input:focus-visible, select:focus-visible, textarea:focus-visible, button:focus-visible, a:focus-visible {
      outline: 2px solid var(--accent-hover);
      outline-offset: 2px;
    }
    .hint { font-size: 0.78rem; color: var(--muted); }
    .status-line { font-size: 0.82rem; color: #a7f3d0; min-height: 1.2em; }
    .checkbox-label {
      display: inline-flex;
      align-items: center;
      gap: 0.55rem;
      cursor: pointer;
      user-select: none;
      margin-top: 0.25rem;
    }
    .form-footer { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; margin-top: 1.25rem; }
    .meta-inline { color: var(--muted); font-size: 0.8rem; }
    .metrics-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 0.85rem;
      margin-bottom: 0.85rem;
    }
    .metric-tile {
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 0.9rem 1rem;
    }
    .metric-label {
      font-size: 0.76rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .metric-value {
      font-size: 1.6rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      margin-top: 0.25rem;
      color: var(--text);
    }
    dialog.provider-dialog {
      width: min(780px, calc(100vw - 2rem));
      max-height: min(90dvh, 880px);
      padding: 0;
      margin: auto;
      border: 1px solid var(--border);
      border-radius: 14px;
      background: var(--surface);
      color: var(--text);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      overflow: hidden;
    }
    dialog.provider-dialog[open] {
      display: flex;
      flex-direction: column;
    }
    dialog:modal {
      overscroll-behavior: contain;
    }
    dialog::backdrop {
      background: rgba(4, 7, 15, 0.72);
      backdrop-filter: blur(3px);
      overflow: hidden;
      overscroll-behavior: contain;
    }
    .dialog-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 1rem;
      padding: 1.15rem 1.35rem;
      border-bottom: 1px solid var(--border);
      background: var(--surface);
      flex-shrink: 0;
    }
    .dialog-header h1 {
      margin: 0;
      font-size: 1.15rem;
      letter-spacing: -0.015em;
    }
    .dialog-close {
      appearance: none;
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      color: var(--muted);
      width: 34px;
      height: 34px;
      border-radius: 8px;
      font-size: 1.25rem;
      line-height: 1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .dialog-close:hover {
      color: var(--text);
      border-color: #475569;
      background: #1e2738;
    }
    .dialog-body {
      padding: 1.25rem 1.35rem 1.35rem;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    .dialog-footer {
      margin-top: 1.25rem;
      padding-top: 1rem;
      border-top: 1px solid var(--border);
      justify-content: flex-end;
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <div class="admin-brand-row">
          <svg class="admin-brand-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none" aria-hidden="true">
            <defs>
              <clipPath id="admin-helm-clip">
                <path d="M0 0H512V353.22A480 480 0 0 0 0 353.22Z" />
              </clipPath>
            </defs>
            <g clip-path="url(#admin-helm-clip)" stroke="#e0a11b" stroke-linecap="round">
              <circle cx="256" cy="272.25" r="126.25" stroke-width="32" />
              <line x1="82" y1="272.25" x2="430" y2="272.25" stroke-width="30.25" />
              <line x1="256" y1="96.25" x2="256" y2="272.25" stroke-width="30.25" />
              <line x1="133.85" y1="150.1" x2="256" y2="272.25" stroke-width="30.25" />
              <line x1="378.15" y1="150.1" x2="256" y2="272.25" stroke-width="30.25" />
            </g>
            <path fill="#f5f3eb" fill-rule="evenodd" d="M458.01 375.75C458.03 376.89 457.78 378.18 457.38 379.25C456.92 380.47 455.97 382.08 455.25 383.08C454.68 383.88 453.9 384.71 453.08 385.25C452 385.96 450.27 387.07 448.75 387.33C447.07 387.63 444.8 387.39 443 387.01C440 386.37 434.73 384.38 430.75 383.5C426.96 382.66 422.63 381.88 418.75 381.67C413.17 381.36 404.11 381.17 397.25 381.67C390.8 382.13 383.6 383.4 377.25 384.67C365.83 386.95 340.5 393.19 328.75 395.33C321.79 396.6 313.54 397.22 306.75 397.5C300.75 397.75 293.96 397.59 288 397.01C282.5 396.47 275.5 395.01 271 394.01C267.74 393.28 264.14 392.14 261 391.01C256.83 389.51 250.73 387.09 246 385.01C240.37 382.53 232.71 378.53 227.25 376.13C222.84 374.2 217.81 372.15 213.25 370.63C208.25 368.95 202.45 367.2 197.25 366.09C192.03 364.97 186.08 364.01 180.75 363.67C174.42 363.26 164.83 363.5 159.25 363.67C155.4 363.78 151.07 364.14 147.25 364.67C141.25 365.5 130.31 367.15 123.25 368.67C117.28 369.95 110.67 371.84 104.88 373.75C95.46 376.86 74.06 385.12 66.75 387.33C64.99 387.87 62.29 387.23 61 387.01C60.29 386.89 59.53 386.48 59 386.01C57.91 385.05 55.48 382.88 54.5 381.25C53.64 379.83 53.16 377.92 53.08 376.26C53 374.38 53.51 371.54 53.99 370C54.34 368.9 55.18 367.81 55.99 367C57.83 365.16 62.01 361.43 65 358.99C68.32 356.28 72.26 353.15 75.92 350.75C81.25 347.25 90.67 341.49 97 337.99C102.26 335.08 109.06 331.96 113.87 329.75C117.66 328.02 121.99 326.23 125.87 324.75C130.71 322.92 137.71 320.42 142.87 318.75C147.31 317.32 152.35 315.85 156.87 314.75C163.77 313.07 175.42 310.28 184.25 308.67C193.15 307.05 203.24 305.52 212.25 304.67C223.08 303.64 239.5 302.83 249.25 302.5C256.13 302.26 264.33 302.47 270.75 302.67C276.2 302.83 282.32 303.17 287.75 303.67C294.83 304.31 305.14 305.27 313.25 306.54C323.13 308.1 338.88 311.25 347 312.99C351.86 314.03 357.24 315.57 362 316.99C367.38 318.6 373.8 320.62 379.25 322.62C385.58 324.96 393.54 328.1 400 330.99C405.88 333.63 412.38 336.85 418 339.99C423.27 342.94 429.34 346.83 434 349.99C437.97 352.69 442.5 356.16 446 358.99C449 361.42 453.13 365.02 455.01 367C455.99 368.04 456.78 369.52 457.25 370.87C457.75 372.33 457.99 374.35 458.01 375.75Z" />
          </svg>
          <h1>Helm OAuth Broker — Admin</h1>
          ${renderEnvBadgeHtml(config.appEnv)}
        </div>
        <p class="subtitle">Manage Firestore-backed OAuth 2.0 &amp; API Key providers for the Helm desktop app.</p>
      </div>
      <div class="header-actions">
        <button type="button" id="addPromoBtn" class="btn">+ Add Promo Code</button>
        <button type="button" id="addProviderBtn" class="btn btn-secondary">+ Add Provider</button>
        <a class="btn btn-secondary" href="/admin/providers/export.csv">Export CSV</a>
        <a class="btn btn-secondary" href="/admin">Refresh</a>
      </div>
    </header>

    ${notice ? `<div class="alert alert-notice" role="status">${escapeHtml(notice)}</div>` : ''}
    ${error ? `<div class="alert alert-error" role="alert">${escapeHtml(error)}</div>` : ''}

    <section class="card" aria-labelledby="metrics-heading">
      <h2 id="metrics-heading">Provider Connection Metrics</h2>
      <div class="metrics-grid">
        <div class="metric-tile">
          <div class="metric-label">Total Added</div>
          <div class="metric-value">${metrics.totalConnections.toLocaleString('en-US')}</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">Last 7 Days</div>
          <div class="metric-value">${metrics.last7Days.toLocaleString('en-US')}</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">Last 30 Days</div>
          <div class="metric-value">${metrics.last30Days.toLocaleString('en-US')}</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">Slack Workspaces</div>
          <div class="metric-value">${(metrics.slackUniqueWorkspaces ?? 0).toLocaleString('en-US')} / 10</div>
        </div>
      </div>
      <p class="hint" style="margin: 0;">
        Each completed provider connection is stored as an individual record in <code>provider_connections</code> (provider ID, auth type, and timestamp only — no tokens or user data are tracked).
      </p>
    </section>

    <section class="card" aria-labelledby="readiness-heading">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.75rem;margin-bottom:0.85rem">
        <h2 id="readiness-heading" style="margin:0">Third-Party OAuth &amp; Directory Readiness</h2>
        <a class="btn btn-secondary" href="/admin/oauth-readiness">View JSON Audit</a>
      </div>
      <div class="metrics-grid" style="margin-bottom:1rem">
        <div class="metric-tile">
          <div class="metric-label">Least-Privilege Audits</div>
          <div class="metric-value">${readiness.summary.policiesPassing} / ${readiness.summary.policiesChecked}</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">Entra Publisher Verification</div>
          <div class="metric-value" style="font-size:1.1rem">${readiness.entraVerification.ready ? 'Verified' : 'Action Required'}</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">Slack App Directory</div>
          <div class="metric-value" style="font-size:1.1rem">${readiness.slackDirectory.ready ? 'Ready' : `${readiness.slackDirectory.uniqueWorkspaces}/10 Workspaces`}</div>
        </div>
      </div>
      <p class="hint" style="margin-top:0">
        <strong>Entra Graph Explorer fallback:</strong>
        <code>POST ${escapeHtml(readiness.entraVerification.graphEndpoint)}</code>
        with body <code>${escapeHtml(JSON.stringify(readiness.entraVerification.graphPayload))}</code>.
        Domain association: <a href="/.well-known/microsoft-identity-association.json" style="color:#a5b4fc">/.well-known/microsoft-identity-association.json</a>.
      </p>
      <p class="hint">
        <strong>Slack Directory URLs:</strong>
        Icon <code>${escapeHtml(readiness.slackDirectory.iconPresent ? 'OK' : 'Missing')}</code> ·
        Privacy <code>${escapeHtml(readiness.slackDirectory.privacyPolicyPresent ? 'OK' : 'Missing')}</code> ·
        Terms <code>${escapeHtml(readiness.slackDirectory.termsPresent ? 'OK' : 'Missing')}</code> ·
        Support <code>${escapeHtml(readiness.slackDirectory.supportPagePresent ? 'OK' : 'Missing')}</code>
      </p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Scope Audit</th>
              <th>Credentials</th>
              <th>Expected Redirect URI &amp; Findings</th>
            </tr>
          </thead>
          <tbody>
            ${readinessProviderRows}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card" aria-labelledby="promos-heading">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.75rem;margin-bottom:0.85rem">
        <h2 id="promos-heading" style="margin:0">Promo Codes (${promos.length})</h2>
        <button type="button" id="addPromoInlineBtn" class="btn">+ Add Promo Code</button>
      </div>
      <p class="hint" style="margin-top:0;margin-bottom:1rem">
        Create one-off (next month/year) or forever promo codes — either Stripe Checkout discounts or no-credit-card Free Helm Pro grants.
      </p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Status</th>
              <th>Type</th>
              <th>Benefit</th>
              <th>Duration</th>
              <th>Redemptions</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${promoRows}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card" aria-label="Configured providers">
      <h2>Configured Providers (${providers.length})</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Status</th>
              <th>Protocol</th>
              <th>Credentials</th>
              <th>Metrics</th>
              <th>Callback / Start URL</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${providerRows}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card" aria-labelledby="csv-import-heading">
      <h2 id="csv-import-heading">Bulk CSV Import / Update</h2>
      <p class="hint" style="margin-top: -0.4rem; margin-bottom: 1rem;">
        Upload or paste a CSV to create or update providers on mass. Blank <code>clientId</code> / <code>clientSecret</code> cells automatically preserve any existing credentials in Firestore.
      </p>
      <form id="csv-import-form" method="post" action="/admin/providers/import" aria-labelledby="csv-import-heading">
        ${csrfInputHtml}
        <div class="form-grid">
          <div class="field field-full">
            <label for="csvFile">Choose CSV File (optional — loads into the box below)</label>
            <input id="csvFile" type="file" accept=".csv,text/csv" aria-describedby="csv-file-hint" />
            <span id="csv-file-hint" class="hint">Expected columns: <code>${PROVIDER_CSV_HEADERS.join(', ')}</code></span>
            <div id="csvFileStatus" class="status-line" role="status" aria-live="polite"></div>
          </div>

          <div class="field field-full">
            <label for="csvContent">CSV Data <span aria-hidden="true">*</span></label>
            <textarea id="csvContent" name="csvContent" class="csv-input" required spellcheck="false" autocapitalize="none" autocorrect="off" placeholder="${PROVIDER_CSV_HEADERS.join(',')}" aria-describedby="csv-content-hint"></textarea>
            <span id="csv-content-hint" class="hint">Works with or without JavaScript. You can also POST raw <code>text/csv</code> directly to <code>/admin/providers/import</code>.</span>
          </div>
        </div>
        <div class="form-footer">
          <button type="submit" class="btn">Import / Update Providers</button>
          <button type="button" id="clearCsvBtn" class="btn btn-secondary">Clear</button>
        </div>
      </form>
    </section>

    <dialog
      id="provider-dialog"
      class="provider-dialog"
      closedby="any"
      aria-labelledby="provider-form-heading"
      data-auto-open="${editing ? 'true' : 'false'}"
    >
      <div class="dialog-header">
        <div>
          <h1 id="provider-form-heading">${formTitle}</h1>
          <p id="provider-form-subtitle" class="subtitle">${editing ? 'Update credentials and OAuth/API key settings for this provider.' : 'Configure a new OAuth 2.0 or API Key provider in Firestore.'}</p>
        </div>
        <button type="button" id="closeProviderDialogBtn" class="dialog-close" aria-label="Close modal">&times;</button>
      </div>
      <div class="dialog-body">
        <form id="provider-form" method="post" action="/admin/providers" aria-labelledby="provider-form-heading">
          ${csrfInputHtml}
          <div class="form-grid">
            <div class="field">
              <label for="providerId">Provider ID (Firestore Document ID) <span aria-hidden="true">*</span></label>
              <input id="providerId" name="providerId" type="text" required pattern="[a-z0-9_-]+" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="todoist" value="${editing ? escapeHtml(editing.id) : ''}" ${editing ? 'readonly' : ''} autofocus aria-describedby="provider-id-hint" />
              <span id="provider-id-hint" class="hint">Lowercase slug used in <code>?provider=...</code></span>
            </div>

            <div class="field">
              <label for="name">Display Name <span aria-hidden="true">*</span></label>
              <input id="name" name="name" type="text" required placeholder="Todoist" value="${editing ? escapeHtml(editing.name) : ''}" />
            </div>

            <div class="field">
              <label for="authType">Authentication Type</label>
              <select id="authType" name="authType">
                <option value="oauth2" ${!editing || editing.authType === 'oauth2' ? 'selected' : ''}>oauth2 (OAuth 2.0 Authorization Code)</option>
                <option value="api_key" ${editing?.authType === 'api_key' ? 'selected' : ''}>api_key (User-Supplied API Key / PAT)</option>
              </select>
            </div>

            <div class="field">
              <label for="clientId">Client ID</label>
              <input id="clientId" name="clientId" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Optional until ready to enable" value="${editing ? escapeHtml(editing.clientId) : ''}" />
            </div>

            <div class="field">
              <label for="clientSecret">Client Secret</label>
              <input id="clientSecret" name="clientSecret" type="password" autocomplete="new-password" placeholder="${editing ? 'Leave blank to keep existing secret' : 'Optional until ready to enable'}" aria-describedby="client-secret-hint" />
              <span id="client-secret-hint" class="hint">${editing ? 'Leave empty to preserve the currently stored secret.' : 'Stored securely in Firestore.'}</span>
            </div>

            <div class="field">
              <label for="authorizeUrl">Authorize URL</label>
              <input id="authorizeUrl" name="authorizeUrl" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="https://todoist.com/oauth/authorize" value="${editing ? escapeHtml(editing.authorizeUrl) : ''}" aria-describedby="authorize-url-hint" />
              <span id="authorize-url-hint" class="hint">Required for <code>oauth2</code>; leave blank for <code>api_key</code>.</span>
            </div>

            <div class="field">
              <label for="tokenUrl">Token URL</label>
              <input id="tokenUrl" name="tokenUrl" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="https://todoist.com/oauth/access_token" value="${editing ? escapeHtml(editing.tokenUrl) : ''}" />
            </div>

            <div class="field">
              <label for="scopes">Scopes</label>
              <input id="scopes" name="scopes" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="data:read_write, task:add" value="${escapeHtml(scopesValue)}" aria-describedby="scopes-hint" />
              <span id="scopes-hint" class="hint">Comma or space-separated scopes (optional for Notion/API key).</span>
            </div>

            <div class="field">
              <label for="scopeSeparator">Scope Separator</label>
              <input id="scopeSeparator" name="scopeSeparator" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder=" " value="${editing ? escapeHtml(editing.scopeSeparator) : ' '}" aria-describedby="scope-sep-hint" />
              <span id="scope-sep-hint" class="hint">Default is a single space (<code> </code>); use <code>,</code> for Todoist/Slack.</span>
            </div>

            <div class="field">
              <label for="authMethod">Token Auth Method</label>
              <select id="authMethod" name="authMethod">
                <option value="body" ${!editing || editing.authMethod === 'body' ? 'selected' : ''}>body (client_id &amp; client_secret in body)</option>
                <option value="basic_header" ${editing?.authMethod === 'basic_header' ? 'selected' : ''}>basic_header (Authorization: Basic)</option>
              </select>
            </div>

            <div class="field">
              <label for="contentType">Token Request Content-Type</label>
              <select id="contentType" name="contentType">
                <option value="form" ${!editing || editing.contentType === 'form' ? 'selected' : ''}>form (application/x-www-form-urlencoded)</option>
                <option value="json" ${editing?.contentType === 'json' ? 'selected' : ''}>json (application/json)</option>
              </select>
            </div>

            <div class="field">
              <label for="tokenPath">Token Dot-Notation Path</label>
              <input id="tokenPath" name="tokenPath" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="access_token" value="${editing ? escapeHtml(editing.tokenPath) : 'access_token'}" aria-describedby="token-path-hint" />
              <span id="token-path-hint" class="hint">Default <code>access_token</code>; e.g. <code>authed_user.access_token</code> for Slack.</span>
            </div>

            <div class="field">
              <label for="apiKeyDocsUrl">API Key Docs URL (for api_key)</label>
              <input id="apiKeyDocsUrl" name="apiKeyDocsUrl" type="url" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="https://coda.io/account#apiSettings" value="${editing ? escapeHtml(editing.apiKeyDocsUrl) : ''}" />
            </div>

            <div class="field">
              <label for="apiKeyHeader">API Key Header Hint (for api_key)</label>
              <input id="apiKeyHeader" name="apiKeyHeader" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Authorization: Bearer" value="${editing ? escapeHtml(editing.apiKeyHeader) : ''}" />
            </div>

            <div class="field">
              <label>Options</label>
              <label class="checkbox-label" for="pkce">
                <input id="pkce" name="pkce" type="checkbox" ${editing?.pkce ? 'checked' : ''} />
                <span>Enable PKCE (S256) — required for Airtable</span>
              </label>
              <label class="checkbox-label" for="enabled">
                <input id="enabled" name="enabled" type="checkbox" ${!editing || editing.enabled ? 'checked' : ''} />
                <span>Provider enabled</span>
              </label>
            </div>

            <div class="field field-full">
              <label for="extraAuthParams">Extra Auth Params (JSON Object)</label>
              <textarea id="extraAuthParams" name="extraAuthParams" spellcheck="false" autocorrect="off" autocapitalize="none" aria-describedby="extra-params-hint">${escapeHtml(extraParamsValue)}</textarea>
              <span id="extra-params-hint" class="hint">Example: <code>{"owner": "user"}</code> for Notion or <code>{"access_type": "offline", "prompt": "consent"}</code> for Google.</span>
            </div>
          </div>

          <div class="form-footer dialog-footer">
            <button type="button" id="cancelProviderDialogBtn" class="btn btn-secondary">Cancel</button>
            <button type="submit" id="providerSubmitBtn" class="btn">${editing ? 'Save Changes' : 'Create Provider'}</button>
          </div>
        </form>
      </div>
    </dialog>

    <dialog
      id="promo-dialog"
      class="provider-dialog"
      closedby="any"
      aria-labelledby="promo-form-heading"
      data-auto-open="${editingPromo ? 'true' : 'false'}"
    >
      <div class="dialog-header">
        <div>
          <h1 id="promo-form-heading">${promoFormTitle}</h1>
          <p id="promo-form-subtitle" class="subtitle">${editingPromo ? 'Update promo code rules, limits, or status.' : 'Create a Stripe discount or a no-credit-card Free Helm Pro promo code.'}</p>
        </div>
        <button type="button" id="closePromoDialogBtn" class="dialog-close" aria-label="Close modal">&times;</button>
      </div>
      <div class="dialog-body">
        <form id="promo-form" method="post" action="/admin/promo-codes" aria-labelledby="promo-form-heading">
          ${csrfInputHtml}
          <div class="form-grid">
            <div class="field">
              <label for="promoCode">Promo Code <span aria-hidden="true">*</span></label>
              <input id="promoCode" name="code" type="text" required pattern="[A-Za-z0-9_-]{3,40}" autocorrect="off" autocapitalize="characters" spellcheck="false" placeholder="LAUNCH50 or VIPFREE" value="${editingPromo ? escapeHtml(editingPromo.code) : ''}" ${editingPromo ? 'readonly' : ''} aria-describedby="promo-code-hint" />
              <span id="promo-code-hint" class="hint">3–40 characters (letters, numbers, <code>-</code>, <code>_</code>). Stored uppercase.</span>
            </div>

            <div class="field">
              <label for="promoDescription">Public Description</label>
              <input id="promoDescription" name="description" type="text" maxlength="180" placeholder="50% off your first year" value="${editingPromo ? escapeHtml(editingPromo.description) : ''}" />
            </div>

            <div class="field field-full">
              <fieldset class="radio-fieldset">
                <legend>Promo Type</legend>
                <label class="radio-option">
                  <input type="radio" name="kind" value="discount" ${!editingPromo || editingPromo.kind === 'discount' ? 'checked' : ''} />
                  <span>Stripe Discount (% or fixed amount off)</span>
                </label>
                <label class="radio-option">
                  <input type="radio" name="kind" value="free_pro" ${editingPromo?.kind === 'free_pro' ? 'checked' : ''} />
                  <span>Free Helm Pro (no credit card required)</span>
                </label>
              </fieldset>
            </div>

            <div class="field field-full">
              <fieldset class="radio-fieldset">
                <legend>Duration</legend>
                <label class="radio-option">
                  <input type="radio" name="duration" value="once" ${!editingPromo || editingPromo.duration === 'once' ? 'checked' : ''} />
                  <span>One-off (next month / year)</span>
                </label>
                <label class="radio-option">
                  <input type="radio" name="duration" value="forever" ${editingPromo?.duration === 'forever' ? 'checked' : ''} />
                  <span>Forever</span>
                </label>
                <label class="radio-option" id="promoDurationRepeatingWrap">
                  <input type="radio" name="duration" value="repeating" ${editingPromo?.duration === 'repeating' ? 'checked' : ''} />
                  <span>Repeating (N months — Stripe discount only)</span>
                </label>
              </fieldset>
            </div>

            <!-- Discount-only fields -->
            <div class="field promo-discount-field">
              <label for="promoDiscountType">Discount Type</label>
              <select id="promoDiscountType" name="discountType">
                <option value="percent" ${!editingPromo || editingPromo.discountType !== 'amount' ? 'selected' : ''}>Percentage off (%)</option>
                <option value="amount" ${editingPromo?.discountType === 'amount' ? 'selected' : ''}>Fixed amount off ($/£/€)</option>
              </select>
            </div>

            <div class="field promo-discount-field promo-percent-field">
              <label for="promoPercentOff">Percent Off (1–100)</label>
              <input id="promoPercentOff" name="percentOff" type="number" min="1" max="100" step="0.01" placeholder="50" value="${editingPromo?.percentOff ?? ''}" />
            </div>

            <div class="field promo-discount-field promo-amount-field" hidden>
              <label for="promoAmountOff">Fixed Amount Off</label>
              <input id="promoAmountOff" name="amountOff" type="number" min="0.5" step="0.01" placeholder="5" value="${editingPromo?.amountOff ?? ''}" />
            </div>

            <div class="field promo-discount-field promo-amount-field" hidden>
              <label for="promoAmountOffCurrency">Amount Currency</label>
              <select id="promoAmountOffCurrency" name="amountOffCurrency">
                <option value="" ${!editingPromo?.amountOffCurrency ? 'selected' : ''}>Any supported currency (same nominal amount)</option>
                <option value="USD" ${editingPromo?.amountOffCurrency === 'USD' ? 'selected' : ''}>USD ($) only</option>
                <option value="GBP" ${editingPromo?.amountOffCurrency === 'GBP' ? 'selected' : ''}>GBP (£) only</option>
                <option value="EUR" ${editingPromo?.amountOffCurrency === 'EUR' ? 'selected' : ''}>EUR (€) only</option>
              </select>
            </div>

            <div class="field promo-repeating-field" hidden>
              <label for="promoDurationInMonths">Repeating Months</label>
              <input id="promoDurationInMonths" name="durationInMonths" type="number" min="1" max="36" placeholder="3" value="${editingPromo?.durationInMonths ?? ''}" />
            </div>

            <div class="field promo-discount-field">
              <label>Applicable Billing Plans</label>
              <label class="checkbox-label" for="promoIntervalAnnual">
                <input id="promoIntervalAnnual" name="intervalAnnual" type="checkbox" ${!editingPromo || editingPromo.applicableIntervals.includes('annual') ? 'checked' : ''} />
                <span>Annual plan</span>
              </label>
              <label class="checkbox-label" for="promoIntervalMonthly">
                <input id="promoIntervalMonthly" name="intervalMonthly" type="checkbox" ${!editingPromo || editingPromo.applicableIntervals.includes('monthly') ? 'checked' : ''} />
                <span>Monthly plan</span>
              </label>
            </div>

            <div class="field promo-discount-field">
              <label for="promoStripeCouponId">Existing Stripe Coupon ID (optional)</label>
              <input id="promoStripeCouponId" name="stripeCouponId" type="text" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Leave blank to auto-create in Stripe" value="${editingPromo?.stripeCouponId ? escapeHtml(editingPromo.stripeCouponId) : ''}" />
              <span class="hint">Auto-created and cached on first checkout if left blank.</span>
            </div>

            <div class="field promo-discount-field">
              <label>Trial Behavior</label>
              <label class="checkbox-label" for="promoSkipTrial">
                <input id="promoSkipTrial" name="skipTrial" type="checkbox" ${editingPromo?.skipTrial ? 'checked' : ''} />
                <span>Skip 30-day free trial (apply discount immediately)</span>
              </label>
            </div>

            <!-- Free Pro (one-off) fields -->
            <div class="field promo-free-once-field" hidden>
              <label for="promoFreeDurationCount">Free Pro Length</label>
              <input id="promoFreeDurationCount" name="freeDurationCount" type="number" min="1" max="120" value="${editingPromo?.freeDurationCount ?? 1}" />
            </div>

            <div class="field promo-free-once-field" hidden>
              <label for="promoFreeDurationUnit">Free Pro Unit</label>
              <select id="promoFreeDurationUnit" name="freeDurationUnit">
                <option value="month" ${!editingPromo || editingPromo.freeDurationUnit === 'month' ? 'selected' : ''}>Month(s)</option>
                <option value="year" ${editingPromo?.freeDurationUnit === 'year' ? 'selected' : ''}>Year(s)</option>
                <option value="days" ${editingPromo?.freeDurationUnit === 'days' ? 'selected' : ''}>Day(s)</option>
              </select>
            </div>

            <!-- Shared lifecycle fields -->
            <div class="field">
              <label for="promoMaxRedemptions">Max Redemptions</label>
              <input id="promoMaxRedemptions" name="maxRedemptions" type="number" min="1" placeholder="Unlimited" value="${editingPromo?.maxRedemptions ?? ''}" />
            </div>

            <div class="field">
              <label for="promoExpiresAt">Code Expires On (UTC)</label>
              <input id="promoExpiresAt" name="expiresAt" type="date" value="${escapeHtml(promoExpiresValue)}" />
            </div>

            <div class="field">
              <label>Status</label>
              <label class="checkbox-label" for="promoEnabled">
                <input id="promoEnabled" name="enabled" type="checkbox" ${!editingPromo || editingPromo.enabled ? 'checked' : ''} />
                <span>Promo code enabled</span>
              </label>
            </div>
          </div>

          <div class="form-footer dialog-footer">
            <button type="button" id="cancelPromoDialogBtn" class="btn btn-secondary">Cancel</button>
            <button type="submit" id="promoSubmitBtn" class="btn">${editingPromo ? 'Save Promo Code' : 'Create Promo Code'}</button>
          </div>
        </form>
      </div>
    </dialog>
  </div>

  <script id="providers-data" type="application/json">${serializeJsonForScript(clientProviders)}</script>
  <script id="promos-data" type="application/json">${serializeJsonForScript(promos)}</script>
  <script>
    (function () {
      const fileInput = document.getElementById('csvFile');
      const csvTextarea = document.getElementById('csvContent');
      const fileStatus = document.getElementById('csvFileStatus');
      const clearBtn = document.getElementById('clearCsvBtn');

      if (fileInput && csvTextarea && fileStatus) {
        fileInput.addEventListener('change', async () => {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          try {
            const text = await file.text();
            csvTextarea.value = text;
            const lineCount = text.split(/\\r?\\n/).filter((l) => l.trim().length > 0).length;
            const dataRows = Math.max(0, lineCount - 1);
            fileStatus.textContent = 'Loaded "' + file.name + '" (' + dataRows + ' provider row' + (dataRows === 1 ? '' : 's') + '). Click "Import / Update Providers" to apply.';
          } catch {
            fileStatus.textContent = 'Could not read the selected file.';
          }
        });
      }

      if (clearBtn && csvTextarea && fileInput && fileStatus) {
        clearBtn.addEventListener('click', () => {
          csvTextarea.value = '';
          fileInput.value = '';
          fileStatus.textContent = '';
          csvTextarea.focus();
        });
      }

      document.querySelectorAll('.delete-provider-form').forEach((form) => {
        form.addEventListener('submit', (e) => {
          const id = form.getAttribute('data-provider-id') || 'this provider';
          if (!window.confirm('Delete provider "' + id + '"?')) {
            e.preventDefault();
          }
        });
      });

      const dialog = document.getElementById('provider-dialog');
      const providersDataEl = document.getElementById('providers-data');
      const addProviderBtn = document.getElementById('addProviderBtn');
      const closeBtn = document.getElementById('closeProviderDialogBtn');
      const cancelBtn = document.getElementById('cancelProviderDialogBtn');
      const headingEl = document.getElementById('provider-form-heading');
      const subtitleEl = document.getElementById('provider-form-subtitle');
      const submitBtn = document.getElementById('providerSubmitBtn');
      const secretHintEl = document.getElementById('client-secret-hint');

      const fields = {
        providerId: document.getElementById('providerId'),
        name: document.getElementById('name'),
        authType: document.getElementById('authType'),
        clientId: document.getElementById('clientId'),
        clientSecret: document.getElementById('clientSecret'),
        authorizeUrl: document.getElementById('authorizeUrl'),
        tokenUrl: document.getElementById('tokenUrl'),
        scopes: document.getElementById('scopes'),
        scopeSeparator: document.getElementById('scopeSeparator'),
        authMethod: document.getElementById('authMethod'),
        contentType: document.getElementById('contentType'),
        tokenPath: document.getElementById('tokenPath'),
        apiKeyDocsUrl: document.getElementById('apiKeyDocsUrl'),
        apiKeyHeader: document.getElementById('apiKeyHeader'),
        pkce: document.getElementById('pkce'),
        enabled: document.getElementById('enabled'),
        extraAuthParams: document.getElementById('extraAuthParams'),
      };

      const providerMap = new Map();
      if (providersDataEl && providersDataEl.textContent) {
        try {
          const list = JSON.parse(providersDataEl.textContent);
          if (Array.isArray(list)) {
            for (const p of list) {
              if (p && typeof p.id === 'string') {
                providerMap.set(p.id, p);
              }
            }
          }
        } catch {
          // Fallback to server-side navigation if JSON parse fails
        }
      }

      function openAddModal() {
        if (!dialog) return;
        headingEl.textContent = 'Add Provider';
        subtitleEl.textContent = 'Configure a new OAuth 2.0 or API Key provider in Firestore.';
        submitBtn.textContent = 'Create Provider';

        fields.providerId.value = '';
        fields.providerId.readOnly = false;
        fields.name.value = '';
        fields.authType.value = 'oauth2';
        fields.clientId.value = '';
        fields.clientSecret.value = '';
        fields.clientSecret.placeholder = 'Optional until ready to enable';
        secretHintEl.textContent = 'Stored securely in Firestore.';
        fields.authorizeUrl.value = '';
        fields.tokenUrl.value = '';
        fields.scopes.value = '';
        fields.scopeSeparator.value = ' ';
        fields.authMethod.value = 'body';
        fields.contentType.value = 'form';
        fields.tokenPath.value = 'access_token';
        fields.apiKeyDocsUrl.value = '';
        fields.apiKeyHeader.value = '';
        fields.pkce.checked = false;
        fields.enabled.checked = true;
        fields.extraAuthParams.value = '{}';

        dialog.showModal();
        fields.providerId.focus();
      }

      function openEditModal(provider) {
        if (!dialog || !provider) return;
        headingEl.textContent = 'Edit Provider: ' + provider.name;
        subtitleEl.textContent = 'Update credentials and OAuth/API key settings for this provider.';
        submitBtn.textContent = 'Save Changes';

        fields.providerId.value = provider.id || '';
        fields.providerId.readOnly = true;
        fields.name.value = provider.name || '';
        fields.authType.value = provider.authType === 'api_key' ? 'api_key' : 'oauth2';
        fields.clientId.value = provider.clientId || '';
        fields.clientSecret.value = '';
        fields.clientSecret.placeholder = provider.hasClientSecret
          ? 'Leave blank to keep existing secret'
          : 'Optional until ready to enable';
        secretHintEl.textContent = provider.hasClientSecret
          ? 'Leave empty to preserve the currently stored secret.'
          : 'Stored securely in Firestore.';
        fields.authorizeUrl.value = provider.authorizeUrl || '';
        fields.tokenUrl.value = provider.tokenUrl || '';
        fields.scopes.value = Array.isArray(provider.scopes) ? provider.scopes.join(', ') : '';
        fields.scopeSeparator.value = provider.scopeSeparator || ' ';
        fields.authMethod.value = provider.authMethod === 'basic_header' ? 'basic_header' : 'body';
        fields.contentType.value = provider.contentType === 'json' ? 'json' : 'form';
        fields.tokenPath.value = provider.tokenPath || 'access_token';
        fields.apiKeyDocsUrl.value = provider.apiKeyDocsUrl || '';
        fields.apiKeyHeader.value = provider.apiKeyHeader || '';
        fields.pkce.checked = Boolean(provider.pkce);
        fields.enabled.checked = Boolean(provider.enabled);
        fields.extraAuthParams.value = JSON.stringify(provider.extraAuthParams || {}, null, 2);

        dialog.showModal();
        fields.clientId.focus();
      }

      if (addProviderBtn) {
        addProviderBtn.addEventListener('click', () => {
          openAddModal();
        });
      }

      document.querySelectorAll('.edit-provider-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          const id = btn.getAttribute('data-provider-id');
          const provider = id ? providerMap.get(id) : null;
          if (!provider || !dialog) return;
          e.preventDefault();
          openEditModal(provider);
        });
      });

      if (closeBtn && dialog) {
        closeBtn.addEventListener('click', () => dialog.close('cancel'));
      }
      if (cancelBtn && dialog) {
        cancelBtn.addEventListener('click', () => dialog.close('cancel'));
      }

      if (dialog) {
        dialog.addEventListener('close', () => {
          dialog.returnValue = '';
          const url = new URL(window.location.href);
          if (url.searchParams.has('edit')) {
            url.searchParams.delete('edit');
            window.history.replaceState({}, '', url.pathname + (url.search || ''));
          }
        });

        // Fallback light-dismiss for browsers without native closedby support (e.g. Safari)
        if (!('closedBy' in HTMLDialogElement.prototype)) {
          const outside = (e) => {
            const r = dialog.getBoundingClientRect();
            return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
          };
          let pressedOutside = false;
          dialog.addEventListener('pointerdown', (e) => {
            pressedOutside = outside(e);
          });
          dialog.addEventListener('pointerup', (e) => {
            if (pressedOutside && outside(e)) {
              dialog.close('cancel');
            }
          });
        }

        if (dialog.getAttribute('data-auto-open') === 'true') {
          dialog.showModal();
        }
      }

      // ---- Promo Codes Modal ----
      const promoDialog = document.getElementById('promo-dialog');
      const promosDataEl = document.getElementById('promos-data');
      const addPromoBtn = document.getElementById('addPromoBtn');
      const addPromoInlineBtn = document.getElementById('addPromoInlineBtn');
      const closePromoBtn = document.getElementById('closePromoDialogBtn');
      const cancelPromoBtn = document.getElementById('cancelPromoDialogBtn');
      const promoHeadingEl = document.getElementById('promo-form-heading');
      const promoSubtitleEl = document.getElementById('promo-form-subtitle');
      const promoSubmitBtn = document.getElementById('promoSubmitBtn');
      const promoForm = document.getElementById('promo-form');

      const promoMap = new Map();
      if (promosDataEl && promosDataEl.textContent) {
        try {
          const list = JSON.parse(promosDataEl.textContent);
          if (Array.isArray(list)) {
            for (const item of list) {
              if (item && typeof item.code === 'string') {
                promoMap.set(item.code, item);
              }
            }
          }
        } catch {
          // Fallback to server navigation
        }
      }

      document.querySelectorAll('.delete-promo-form').forEach((form) => {
        form.addEventListener('submit', (e) => {
          const code = form.getAttribute('data-promo-code') || 'this promo code';
          if (!window.confirm('Delete promo code "' + code + '"?')) {
            e.preventDefault();
          }
        });
      });

      function syncPromoFormVisibility() {
        if (!promoForm) return;
        const kind = promoForm.querySelector('input[name="kind"]:checked')?.value || 'discount';
        const duration = promoForm.querySelector('input[name="duration"]:checked')?.value || 'once';
        const discountType = document.getElementById('promoDiscountType')?.value || 'percent';

        const repeatingWrap = document.getElementById('promoDurationRepeatingWrap');
        if (repeatingWrap) {
          repeatingWrap.hidden = kind === 'free_pro';
          if (kind === 'free_pro' && duration === 'repeating') {
            const onceRadio = promoForm.querySelector('input[name="duration"][value="once"]');
            if (onceRadio) onceRadio.checked = true;
          }
        }

        const effectiveDuration = promoForm.querySelector('input[name="duration"]:checked')?.value || 'once';

        promoForm.querySelectorAll('.promo-discount-field').forEach((el) => {
          el.hidden = kind !== 'discount';
        });
        if (kind === 'discount') {
          promoForm.querySelectorAll('.promo-percent-field').forEach((el) => {
            el.hidden = discountType !== 'percent';
          });
          promoForm.querySelectorAll('.promo-amount-field').forEach((el) => {
            el.hidden = discountType !== 'amount';
          });
        }
        promoForm.querySelectorAll('.promo-repeating-field').forEach((el) => {
          el.hidden = !(kind === 'discount' && effectiveDuration === 'repeating');
        });
        promoForm.querySelectorAll('.promo-free-once-field').forEach((el) => {
          el.hidden = !(kind === 'free_pro' && effectiveDuration === 'once');
        });
      }

      if (promoForm) {
        promoForm.addEventListener('change', syncPromoFormVisibility);
        syncPromoFormVisibility();
      }

      function openAddPromoModal() {
        if (!promoDialog || !promoForm) return;
        promoHeadingEl.textContent = 'Add Promo Code';
        promoSubtitleEl.textContent = 'Create a Stripe discount or a no-credit-card Free Helm Pro promo code.';
        promoSubmitBtn.textContent = 'Create Promo Code';

        const codeInput = document.getElementById('promoCode');
        codeInput.value = '';
        codeInput.readOnly = false;
        document.getElementById('promoDescription').value = '';
        promoForm.querySelector('input[name="kind"][value="discount"]').checked = true;
        promoForm.querySelector('input[name="duration"][value="once"]').checked = true;
        document.getElementById('promoDiscountType').value = 'percent';
        document.getElementById('promoPercentOff').value = '';
        document.getElementById('promoAmountOff').value = '';
        document.getElementById('promoAmountOffCurrency').value = '';
        document.getElementById('promoDurationInMonths').value = '';
        document.getElementById('promoIntervalAnnual').checked = true;
        document.getElementById('promoIntervalMonthly').checked = true;
        document.getElementById('promoSkipTrial').checked = false;
        document.getElementById('promoStripeCouponId').value = '';
        document.getElementById('promoFreeDurationCount').value = '1';
        document.getElementById('promoFreeDurationUnit').value = 'month';
        document.getElementById('promoMaxRedemptions').value = '';
        document.getElementById('promoExpiresAt').value = '';
        document.getElementById('promoEnabled').checked = true;

        syncPromoFormVisibility();
        promoDialog.showModal();
        codeInput.focus();
      }

      function openEditPromoModal(promo) {
        if (!promoDialog || !promoForm || !promo) return;
        promoHeadingEl.textContent = 'Edit Promo Code: ' + promo.code;
        promoSubtitleEl.textContent = 'Update promo code rules, limits, or status.';
        promoSubmitBtn.textContent = 'Save Promo Code';

        const codeInput = document.getElementById('promoCode');
        codeInput.value = promo.code || '';
        codeInput.readOnly = true;
        document.getElementById('promoDescription').value = promo.description || '';
        const kindRadio = promoForm.querySelector('input[name="kind"][value="' + (promo.kind === 'free_pro' ? 'free_pro' : 'discount') + '"]');
        if (kindRadio) kindRadio.checked = true;
        const durRadio = promoForm.querySelector('input[name="duration"][value="' + (promo.duration || 'once') + '"]');
        if (durRadio) durRadio.checked = true;
        document.getElementById('promoDiscountType').value = promo.discountType === 'amount' ? 'amount' : 'percent';
        document.getElementById('promoPercentOff').value = promo.percentOff != null ? String(promo.percentOff) : '';
        document.getElementById('promoAmountOff').value = promo.amountOff != null ? String(promo.amountOff) : '';
        document.getElementById('promoAmountOffCurrency').value = promo.amountOffCurrency || '';
        document.getElementById('promoDurationInMonths').value = promo.durationInMonths != null ? String(promo.durationInMonths) : '';
        const intervals = Array.isArray(promo.applicableIntervals) ? promo.applicableIntervals : ['monthly', 'annual'];
        document.getElementById('promoIntervalAnnual').checked = intervals.includes('annual');
        document.getElementById('promoIntervalMonthly').checked = intervals.includes('monthly');
        document.getElementById('promoSkipTrial').checked = Boolean(promo.skipTrial);
        document.getElementById('promoStripeCouponId').value = promo.stripeCouponId || '';
        document.getElementById('promoFreeDurationCount').value = promo.freeDurationCount != null ? String(promo.freeDurationCount) : '1';
        document.getElementById('promoFreeDurationUnit').value = promo.freeDurationUnit || 'month';
        document.getElementById('promoMaxRedemptions').value = promo.maxRedemptions != null ? String(promo.maxRedemptions) : '';
        document.getElementById('promoExpiresAt').value = promo.expiresAt ? String(promo.expiresAt).slice(0, 10) : '';
        document.getElementById('promoEnabled').checked = Boolean(promo.enabled);

        syncPromoFormVisibility();
        promoDialog.showModal();
        document.getElementById('promoDescription').focus();
      }

      if (addPromoBtn) addPromoBtn.addEventListener('click', openAddPromoModal);
      if (addPromoInlineBtn) addPromoInlineBtn.addEventListener('click', openAddPromoModal);

      document.querySelectorAll('.edit-promo-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          const code = btn.getAttribute('data-promo-code');
          const promo = code ? promoMap.get(code) : null;
          if (!promo || !promoDialog) return;
          e.preventDefault();
          openEditPromoModal(promo);
        });
      });

      if (closePromoBtn && promoDialog) {
        closePromoBtn.addEventListener('click', () => promoDialog.close('cancel'));
      }
      if (cancelPromoBtn && promoDialog) {
        cancelPromoBtn.addEventListener('click', () => promoDialog.close('cancel'));
      }

      if (promoDialog) {
        promoDialog.addEventListener('close', () => {
          promoDialog.returnValue = '';
          const url = new URL(window.location.href);
          if (url.searchParams.has('editPromo')) {
            url.searchParams.delete('editPromo');
            window.history.replaceState({}, '', url.pathname + (url.search || ''));
          }
        });

        if (!('closedBy' in HTMLDialogElement.prototype)) {
          const outsidePromo = (e) => {
            const r = promoDialog.getBoundingClientRect();
            return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
          };
          let pressedOutsidePromo = false;
          promoDialog.addEventListener('pointerdown', (e) => {
            pressedOutsidePromo = outsidePromo(e);
          });
          promoDialog.addEventListener('pointerup', (e) => {
            if (pressedOutsidePromo && outsidePromo(e)) {
              promoDialog.close('cancel');
            }
          });
        }

        if (promoDialog.getAttribute('data-auto-open') === 'true') {
          promoDialog.showModal();
        }
      }
    })();
  </script>
</body>
</html>`;
}

export function createAdminRouter(): Router {
  const router = Router();

  router.use(basicAuthMiddleware);
  router.use(express.urlencoded({ extended: false, limit: '2mb' }));
  router.use(express.text({ type: ['text/csv', 'text/plain'], limit: '2mb' }));
  router.use((req: Request, res: Response, next) => {
    if (
      req.method !== 'POST' &&
      req.method !== 'PUT' &&
      req.method !== 'DELETE' &&
      req.method !== 'PATCH'
    ) {
      next();
      return;
    }

    const secFetchSite = (req.get('sec-fetch-site') ?? '').trim().toLowerCase();
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      res.status(403).send('Forbidden cross-site admin request.');
      return;
    }

    const origin = (req.get('origin') ?? '').trim();
    if (origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        res.status(403).send('Invalid Origin header.');
        return;
      }
      const expectedHost = (req.get('host') ?? '').trim().toLowerCase();
      if (!expectedHost || originHost !== expectedHost) {
        res.status(403).send('Forbidden cross-origin admin request.');
        return;
      }
    }

    const isRawCsv = typeof req.body === 'string';
    const isBrowserInitiated = Boolean(secFetchSite || origin);
    if (isRawCsv && !isBrowserInitiated && req.path === '/providers/import') {
      next();
      return;
    }

    const headerToken = req.get('x-csrf-token');
    const bodyToken =
      typeof req.body === 'object' && req.body !== null
        ? (req.body as Record<string, unknown>)._csrf
        : undefined;
    if (!verifyAdminCsrfToken(headerToken ?? bodyToken)) {
      res.status(403).send('Invalid or expired CSRF token. Reload /admin and retry.');
      return;
    }

    next();
  });

  router.get('/', async (req: Request, res: Response) => {
    const editId = typeof req.query.edit === 'string' ? req.query.edit.trim() : '';
    const editPromoCode =
      typeof req.query.editPromo === 'string' ? normalizePromoCode(req.query.editPromo) : '';
    const notice = typeof req.query.notice === 'string' ? req.query.notice : undefined;
    const error = typeof req.query.error === 'string' ? req.query.error : undefined;

    const emptyMetrics: ConnectionMetricsSummary = {
      totalConnections: 0,
      last7Days: 0,
      last30Days: 0,
    };

    try {
      const [providers, promos, metrics] = await Promise.all([
        listProviders(),
        listPromoCodes().catch((err) => {
          console.error('[admin] Failed to load promo codes:', err);
          return [] as PromoCodeDocument[];
        }),
        getConnectionMetricsSummary().catch((err) => {
          console.error('[admin] Failed to load connection metrics:', err);
          return emptyMetrics;
        }),
      ]);
      const editing = editId ? (providers.find((p) => p.id === editId) ?? null) : null;
      const editingPromo = editPromoCode
        ? (promos.find((p) => p.code === editPromoCode) ?? null)
        : null;
      const host = req.get('host') ?? 'auth.example.com';

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).type('html').send(
        renderAdminPage({
          providers,
          editing,
          promos,
          editingPromo,
          metrics,
          host,
          csrfToken: createAdminCsrfToken(),
          notice,
          error,
        }),
      );
    } catch (err) {
      console.error('[admin] Failed to list providers:', err);
      res.status(500).type('html').send(
        renderAdminPage({
          providers: [],
          editing: null,
          promos: [],
          editingPromo: null,
          metrics: emptyMetrics,
          host: req.get('host') ?? 'auth.example.com',
          csrfToken: createAdminCsrfToken(),
          error: 'Could not load providers from Firestore. Check GCP credentials and Firestore setup.',
        }),
      );
    }
  });

  router.get('/oauth-readiness', async (_req: Request, res: Response) => {
    try {
      const [providers, slackWorkspaces] = await Promise.all([
        listProviders(),
        getSlackWorkspaceCount().catch(() => 0),
      ]);
      const report = auditOAuthReadiness({
        liveProviders: providers,
        publicDir,
        uniqueSlackWorkspaces: slackWorkspaces,
        applicationObjectId: config.entraApplicationObjectId,
        mpnId: config.entraMpnId,
        associatedAppIds: config.entraAssociatedAppIds,
        publisherVerified: config.entraPublisherVerified,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(report);
    } catch (err) {
      console.error('[admin] Failed to build OAuth readiness report:', err);
      res.status(500).json({ error: 'readiness_failed', message: 'Could not evaluate live Firestore OAuth readiness.' });
    }
  });

  router.get('/providers/export.csv', async (req: Request, res: Response) => {
    try {
      const includeClientId = req.query.includeClientId === 'true';
      const providers = await listProviders();
      const csv = serializeProvidersCsv(providers, { includeClientId });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment; filename="helm-providers.csv"');
      res.status(200).type('text/csv; charset=utf-8').send(csv);
    } catch (err) {
      console.error('[admin] Failed to export providers CSV:', err);
      res.redirect(303, '/admin?error=Failed+to+export+providers+CSV.');
    }
  });

  router.post('/providers/import', async (req: Request, res: Response) => {
    const isRawCsv = typeof req.body === 'string';
    const csvText = isRawCsv
      ? req.body
      : typeof req.body?.csvContent === 'string'
        ? req.body.csvContent
        : '';

    if (!csvText.trim()) {
      if (isRawCsv) {
        res.status(400).json({ error: 'empty_csv', message: 'CSV body is empty.' });
        return;
      }
      res.redirect(303, '/admin?error=Please+select+or+paste+a+CSV+before+importing.');
      return;
    }

    const parsed = parseProvidersCsv(csvText);
    if (parsed.rows.length === 0 && parsed.errors.length > 0) {
      const summary = parsed.errors
        .slice(0, 3)
        .map((e) => `Row ${e.rowNumber}${e.providerId ? ` (${e.providerId})` : ''}: ${e.message}`)
        .join(' | ');
      if (isRawCsv) {
        res.status(400).json({ error: 'invalid_csv', errors: parsed.errors });
        return;
      }
      res.redirect(303, `/admin?error=${encodeURIComponent(summary)}`);
      return;
    }

    try {
      let created = 0;
      let updated = 0;

      for (const row of parsed.rows) {
        if (row.providerId === 'google_calendar') {
          const scopeCheck = validateGoogleCalendarScopes(row.data.scopes);
          if (!scopeCheck.ok) {
            const reasons: string[] = [];
            if (scopeCheck.disallowedScopes.length > 0) {
              reasons.push(
                `disallowed broad/unused scope(s): ${scopeCheck.disallowedScopes.join(', ')}`,
              );
            }
            if (scopeCheck.missingRequiredScopes.length > 0) {
              reasons.push(
                `missing required scope(s): ${scopeCheck.missingRequiredScopes.join(', ')}`,
              );
            }
            parsed.errors.push({
              rowNumber: row.rowNumber,
              providerId: row.providerId,
              message: `Google Calendar scopes must be minimal (${GOOGLE_CALENDAR_MINIMAL_SCOPES.join(' ')}): ${reasons.join('; ')}.`,
            });
            continue;
          }
        }

        const existing = await getProvider(row.providerId);
        const mergedClientId = row.data.clientId || existing?.clientId || '';
        const mergedClientSecret = row.data.clientSecret || existing?.clientSecret || '';
        const mergedEnabled = row.enabledExplicit
          ? row.data.enabled
          : existing
            ? existing.enabled
            : row.data.enabled;

        if (!config.enableRestrictedGoogleScopes) {
          const restrictedScopes = [
            ...findRestrictedGoogleScopes(row.data.scopes),
            ...findRestrictedGoogleScopesInExtraParams(row.data.extraAuthParams),
          ];
          if (restrictedScopes.length > 0) {
            parsed.errors.push({
              rowNumber: row.rowNumber,
              providerId: row.providerId,
              message: `Restricted Google OAuth scopes (${restrictedScopes.join(', ')}) are blocked while ENABLE_RESTRICTED_GOOGLE_SCOPES=false.`,
            });
            continue;
          }
          if (mergedEnabled && isRestrictedGoogleProviderId(row.providerId)) {
            parsed.errors.push({
              rowNumber: row.rowNumber,
              providerId: row.providerId,
              message: `Provider "${row.providerId}" cannot be enabled while ENABLE_RESTRICTED_GOOGLE_SCOPES=false.`,
            });
            continue;
          }
        }

        if (!isSafeHttpUrlOrEmpty(row.data.apiKeyDocsUrl)) {
          parsed.errors.push({
            rowNumber: row.rowNumber,
            providerId: row.providerId,
            message: 'API Key Docs URL must be an https:// or http:// URL without embedded credentials.',
          });
          continue;
        }

        await upsertProvider(row.providerId, {
          ...row.data,
          clientId: mergedClientId,
          clientSecret: mergedClientSecret,
          enabled: mergedEnabled,
        });

        if (existing) {
          updated += 1;
        } else {
          created += 1;
        }
      }

      if (isRawCsv) {
        res.status(200).json({
          imported: parsed.rows.length,
          created,
          updated,
          errors: parsed.errors,
        });
        return;
      }

      const noticeMsg = `Imported ${parsed.rows.length} provider${parsed.rows.length === 1 ? '' : 's'} (${created} created, ${updated} updated).`;
      if (parsed.errors.length > 0) {
        const errSummary = parsed.errors
          .slice(0, 3)
          .map((e) => `Row ${e.rowNumber}: ${e.message}`)
          .join(' | ');
        res.redirect(
          303,
          `/admin?notice=${encodeURIComponent(noticeMsg)}&error=${encodeURIComponent(
            `${parsed.errors.length} row(s) skipped — ${errSummary}`,
          )}`,
        );
        return;
      }

      res.redirect(303, `/admin?notice=${encodeURIComponent(noticeMsg)}`);
    } catch (err) {
      console.error('[admin] Failed to import CSV:', err);
      if (isRawCsv) {
        res.status(500).json({ error: 'import_failed', message: 'Failed to save CSV rows to Firestore.' });
        return;
      }
      res.redirect(303, '/admin?error=Failed+to+import+CSV+into+Firestore.');
    }
  });

  router.post('/providers', async (req: Request, res: Response) => {
    const parsed = providerFormSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid form input.';
      res.redirect(303, `/admin?error=${encodeURIComponent(firstIssue)}`);
      return;
    }

    const input = parsed.data;

    if (!isSafeHttpUrlOrEmpty(input.apiKeyDocsUrl)) {
      res.redirect(
        303,
        `/admin?edit=${encodeURIComponent(input.providerId)}&error=${encodeURIComponent(
          'API Key Docs URL must be an https:// or http:// URL without embedded credentials.',
        )}`,
      );
      return;
    }

    if (input.authType === 'oauth2') {
      if (!input.authorizeUrl || !isValidUrlOrPlaceholder(input.authorizeUrl)) {
        res.redirect(
          303,
          `/admin?edit=${encodeURIComponent(input.providerId)}&error=${encodeURIComponent(
            'Authorize URL must be a valid URL for OAuth 2.0 providers.',
          )}`,
        );
        return;
      }
      if (!input.tokenUrl || !isValidUrlOrPlaceholder(input.tokenUrl)) {
        res.redirect(
          303,
          `/admin?edit=${encodeURIComponent(input.providerId)}&error=${encodeURIComponent(
            'Token URL must be a valid URL for OAuth 2.0 providers.',
          )}`,
        );
        return;
      }
    }

    let extraAuthParams: Record<string, string> = {};
    if (input.extraAuthParams.trim().length > 0) {
      try {
        const rawJson = JSON.parse(input.extraAuthParams) as unknown;
        if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
          throw new Error('Must be a JSON object');
        }
        for (const [k, v] of Object.entries(rawJson as Record<string, unknown>)) {
          extraAuthParams[k] = String(v);
        }
      } catch {
        res.redirect(
          303,
          `/admin?edit=${encodeURIComponent(input.providerId)}&error=${encodeURIComponent(
            'Extra Auth Params must be a valid JSON object of string key/value pairs.',
          )}`,
        );
        return;
      }
    }

    try {
      const existing = await getProvider(input.providerId);
      const clientId = input.clientId.trim() || existing?.clientId || '';
      const clientSecret = input.clientSecret.trim() || existing?.clientSecret || '';

      const scopes = input.scopes
        .split(/[\s,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const isEnabled = input.enabled === 'on' || input.enabled === 'true';
      if (!config.enableRestrictedGoogleScopes) {
        const restrictedScopes = [
          ...findRestrictedGoogleScopes(scopes),
          ...findRestrictedGoogleScopesInExtraParams(extraAuthParams),
        ];
        if (restrictedScopes.length > 0) {
          res.redirect(
            303,
            `/admin?edit=${encodeURIComponent(input.providerId)}&error=${encodeURIComponent(
              `Restricted Google OAuth scopes (${restrictedScopes.join(', ')}) are blocked while ENABLE_RESTRICTED_GOOGLE_SCOPES=false.`,
            )}`,
          );
          return;
        }
        if (isEnabled && isRestrictedGoogleProviderId(input.providerId)) {
          res.redirect(
            303,
            `/admin?edit=${encodeURIComponent(input.providerId)}&error=${encodeURIComponent(
              `Provider "${input.providerId}" cannot be enabled while ENABLE_RESTRICTED_GOOGLE_SCOPES=false.`,
            )}`,
          );
          return;
        }
      }

      if (input.providerId === 'google_calendar') {
        const scopeCheck = validateGoogleCalendarScopes(scopes);
        if (!scopeCheck.ok) {
          const reasons: string[] = [];
          if (scopeCheck.disallowedScopes.length > 0) {
            reasons.push(
              `disallowed broad/unused scope(s): ${scopeCheck.disallowedScopes.join(', ')}`,
            );
          }
          if (scopeCheck.missingRequiredScopes.length > 0) {
            reasons.push(
              `missing required scope(s): ${scopeCheck.missingRequiredScopes.join(', ')}`,
            );
          }
          res.redirect(
            303,
            `/admin?edit=${encodeURIComponent(input.providerId)}&error=${encodeURIComponent(
              `Google Calendar scopes must stay minimal (${GOOGLE_CALENDAR_MINIMAL_SCOPES.join(' ')}): ${reasons.join('; ')}.`,
            )}`,
          );
          return;
        }
      }

      await upsertProvider(input.providerId, {
        name: input.name,
        authType: input.authType,
        clientId,
        clientSecret,
        authorizeUrl: input.authorizeUrl,
        tokenUrl: input.tokenUrl,
        scopes,
        scopeSeparator: input.scopeSeparator === '' ? ' ' : input.scopeSeparator,
        authMethod: input.authMethod,
        contentType: input.contentType,
        extraAuthParams,
        tokenPath: input.tokenPath || 'access_token',
        pkce: input.pkce === 'on' || input.pkce === 'true',
        apiKeyDocsUrl: input.apiKeyDocsUrl,
        apiKeyHeader: input.apiKeyHeader,
        enabled: isEnabled,
      });

      res.redirect(
        303,
        `/admin?notice=${encodeURIComponent(`Saved provider "${input.providerId}".`)}`,
      );
    } catch (err) {
      console.error('[admin] Failed to save provider:', err);
      res.redirect(
        303,
        `/admin?error=${encodeURIComponent('Failed to save provider to Firestore.')}`,
      );
    }
  });

  router.post('/providers/:id/toggle', async (req: Request, res: Response) => {
    const providerId = typeof req.params.id === 'string' ? req.params.id : '';
    if (!providerId) {
      res.redirect(303, '/admin?error=Missing+provider+ID');
      return;
    }

    const enabled = req.body?.enabled === 'true';
    try {
      if (enabled && !config.enableRestrictedGoogleScopes) {
        const current = await getProvider(providerId);
        const restrictedScopes = current
          ? [
              ...findRestrictedGoogleScopes(current.scopes),
              ...findRestrictedGoogleScopesInExtraParams(current.extraAuthParams),
            ]
          : [];
        if (isRestrictedGoogleProviderId(providerId) || restrictedScopes.length > 0) {
          res.redirect(
            303,
            `/admin?error=${encodeURIComponent(
              `Cannot enable "${providerId}" while ENABLE_RESTRICTED_GOOGLE_SCOPES=false (CASA Tier 2 guard).`,
            )}`,
          );
          return;
        }
      }
      const updated = await setProviderEnabled(providerId, enabled);
      if (!updated) {
        res.redirect(
          303,
          `/admin?error=${encodeURIComponent(`Provider "${providerId}" was not found.`)}`,
        );
        return;
      }
      res.redirect(
        303,
        `/admin?notice=${encodeURIComponent(
          `Provider "${providerId}" ${enabled ? 'enabled' : 'disabled'}.`,
        )}`,
      );
    } catch (err) {
      console.error('[admin] Failed to toggle provider:', err);
      res.redirect(303, '/admin?error=Failed+to+update+provider+status.');
    }
  });

  router.post('/providers/:id/delete', async (req: Request, res: Response) => {
    const providerId = typeof req.params.id === 'string' ? req.params.id : '';
    if (!providerId) {
      res.redirect(303, '/admin?error=Missing+provider+ID');
      return;
    }

    try {
      await deleteProvider(providerId);
      res.redirect(
        303,
        `/admin?notice=${encodeURIComponent(`Deleted provider "${providerId}".`)}`,
      );
    } catch (err) {
      console.error('[admin] Failed to delete provider:', err);
      res.redirect(303, '/admin?error=Failed+to+delete+provider.');
    }
  });

  router.post('/promo-codes', async (req: Request, res: Response) => {
    const parsed = promoFormSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid promo code input.';
      res.redirect(303, `/admin?error=${encodeURIComponent(firstIssue)}`);
      return;
    }

    const input = parsed.data;
    const kind = input.kind;
    const duration = kind === 'free_pro' && input.duration === 'repeating' ? 'once' : input.duration;

    let percentOff: number | null = null;
    let amountOff: number | null = null;
    let amountOffCurrency: SupportedCurrency | null = null;
    let durationInMonths: number | null = null;
    let freeDurationUnit = kind === 'free_pro' && duration === 'once' ? input.freeDurationUnit : null;
    let freeDurationCount: number | null = null;

    if (kind === 'discount') {
      if (input.discountType === 'percent') {
        const pct = Number.parseFloat(input.percentOff);
        if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
          res.redirect(
            303,
            `/admin?error=${encodeURIComponent('Percent off must be between 1 and 100.')}`,
          );
          return;
        }
        percentOff = Math.round(pct * 100) / 100;
      } else {
        const amt = Number.parseFloat(input.amountOff);
        if (!Number.isFinite(amt) || amt <= 0) {
          res.redirect(
            303,
            `/admin?error=${encodeURIComponent('Fixed amount off must be greater than 0.')}`,
          );
          return;
        }
        amountOff = Math.round(amt * 100) / 100;
        amountOffCurrency = input.amountOffCurrency ? (input.amountOffCurrency as SupportedCurrency) : null;
      }

      if (duration === 'repeating') {
        const months = Number.parseInt(input.durationInMonths, 10);
        if (!Number.isFinite(months) || months < 1 || months > 36) {
          res.redirect(
            303,
            `/admin?error=${encodeURIComponent('Repeating months must be between 1 and 36.')}`,
          );
          return;
        }
        durationInMonths = months;
      }
    } else if (duration === 'once') {
      const count = Number.parseInt(input.freeDurationCount || '1', 10);
      if (!Number.isFinite(count) || count < 1 || count > 120) {
        res.redirect(
          303,
          `/admin?error=${encodeURIComponent('Free Pro length must be between 1 and 120.')}`,
        );
        return;
      }
      freeDurationCount = count;
      freeDurationUnit = input.freeDurationUnit;
    }

    const applicableIntervals: BillingInterval[] = [];
    if (input.intervalMonthly === 'on' || input.intervalMonthly === 'true') {
      applicableIntervals.push('monthly');
    }
    if (input.intervalAnnual === 'on' || input.intervalAnnual === 'true') {
      applicableIntervals.push('annual');
    }
    if (applicableIntervals.length === 0) {
      applicableIntervals.push('monthly', 'annual');
    }

    let maxRedemptions: number | null = null;
    if (input.maxRedemptions) {
      const max = Number.parseInt(input.maxRedemptions, 10);
      if (!Number.isFinite(max) || max < 1) {
        res.redirect(
          303,
          `/admin?error=${encodeURIComponent('Max redemptions must be a positive integer.')}`,
        );
        return;
      }
      maxRedemptions = max;
    }

    let expiresAt: string | null = null;
    if (input.expiresAt) {
      // Treat YYYY-MM-DD as end of that UTC day
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(input.expiresAt)
        ? `${input.expiresAt}T23:59:59.999Z`
        : input.expiresAt;
      const parsedDate = new Date(iso);
      if (Number.isNaN(parsedDate.getTime())) {
        res.redirect(
          303,
          `/admin?error=${encodeURIComponent('Expiration date is invalid.')}`,
        );
        return;
      }
      expiresAt = parsedDate.toISOString();
    }

    try {
      await upsertPromoCode(input.code, {
        description: input.description,
        kind,
        duration,
        durationInMonths,
        discountType: kind === 'discount' ? input.discountType : null,
        percentOff,
        amountOff,
        amountOffCurrency,
        applicableIntervals,
        skipTrial: input.skipTrial === 'on' || input.skipTrial === 'true',
        stripeCouponId: input.stripeCouponId || null,
        freeDurationUnit,
        freeDurationCount,
        maxRedemptions,
        expiresAt,
        enabled: input.enabled === 'on' || input.enabled === 'true',
      });

      res.redirect(
        303,
        `/admin?notice=${encodeURIComponent(`Saved promo code "${input.code}".`)}`,
      );
    } catch (err) {
      console.error('[admin] Failed to save promo code:', err);
      res.redirect(
        303,
        `/admin?error=${encodeURIComponent('Failed to save promo code to Firestore.')}`,
      );
    }
  });

  router.post('/promo-codes/:code/toggle', async (req: Request, res: Response) => {
    const code = typeof req.params.code === 'string' ? normalizePromoCode(req.params.code) : '';
    if (!code) {
      res.redirect(303, '/admin?error=Missing+promo+code');
      return;
    }

    const enabled = req.body?.enabled === 'true';
    try {
      const updated = await setPromoCodeEnabled(code, enabled);
      if (!updated) {
        res.redirect(
          303,
          `/admin?error=${encodeURIComponent(`Promo code "${code}" was not found.`)}`,
        );
        return;
      }
      res.redirect(
        303,
        `/admin?notice=${encodeURIComponent(
          `Promo code "${code}" ${enabled ? 'enabled' : 'disabled'}.`,
        )}`,
      );
    } catch (err) {
      console.error('[admin] Failed to toggle promo code:', err);
      res.redirect(303, '/admin?error=Failed+to+update+promo+code+status.');
    }
  });

  router.post('/promo-codes/:code/delete', async (req: Request, res: Response) => {
    const code = typeof req.params.code === 'string' ? normalizePromoCode(req.params.code) : '';
    if (!code) {
      res.redirect(303, '/admin?error=Missing+promo+code');
      return;
    }

    try {
      await deletePromoCode(code);
      res.redirect(
        303,
        `/admin?notice=${encodeURIComponent(`Deleted promo code "${code}".`)}`,
      );
    } catch (err) {
      console.error('[admin] Failed to delete promo code:', err);
      res.redirect(303, '/admin?error=Failed+to+delete+promo+code.');
    }
  });

  return router;
}
