import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Request, type Response } from 'express';
import { config } from '../config.js';

const EMAIL_LINK_RATE_WINDOW_MS = 10 * 60 * 1000;
const EMAIL_LINK_RATE_MAX = 5;
const emailLinkHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (emailLinkHits.get(ip) ?? []).filter((ts) => now - ts < EMAIL_LINK_RATE_WINDOW_MS);
  if (recent.length >= EMAIL_LINK_RATE_MAX) {
    emailLinkHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  emailLinkHits.set(ip, recent);
  return false;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) && value.length <= 254;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ReleaseAssetInfo {
  filename: string;
  arch: string;
  sizeBytes: number;
  sha256: string;
  url: string;
  directUrl: string;
}

export interface ReleaseManifest {
  version: string;
  releasedAt: string;
  feedUrl: string;
  downloads: {
    mac?: ReleaseAssetInfo | null;
    macArm64?: ReleaseAssetInfo | null;
    macX64?: ReleaseAssetInfo | null;
    win?: ReleaseAssetInfo | null;
    linux?: ReleaseAssetInfo | null;
  };
  signatures?: {
    mac?: string | null;
    win?: string | null;
    linux?: string | null;
  };
  files?: string[];
}

function getReleasesDir(): string {
  const override = process.env.RELEASES_DIR?.trim();
  if (override) return path.resolve(override);
  return path.resolve(__dirname, '../../public/releases');
}

