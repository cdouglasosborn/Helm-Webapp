import { z } from 'zod';
import type { OAuthProviderConfig, OAuthProviderData, ProviderAuthType } from '../types.js';

export const PROVIDER_CSV_HEADERS = [
  'providerId',
  'name',
  'authType',
  'clientId',
  'clientSecret',
  'authorizeUrl',
  'tokenUrl',
  'scopes',
  'scopeSeparator',
  'authMethod',
  'contentType',
  'extraAuthParams',
  'tokenPath',
  'pkce',
  'apiKeyDocsUrl',
  'apiKeyHeader',
  'enabled',
] as const;

export interface ParsedProviderCsvRow {
  rowNumber: number;
  providerId: string;
  data: OAuthProviderData;
  enabledExplicit: boolean;
}

export interface CsvParseError {
  rowNumber: number;
  providerId?: string;
  message: string;
}

export interface CsvParseResult {
  rows: ParsedProviderCsvRow[];
  errors: CsvParseError[];
}

const providerIdSchema = z
  .string()
  .trim()
  .min(1, 'providerId is required')
  .max(64, 'providerId must be 64 characters or fewer')
  .regex(/^[a-z0-9_-]+$/, 'providerId must contain only lowercase letters, numbers, - or _');

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (""),
 * embedded newlines, CRLF/LF line endings, and UTF-8 BOM stripping.
 */
