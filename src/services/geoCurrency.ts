import type { Request } from 'express';
import type { SupportedCurrency } from '../types.js';

const GBP_COUNTRIES = new Set(['GB', 'UK', 'GG', 'JE', 'IM', 'GI']);

const EUR_COUNTRIES = new Set([
  'AT',
  'BE',
  'BG',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
  'AD',
  'MC',
  'SM',
  'VA',
  'ME',
  'XK',
]);

const UNKNOWN_COUNTRY_CODES = new Set(['ZZ', 'XX', 'T1', 'A1', 'A2', 'O1']);

// Common CDN, Cloud Run / GCP Load Balancer, Cloudflare, Vercel, CloudFront, Fastly geo headers
const GEO_COUNTRY_HEADERS = [
  'x-appengine-country',
  'x-client-geo-region',
  'x-cloud-country',
  'cf-ipcountry',
  'x-vercel-ip-country',
  'cloudfront-viewer-country',
  'fastly-client-country',
  'x-country-code',
  'x-geo-country',
] as const;

export type CurrencyDetectionSource = 'geo_header' | 'accept_language' | 'default';

export interface GeoCurrencyDetection {
  currency: SupportedCurrency;
  country: string | null;
  source: CurrencyDetectionSource;
}

export function currencyFromCountryCode(countryCode: string): SupportedCurrency {
  const code = countryCode.trim().toUpperCase();
  if (GBP_COUNTRIES.has(code)) return 'GBP';
  if (EUR_COUNTRIES.has(code)) return 'EUR';
  return 'USD';
}

function parseGeoHeaderCountry(req: Request): string | null {
  for (const headerName of GEO_COUNTRY_HEADERS) {
    const raw = req.header(headerName);
    if (!raw) continue;
    // Some proxies send "GB" or "GB, US" — take the first token
    const first = raw.split(',')[0]?.trim().toUpperCase() ?? '';
    if (/^[A-Z]{2}$/.test(first) && !UNKNOWN_COUNTRY_CODES.has(first)) {
      return first;
    }
  }
  return null;
}

function parseAcceptLanguageCountry(req: Request): string | null {
  const header = req.header('accept-language');
  if (!header) return null;

  const tags = header
    .split(',')
    .map((part) => part.split(';')[0]?.trim() ?? '')
    .filter(Boolean);

  for (const tag of tags) {
    // Match region subtag in BCP 47 tags like "en-GB", "fr-FR", "de-AT", "zh-Hans-CN"
    const parts = tag.split(/[-_]/);
    for (let i = 1; i < parts.length; i += 1) {
      const part = parts[i]?.toUpperCase() ?? '';
      if (/^[A-Z]{2}$/.test(part) && !UNKNOWN_COUNTRY_CODES.has(part)) {
        return part;
      }
    }
  }
  return null;
}

export function detectCurrencyFromRequest(
  req: Request,
  fallback: SupportedCurrency,
): GeoCurrencyDetection {
  const geoCountry = parseGeoHeaderCountry(req);
  if (geoCountry) {
    return {
      currency: currencyFromCountryCode(geoCountry),
      country: geoCountry,
      source: 'geo_header',
    };
  }

  const langCountry = parseAcceptLanguageCountry(req);
  if (langCountry) {
    return {
      currency: currencyFromCountryCode(langCountry),
      country: langCountry,
      source: 'accept_language',
    };
  }

  return {
    currency: fallback,
    country: null,
    source: 'default',
  };
}