function getReleasesBaseUrl(): string {
  return (process.env.RELEASES_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

const MANIFEST_CACHE_TTL_MS = 60 * 1000;
const MANIFEST_FETCH_TIMEOUT_MS = 5000;

interface CachedManifest {
  manifest: ReleaseManifest;
  fetchedAt: number;
}

let cachedRemoteManifest: CachedManifest | null = null;

function isValidManifest(parsed: unknown): parsed is ReleaseManifest {
  if (!parsed || typeof parsed !== 'object') return false;
  const candidate = parsed as Partial<ReleaseManifest>;
  return typeof candidate.version === 'string' && Boolean(candidate.downloads);
}

function loadLocalManifest(releasesDir: string): ReleaseManifest | null {
  const manifestPath = path.join(releasesDir, 'manifest.json');
  try {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (isValidManifest(parsed)) {
      return parsed;
    }
  } catch {
    // Manifest missing or unreadable
  }
  return null;
}

function rewriteManifestDirectUrls(manifest: ReleaseManifest, externalBase: string): ReleaseManifest {
  const rewriteAsset = (asset: ReleaseAssetInfo | null | undefined): ReleaseAssetInfo | null | undefined => {
    if (!asset) return asset;
    return {
      ...asset,
      directUrl: `${externalBase}/${encodeURIComponent(asset.filename)}`,
    };
  };

  return {
    ...manifest,
    downloads: {
      mac: rewriteAsset(manifest.downloads.mac),
      macArm64: rewriteAsset(manifest.downloads.macArm64),
      macX64: rewriteAsset(manifest.downloads.macX64),
      win: rewriteAsset(manifest.downloads.win),
      linux: rewriteAsset(manifest.downloads.linux),
    },
  };
}

async function loadManifest(releasesDir: string): Promise<ReleaseManifest | null> {
  const externalBase = getReleasesBaseUrl();
  if (!externalBase) {
    return loadLocalManifest(releasesDir);
  }

  const now = Date.now();
  if (cachedRemoteManifest && now - cachedRemoteManifest.fetchedAt < MANIFEST_CACHE_TTL_MS) {
    return cachedRemoteManifest.manifest;
  }

  try {
    const response = await fetch(`${externalBase}/manifest.json`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(MANIFEST_FETCH_TIMEOUT_MS),
    });
    if (response.ok) {
      const parsed: unknown = await response.json();
      if (isValidManifest(parsed)) {
        const normalized = rewriteManifestDirectUrls(parsed, externalBase);
        cachedRemoteManifest = { manifest: normalized, fetchedAt: now };
        return normalized;
      }
    } else {
      console.warn(`[helm] Remote manifest fetch failed (${response.status}) from ${externalBase}/manifest.json`);
    }
  } catch (err) {
    console.warn('[helm] Remote manifest fetch error:', err instanceof Error ? err.message : err);
  }

  if (cachedRemoteManifest) {
    return cachedRemoteManifest.manifest;
  }

  const localFallback = loadLocalManifest(releasesDir);
  return localFallback ? rewriteManifestDirectUrls(localFallback, externalBase) : null;
}

function resolvePlatformAsset(
  manifest: ReleaseManifest,
  platform: string,
): ReleaseAssetInfo | null {
  const normalized = platform.trim().toLowerCase();
  switch (normalized) {
    case 'mac':
    case 'macos':
    case 'darwin':
      return manifest.downloads.mac ?? manifest.downloads.macArm64 ?? manifest.downloads.macX64 ?? null;
    case 'mac-arm64':
    case 'macos-arm64':
    case 'darwin-arm64':
      return manifest.downloads.macArm64 ?? manifest.downloads.mac ?? null;
    case 'mac-x64':
    case 'macos-x64':
    case 'darwin-x64':
      return manifest.downloads.macX64 ?? manifest.downloads.mac ?? null;
    case 'win':
    case 'win32':
    case 'windows':
      return manifest.downloads.win ?? null;
    case 'linux':
      return manifest.downloads.linux ?? null;
    default:
      return null;
  }
}

export function createDownloadsRouter(): Router {
  const router = Router();
  const releasesDir = getReleasesDir();

  // JSON metadata endpoint consumed by the website download section
  router.get('/api/releases/latest', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const manifest = await loadManifest(releasesDir);
    if (!manifest) {
      res.status(200).json({
        version: null,
        releasedAt: null,
        feedUrl: `${req.protocol}://${req.get('host') ?? 'www.helmplanner.com'}/releases`,
        downloads: {
          mac: null,
          macArm64: null,
          macX64: null,
          win: null,
          linux: null,
        },
      });
      return;
    }
    res.status(200).json(manifest);
  });

  // Always-latest per-OS installer download route
  router.get('/downloads/latest/:platform', async (req: Request, res: Response) => {
    const platform = String(req.params.platform ?? '');
    const manifest = await loadManifest(releasesDir);
    const asset = manifest ? resolvePlatformAsset(manifest, platform) : null;

    if (!asset || !asset.filename) {
      res.status(404).json({
        error: 'release_not_available',
        message: `No installer is currently published for "${platform}".`,
      });
      return;
    }

    const externalBase = getReleasesBaseUrl();
    if (externalBase) {
      res.setHeader('Cache-Control', 'no-cache');
      res.redirect(302, `${externalBase}/${encodeURIComponent(asset.filename)}`);
      return;
    }

    const safeFileName = path.basename(asset.filename);
    const fullPath = path.join(releasesDir, safeFileName);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({
        error: 'release_file_missing',
        message: `Release file "${safeFileName}" was not found on server.`,
      });
      return;
    }

    res.setHeader('Cache-Control', 'no-cache');
    res.download(fullPath, safeFileName);
  });

  // Send a "Download Helm when you're at your computer" email to mobile visitors
  router.post('/api/downloads/email-link', async (req: Request, res: Response) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!isValidEmail(rawEmail)) {
      res.status(400).json({
        error: 'invalid_email',
        message: 'Please enter a valid email address.',
      });
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        error: 'rate_limited',
        message: 'Too many requests. Please wait a few minutes and try again.',
      });
      return;
    }

    const baseUrl =
      config.appBaseUrl && !config.appBaseUrl.includes('localhost')
        ? config.appBaseUrl
        : `${req.protocol}://${req.get('host') ?? 'www.helmplanner.com'}`;
    const downloadPageUrl = `${baseUrl}/#download`;
    const macUrl = `${baseUrl}/downloads/latest/mac`;
    const winUrl = `${baseUrl}/downloads/latest/win`;
    const linuxUrl = `${baseUrl}/downloads/latest/linux`;

    if (config.resendApiKey) {
      try {
        const html = `
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;padding:28px 20px;color:#1c1917;line-height:1.6;">
            <p style="font-size:22px;font-weight:800;margin:0 0 12px;color:#1e293b;">helm</p>
            <h1 style="font-size:22px;margin:0 0 12px;color:#1c1917;">Your Helm desktop download link is ready</h1>
            <p style="margin:0 0 20px;color:#44403c;">
              Open this email when you’re back at your Mac, Windows, or Linux computer to grab Helm free (no card required).
            </p>
            <p style="margin:0 0 20px;">
              <a href="${downloadPageUrl}" style="display:inline-block;background:#1e293b;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px;">
                Download Helm Free
              </a>
            </p>
            <p style="font-size:14px;color:#57534e;margin:0 0 8px;">Direct links:</p>
            <ul style="font-size:14px;color:#57534e;padding-left:18px;margin:0 0 20px;">
              <li><a href="${macUrl}" style="color:#1e293b;">macOS (.dmg)</a></li>
              <li><a href="${winUrl}" style="color:#1e293b;">Windows (.exe)</a></li>
              <li><a href="${linuxUrl}" style="color:#1e293b;">Linux (.AppImage)</a></li>
            </ul>
            <p style="font-size:13px;color:#78716c;margin:0;">
              Run Helm privately on your device, or turn on Cloud Sync anytime to stay in sync across computers. — Captain Pip
            </p>
          </div>
        `;
        const text = `Your Helm desktop download link is ready!\n\nDownload Helm Free: ${downloadPageUrl}\n\nDirect links:\n- macOS: ${macUrl}\n- Windows: ${winUrl}\n- Linux: ${linuxUrl}\n\nSee you at your desk! — Captain Pip`;

        const upstream = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: config.emailFrom,
            to: [rawEmail],
            subject: 'Your Helm download link (for when you’re back at your desk)',
            html,
            text,
          }),
        });

        if (!upstream.ok) {
          const detail = await upstream.text().catch(() => '');
          console.error('[helm] Resend email-link delivery failed:', upstream.status, detail);
          res.status(502).json({
            error: 'email_delivery_failed',
            message: 'We couldn’t send the email right now. Please try again in a moment.',
          });
          return;
        }

        res.status(200).json({
          ok: true,
          delivered: true,
          message: `Sent! Check ${rawEmail} when you’re back at your computer.`,
        });
        return;
      } catch (err) {
        console.error('[helm] email-link fetch error:', err);
        res.status(502).json({
          error: 'email_delivery_failed',
          message: 'We couldn’t send the email right now. Please try again in a moment.',
        });
        return;
      }
    }

    // Fallback when RESEND_API_KEY is not yet configured in environment
    console.log(`[helm] Desktop download link requested for ${rawEmail} (${downloadPageUrl})`);
    res.status(200).json({
      ok: true,
      delivered: false,
      downloadUrl: downloadPageUrl,
      message: `Saved! Your download link is ${downloadPageUrl} — you can also email it to yourself in one tap below.`,
    });
  });

  // Auto-update feed (latest-mac.yml, latest-mac.yml.sig, latest.yml, latest-linux.yml, .blockmap, .zip, .dmg, .exe, .AppImage)
  // When RELEASES_BASE_URL is configured (GCS), redirect /releases/:file to the external bucket
  // so existing desktop auto-update clients pointing at /releases continue working seamlessly.
  router.get('/releases/:filename', (req: Request, res: Response, next) => {
    const externalBase = getReleasesBaseUrl();
    if (!externalBase) {
      next();
      return;
    }

    const rawName = String(req.params.filename ?? '').trim();
    const safeName = path.basename(rawName);
    if (!safeName || safeName !== rawName || safeName.startsWith('.')) {
      res.status(400).json({ error: 'invalid_filename', message: 'Invalid release filename.' });
      return;
    }

    if (/\.(ya?ml|json|sig)$/i.test(safeName)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
    res.redirect(302, `${externalBase}/${encodeURIComponent(safeName)}`);
  });

  // Local fallback static auto-update feed when RELEASES_BASE_URL is not set
  router.use(
    '/releases',
    express.static(releasesDir, {
      fallthrough: false,
      setHeaders: (res, filePath) => {
        if (/\.(ya?ml|json|sig)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );

  return router;
}