export function parseCsvTable(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quoted field.');
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop completely empty trailing/blank lines
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

function parseOptionalBoolean(raw: string): boolean | undefined {
  const normalized = raw.trim().toLowerCase();
  if (normalized === '') return undefined;
  if (['true', '1', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n', 'off'].includes(normalized)) return false;
  return undefined;
}

function isValidUrlOrPlaceholder(value: string): boolean {
  try {
    // Allow {tenant}-style placeholders in host/path while still validating URL structure
    const normalized = value.replace(/\{[a-zA-Z0-9_-]+\}/g, 'placeholder');
    const url = new URL(normalized);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function parseProvidersCsv(csvText: string): CsvParseResult {
  let table: string[][];
  try {
    table = parseCsvTable(csvText);
  } catch (err) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, message: err instanceof Error ? err.message : 'Invalid CSV syntax.' }],
    };
  }

  if (table.length < 2) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, message: 'CSV must include a header row and at least one data row.' }],
    };
  }

  const rawHeaders = table[0]!.map((h) => h.trim());
  const headerIndex = new Map<string, number>();
  rawHeaders.forEach((h, idx) => {
    headerIndex.set(h.toLowerCase(), idx);
  });

  if (!headerIndex.has('providerid') || !headerIndex.has('name')) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: 1,
          message: 'CSV header must include at least "providerId" and "name" columns.',
        },
      ],
    };
  }

  const getCell = (row: string[], col: string): string => {
    const idx = headerIndex.get(col.toLowerCase());
    if (idx === undefined || idx >= row.length) return '';
    return row[idx] ?? '';
  };

  const rows: ParsedProviderCsvRow[] = [];
  const errors: CsvParseError[] = [];

  for (let i = 1; i < table.length; i += 1) {
    const rawRow = table[i]!;
    const rowNumber = i + 1;

    const rawProviderId = getCell(rawRow, 'providerId').trim();
    const idCheck = providerIdSchema.safeParse(rawProviderId);
    if (!idCheck.success) {
      errors.push({
        rowNumber,
        providerId: rawProviderId || undefined,
        message: idCheck.error.issues[0]?.message ?? 'Invalid providerId.',
      });
      continue;
    }
    const providerId = idCheck.data;

    const name = getCell(rawRow, 'name').trim();
    if (!name || name.length > 120) {
      errors.push({
        rowNumber,
        providerId,
        message: 'name is required and must be 120 characters or fewer.',
      });
      continue;
    }

    const rawAuthType = getCell(rawRow, 'authType').trim().toLowerCase();
    let authType: ProviderAuthType = 'oauth2';
    if (rawAuthType === '' || rawAuthType === 'oauth2') {
      authType = 'oauth2';
    } else if (rawAuthType === 'api_key') {
      authType = 'api_key';
    } else {
      errors.push({
        rowNumber,
        providerId,
        message: `Invalid authType "${rawAuthType}". Expected "oauth2" or "api_key".`,
      });
      continue;
    }

    const clientId = getCell(rawRow, 'clientId').trim();
    const clientSecret = getCell(rawRow, 'clientSecret').trim();
    const authorizeUrl = getCell(rawRow, 'authorizeUrl').trim();
    const tokenUrl = getCell(rawRow, 'tokenUrl').trim();

    if (authType === 'oauth2') {
      if (!authorizeUrl || !isValidUrlOrPlaceholder(authorizeUrl)) {
        errors.push({
          rowNumber,
          providerId,
          message: 'authorizeUrl must be a valid http(s) URL for oauth2 providers.',
        });
        continue;
      }
      if (!tokenUrl || !isValidUrlOrPlaceholder(tokenUrl)) {
        errors.push({
          rowNumber,
          providerId,
          message: 'tokenUrl must be a valid http(s) URL for oauth2 providers.',
        });
        continue;
      }
    }

    const rawScopes = getCell(rawRow, 'scopes').trim();
    const scopes = rawScopes
      ? rawScopes
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const rawSeparator = getCell(rawRow, 'scopeSeparator');
    const scopeSeparator = rawSeparator === '' ? ' ' : rawSeparator;

    const rawAuthMethod = getCell(rawRow, 'authMethod').trim().toLowerCase();
    if (rawAuthMethod !== '' && rawAuthMethod !== 'body' && rawAuthMethod !== 'basic_header') {
      errors.push({
        rowNumber,
        providerId,
        message: `Invalid authMethod "${rawAuthMethod}". Expected "body" or "basic_header".`,
      });
      continue;
    }
    const authMethod = rawAuthMethod === 'basic_header' ? 'basic_header' : 'body';

    const rawContentType = getCell(rawRow, 'contentType').trim().toLowerCase();
    if (rawContentType !== '' && rawContentType !== 'form' && rawContentType !== 'json') {
      errors.push({
        rowNumber,
        providerId,
        message: `Invalid contentType "${rawContentType}". Expected "form" or "json".`,
      });
      continue;
    }
    const contentType = rawContentType === 'json' ? 'json' : 'form';

    const rawExtra = getCell(rawRow, 'extraAuthParams').trim();
    const extraAuthParams: Record<string, string> = {};
    if (rawExtra.length > 0) {
      try {
        const parsed = JSON.parse(rawExtra) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Not a JSON object');
        }
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          extraAuthParams[k] = String(v);
        }
      } catch {
        errors.push({
          rowNumber,
          providerId,
          message: 'extraAuthParams must be a valid JSON object (e.g. {"access_type":"offline"}).',
        });
        continue;
      }
    }

    const tokenPath = getCell(rawRow, 'tokenPath').trim() || 'access_token';
    const pkce = parseOptionalBoolean(getCell(rawRow, 'pkce')) ?? false;

    const apiKeyDocsUrl = getCell(rawRow, 'apiKeyDocsUrl').trim();
    if (apiKeyDocsUrl && !isValidUrlOrPlaceholder(apiKeyDocsUrl)) {
      errors.push({
        rowNumber,
        providerId,
        message: 'apiKeyDocsUrl must be a valid http(s) URL when provided.',
      });
      continue;
    }
    const apiKeyHeader = getCell(rawRow, 'apiKeyHeader').trim();

    const rawEnabled = getCell(rawRow, 'enabled').trim();
    const parsedEnabled = parseOptionalBoolean(rawEnabled);
    if (rawEnabled !== '' && parsedEnabled === undefined) {
      errors.push({
        rowNumber,
        providerId,
        message: `Invalid enabled value "${rawEnabled}". Expected "true" or "false".`,
      });
      continue;
    }

    const defaultEnabled =
      authType === 'api_key' ? true : Boolean(clientId && clientSecret);

    rows.push({
      rowNumber,
      providerId,
      enabledExplicit: parsedEnabled !== undefined,
      data: {
        name,
        authType,
        clientId,
        clientSecret,
        authorizeUrl,
        tokenUrl,
        scopes,
        scopeSeparator,
        authMethod,
        contentType,
        extraAuthParams,
        tokenPath,
        pkce,
        apiKeyDocsUrl,
        apiKeyHeader,
        enabled: parsedEnabled ?? defaultEnabled,
      },
    });
  }

  return { rows, errors };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function serializeProvidersCsv(
  providers: OAuthProviderConfig[],
  options: { includeClientId?: boolean } = {},
): string {
  const lines: string[] = [PROVIDER_CSV_HEADERS.join(',')];

  for (const p of providers) {
    const extraJson =
      Object.keys(p.extraAuthParams).length > 0 ? JSON.stringify(p.extraAuthParams) : '{}';
    const row = [
      p.id,
      p.name,
      p.authType,
      options.includeClientId ? p.clientId : '',
      '', // Never export clientSecret
      p.authorizeUrl,
      p.tokenUrl,
      p.scopes.join(' '),
      p.scopeSeparator,
      p.authMethod,
      p.contentType,
      extraJson,
      p.tokenPath,
      String(p.pkce),
      p.apiKeyDocsUrl,
      p.apiKeyHeader,
      String(p.enabled),
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return `${lines.join('\n')}\n`;
}
