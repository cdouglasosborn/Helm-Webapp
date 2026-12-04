import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const websiteRoot = path.resolve(__dirname, '../..');

function httpGet(
  port: number,
  reqPath: string,
  headers: Record<string, string> = {},
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method: 'GET', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('ADR-003: Shared Desktop UI on Web Companion (/app), Onboarding CTA & Guardrails', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });

  async function startServer(isProd = true): Promise<number> {
    const server = createApp({ isProd, skipFirestoreEntraLookup: true }).listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    return addr.port;
  }

  it('serves Vite-built /app on www.helmplanner.com with noindex, color-scheme, and static assets while blocking auth.*', async () => {
    const port = await startServer(true);

    const appRes = await httpGet(port, '/app', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(appRes.statusCode, 200);
    assert.equal(appRes.headers['x-robots-tag'], 'noindex, nofollow');
    assert.match(appRes.body, /<meta\s+name="robots"\s+content="noindex, nofollow"\s*\/>/);
    assert.match(appRes.body, /<meta\s+name="color-scheme"\s+content="light dark"\s*\/>/);
    assert.match(appRes.body, /\/app\/assets\/[^"']+\.js/);
    assert.match(appRes.body, /\/app\/assets\/[^"']+\.css/);
    assert.doesNotMatch(appRes.body, /Founder Note/);

    const jsMatch = appRes.body.match(/(\/app\/assets\/[^"']+\.js)/);
    const cssMatch = appRes.body.match(/(\/app\/assets\/[^"']+\.css)/);
    assert.ok(jsMatch?.[1], 'Built /app index.html must reference a bundled JS module');
    assert.ok(cssMatch?.[1], 'Built /app index.html must reference a bundled CSS stylesheet');

    const jsRes = await httpGet(port, jsMatch[1], {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(jsRes.statusCode, 200);
    assert.ok(jsRes.body.length > 50_000, 'Built Desktop Web Companion bundle should be substantial');
    assert.match(String(jsRes.headers['cache-control'] ?? ''), /immutable/);

    const cssRes = await httpGet(port, cssMatch[1], {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(cssRes.statusCode, 200);
    assert.match(cssRes.body, /color-scheme:\s*light dark/);
    assert.match(cssRes.body, /\.flex-col\b/);
    assert.match(cssRes.body, /\.h-screen\b/);

    // auth.helmplanner.com must remain strictly isolated from /app
    const authAppRes = await httpGet(port, '/app', {
      host: 'auth.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(authAppRes.statusCode, 404);
    assert.deepEqual(JSON.parse(authAppRes.body), { error: 'not_found', message: 'Route not found.' });
  });

  it('disallows /app in robots.txt and keeps /app out of sitemap.xml', async () => {
    const port = await startServer(true);

    const robotsRes = await httpGet(port, '/robots.txt', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(robotsRes.statusCode, 200);
    assert.match(robotsRes.body, /Disallow:\s*\/app/);

    const sitemapRes = await httpGet(port, '/sitemap.xml', {
      host: 'www.helmplanner.com',
      'x-forwarded-proto': 'https',
    });
    assert.equal(sitemapRes.statusCode, 200);
    assert.doesNotMatch(sitemapRes.body, /\/app<\/loc>/);
  });

  it('keeps Desktop primary on homepage with secondary Open Helm Web CTA and hardens /login redirect', async () => {
    const port = await startServer(false);

    const homeRes = await httpGet(port, '/');
    assert.equal(homeRes.statusCode, 200);
    assert.match(homeRes.body, /id="hero-download-btn"[\s\S]*?Download for macOS/);
    assert.match(homeRes.body, /href="\/login\?redirect=\/app"[^>]*id="hero-open-web-link"/);
    assert.match(homeRes.body, /Open Web App/);

    const loginRes = await httpGet(port, '/login?redirect=/app');
    assert.equal(loginRes.statusCode, 200);
    assert.match(loginRes.body, /function parseSafeRelativeRedirect/);
    assert.match(loginRes.body, /startsWith\('\/\\\\'\)/);
    assert.match(loginRes.body, /Sign in or create a free account to open Helm Web/);
  });

  it('enforces ADR-003 security, LNA, zero-.ics, secret isolation, and Cloud Build Dockerfile invariants on built /app assets', () => {
    const assetsDir = path.join(websiteRoot, 'public', 'app', 'assets');
    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    assert.ok(jsFiles.length > 0, 'Expected Vite JS bundle(s) in public/app/assets');
    const allJs = jsFiles.map((f) => fs.readFileSync(path.join(assetsDir, f), 'utf8')).join('\n');
    const dockerfile = fs.readFileSync(path.join(websiteRoot, 'Dockerfile'), 'utf8');

    // Zero .ics parsing or fetch logic in Web Companion bundle
    assert.doesNotMatch(allJs, /BEGIN:VCALENDAR/);
    assert.doesNotMatch(allJs, /fetchAndParseIcsUrl/);
    assert.doesNotMatch(allJs, /parseIcsText/);

    // Zero localhost HTTP/WS probes (Chrome LNA 2026 guardrail)
    assert.doesNotMatch(allJs, /127\.0\.0\.1:1379/);
    assert.doesNotMatch(allJs, /localhost:1379/);

    // Zero false zero-knowledge / E2EE claims
    assert.doesNotMatch(allJs, /zero-knowledge/i);
    assert.doesNotMatch(allJs, /end-to-end encrypted/i);

    // Required ADR-003 contracts present
    assert.match(allJs, /preserveOAuthConnections/);
    assert.match(allJs, /preserveSecrets/);
    assert.match(allJs, /documentPictureInPicture/);
    assert.match(allJs, /helm:\/\//);
    assert.match(allJs, /\/api\/ai\/byok/);

    // Dockerfile copies prebuilt public/app static assets
    assert.match(dockerfile, /COPY\s+--chown=node:node\s+public\/app\s+\.\/public\/app/);
  });
});
