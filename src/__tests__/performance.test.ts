import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import zlib from 'node:zlib';
import { createApp } from '../app.js';

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = http.createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function rawGet(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
  });
}

test('compresses styles.css with Brotli when client supports br', async () => {
  await withServer(async (baseUrl) => {
    const res = await rawGet(`${baseUrl}/styles.css?v=20261203`, {
      'Accept-Encoding': 'gzip, deflate, br',
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], 'br');
    assert.match(String(res.headers['vary'] ?? ''), /accept-encoding/i);
    // Compressed CSS should be dramatically smaller than raw ~110 KiB
    assert.ok(res.body.length < 25_000, `Expected Brotli CSS < 25 KiB, got ${res.body.length} bytes`);
    const decoded = zlib.brotliDecompressSync(res.body).toString('utf8');
    assert.match(decoded, /Plus Jakarta Sans Fallback/);
    assert.match(decoded, /--canvas:\s*#FAF9FC/i);
    assert.match(decoded, /--muted:\s*#575266/i);
    assert.match(decoded, /--emerald:\s*#047857/i);
  });
});

test('compresses homepage HTML and site.js with gzip when client supports gzip only', async () => {
  await withServer(async (baseUrl) => {
    const htmlRes = await rawGet(`${baseUrl}/`, { 'Accept-Encoding': 'gzip' });
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers['content-encoding'], 'gzip');
    assert.match(String(htmlRes.headers['vary'] ?? ''), /accept-encoding/i);
    const html = zlib.gunzipSync(htmlRes.body).toString('utf8');
    // Non-render-blocking trimmed 3A Google Fonts
    assert.match(html, /rel="preload"\s+as="style"/);
    assert.match(html, /family=Inter:wght@400;500;600/);
    assert.match(html, /family=Plus\+Jakarta\+Sans:wght@600;700;800/);
    // No low-contrast orange monogram accent remains on homepage, and below-the-fold sections use cv-auto
    assert.doesNotMatch(html, /--int-accent:#ea580c/);
    assert.match(html, /class="[^"]*\bcv-auto\b/);
    // Deferred script has low fetchpriority
    assert.match(html, /src="\/site\.js\?v=20261203"\s+fetchpriority="low"/);

    const jsRes = await rawGet(`${baseUrl}/site.js?v=20261203`, { 'Accept-Encoding': 'gzip' });
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers['content-encoding'], 'gzip');
    assert.ok(jsRes.body.length < 24_000, `Expected gzipped site.js < 24 KiB, got ${jsRes.body.length} bytes`);
    const js = zlib.gunzipSync(jsRes.body).toString('utf8');
    // No top-level static firebase import or eager unpkg focusgroup polyfill
    assert.doesNotMatch(js, /^import\s+\{[^}]*getFreshWebIdToken/m);
    assert.doesNotMatch(js, /focusgroup-polyfill/);
  });
});

test('serves uncompressed identity payload when client sends no Accept-Encoding', async () => {
  await withServer(async (baseUrl) => {
    const res = await rawGet(`${baseUrl}/styles.css?v=20261203`, { 'Accept-Encoding': 'identity' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.match(String(res.headers['vary'] ?? ''), /accept-encoding/i);
    assert.ok(res.body.length > 80_000);
  });
});

test('skips compression for small JSON healthz responses', async () => {
  await withServer(async (baseUrl) => {
    const res = await rawGet(`${baseUrl}/healthz`, { 'Accept-Encoding': 'br, gzip' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(res.body.toString('utf8')), { status: 'ok' });
  });
});
