import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { createDownloadsRouter } from '../routes/downloads.js';

interface PublishReleasesModule {
  isMetadataFile: (name: string) => boolean;
  classifyReleaseFiles: (
    entries: string[],
    sourceDir: string,
  ) => { binaryFiles: string[]; metadataFiles: string[] };
  validateReleasesDirectory: (
    sourceDir: string,
    options?: { allowUnsigned?: boolean; env?: NodeJS.ProcessEnv },
  ) => {
    entries: string[];
    manifest: { version: string };
    binaryFiles: string[];
    metadataFiles: string[];
  };
}

const publishReleasesUrl = new URL('../../scripts/publish-releases.mjs', import.meta.url).href;
const { classifyReleaseFiles, isMetadataFile, validateReleasesDirectory } = (await import(
  publishReleasesUrl
)) as PublishReleasesModule;

function sha512Base64(content: string): string {
  return crypto.createHash('sha512').update(Buffer.from(content, 'utf8')).digest('base64');
}

function createValidReleaseFixture(version = '2.1.4') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helm-web-releases-'));
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const privateKeyBase64 = Buffer.from(
    privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    'utf8',
  ).toString('base64');
  const publicKeyBase64 = Buffer.from(
    publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    'utf8',
  ).toString('base64');

  const binaries = [
    `Helm-${version}-mac-arm64.dmg`,
    `Helm-${version}-mac-arm64.dmg.blockmap`,
    `Helm-${version}-mac-arm64.zip`,
    `Helm-${version}-mac-arm64.zip.blockmap`,
    `Helm-${version}-mac-x64.dmg`,
    `Helm-${version}-mac-x64.dmg.blockmap`,
    `Helm-${version}-mac-x64.zip`,
    `Helm-${version}-mac-x64.zip.blockmap`,
  ];

  for (const name of binaries) {
    fs.writeFileSync(path.join(dir, name), `fixture:${name}`, 'utf8');
  }

  const latestMacYaml = [
    `version: ${version}`,
    'files:',
    `  - url: Helm-${version}-mac-x64.zip`,
    `    sha512: ${sha512Base64(`fixture:Helm-${version}-mac-x64.zip`)}`,
    `  - url: Helm-${version}-mac-arm64.zip`,
    `    sha512: ${sha512Base64(`fixture:Helm-${version}-mac-arm64.zip`)}`,
    `  - url: Helm-${version}-mac-x64.dmg`,
    `    sha512: ${sha512Base64(`fixture:Helm-${version}-mac-x64.dmg`)}`,
    `  - url: Helm-${version}-mac-arm64.dmg`,
    `    sha512: ${sha512Base64(`fixture:Helm-${version}-mac-arm64.dmg`)}`,
    `path: Helm-${version}-mac-x64.zip`,
    "releaseDate: '2026-12-01T20:00:00.000Z'",
    '',
  ].join('\n');

  const sigBase64 = crypto
    .sign(null, Buffer.from(latestMacYaml, 'utf8'), privateKey)
    .toString('base64');

  fs.writeFileSync(path.join(dir, 'latest-mac.yml'), latestMacYaml, 'utf8');
  fs.writeFileSync(path.join(dir, 'latest-mac.yml.sig'), `${sigBase64}\n`, 'utf8');
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify(
      {
        version,
        releasedAt: '2026-12-01T20:00:00.000Z',
        feedUrl: 'https://www.helmplanner.com/releases',
        downloads: {},
        signatures: { mac: 'latest-mac.yml.sig' },
        files: [...binaries, 'latest-mac.yml', 'latest-mac.yml.sig'],
      },
      null,
      2,
    ),
    'utf8',
  );

  return { dir, privateKeyBase64, publicKeyBase64 };
}

test('classifies latest*.yml, latest*.yml.sig, and manifest.json as no-cache metadata files', () => {
  assert.equal(isMetadataFile('latest-mac.yml'), true);
  assert.equal(isMetadataFile('latest-mac.yml.sig'), true);
  assert.equal(isMetadataFile('latest.yml'), true);
  assert.equal(isMetadataFile('latest.yml.sig'), true);
  assert.equal(isMetadataFile('latest-linux.yml'), true);
  assert.equal(isMetadataFile('latest-linux-arm64.yml.sig'), true);
  assert.equal(isMetadataFile('manifest.json'), true);

  assert.equal(isMetadataFile('Helm-2.1.4-mac-arm64.dmg'), false);
  assert.equal(isMetadataFile('Helm-2.1.4-mac-arm64.dmg.blockmap'), false);
  assert.equal(isMetadataFile('Helm-2.1.4-mac-arm64.zip'), false);
  assert.equal(isMetadataFile('Helm-2.1.4-mac-arm64.zip.blockmap'), false);

  const classified = classifyReleaseFiles(
    [
      'Helm-2.1.4-mac-arm64.dmg',
      'Helm-2.1.4-mac-arm64.zip',
      'Helm-2.1.4-mac-arm64.zip.blockmap',
      'latest-mac.yml',
      'latest-mac.yml.sig',
      'manifest.json',
    ],
    '/tmp/releases',
  );

  assert.deepEqual(
    classified.binaryFiles.map((f) => path.basename(f)),
    ['Helm-2.1.4-mac-arm64.dmg', 'Helm-2.1.4-mac-arm64.zip', 'Helm-2.1.4-mac-arm64.zip.blockmap'],
  );
  assert.deepEqual(
    classified.metadataFiles.map((f) => path.basename(f)),
    ['latest-mac.yml', 'latest-mac.yml.sig', 'manifest.json'],
  );
});

test('validateReleasesDirectory passes for complete dual dmg+zip+blockmap+Ed25519 release and rejects gaps', () => {
  const { dir, privateKeyBase64, publicKeyBase64 } = createValidReleaseFixture('2.1.4');

  try {
    const validated = validateReleasesDirectory(dir, {
      env: { ELECTRON_BUILDER_UPDATE_PUBLIC_KEY: publicKeyBase64 },
    });
    assert.equal(validated.manifest.version, '2.1.4');
    assert.equal(
      validated.metadataFiles.some((f) => path.basename(f) === 'latest-mac.yml.sig'),
      true,
    );

    // Also verifies signature by deriving public key from ELECTRON_BUILDER_UPDATE_SIGN_KEY
    const validatedViaPrivate = validateReleasesDirectory(dir, {
      env: { ELECTRON_BUILDER_UPDATE_SIGN_KEY: privateKeyBase64 },
    });
    assert.equal(validatedViaPrivate.manifest.version, '2.1.4');

    // Tampering with latest-mac.yml fails Ed25519 signature verification (via public or derived key)
    const origYaml = fs.readFileSync(path.join(dir, 'latest-mac.yml'), 'utf8');
    fs.writeFileSync(path.join(dir, 'latest-mac.yml'), `${origYaml}# tampered\n`, 'utf8');
    assert.throws(
      () =>
        validateReleasesDirectory(dir, {
          env: { ELECTRON_BUILDER_UPDATE_SIGN_KEY: privateKeyBase64 },
        }),
      /signature verification FAILED/i,
    );
    fs.writeFileSync(path.join(dir, 'latest-mac.yml'), origYaml, 'utf8');

    // Stale/mutated DMG bytes relative to latest-mac.yml SHA-512 are rejected before GCS upload
    const dmgPath = path.join(dir, 'Helm-2.1.4-mac-arm64.dmg');
    const origDmg = fs.readFileSync(dmgPath, 'utf8');
    fs.writeFileSync(dmgPath, 'stale-dmg-bytes', 'utf8');
    assert.throws(() => validateReleasesDirectory(dir), /SHA-512 mismatch/i);
    fs.writeFileSync(dmgPath, origDmg, 'utf8');

    // Missing sha512 on an artifact entry in latest-mac.yml is rejected
    const withoutShaYaml = origYaml.replace(/^\s+sha512: .*\n/m, '');
    fs.writeFileSync(path.join(dir, 'latest-mac.yml'), withoutShaYaml, 'utf8');
    assert.throws(() => validateReleasesDirectory(dir, { allowUnsigned: true }), /missing a required sha512/i);

    // Missing primary path in latest-mac.yml is rejected
    const withoutPathYaml = origYaml.replace(/^path: .*\n/m, '');
    fs.writeFileSync(path.join(dir, 'latest-mac.yml'), withoutPathYaml, 'utf8');
    assert.throws(() => validateReleasesDirectory(dir, { allowUnsigned: true }), /primary `path` must reference a \.zip/i);
    fs.writeFileSync(path.join(dir, 'latest-mac.yml'), origYaml, 'utf8');

    // Missing latest-mac.yml.sig fails unless --allow-unsigned
    const origSig = fs.readFileSync(path.join(dir, 'latest-mac.yml.sig'), 'utf8');
    fs.unlinkSync(path.join(dir, 'latest-mac.yml.sig'));
    assert.throws(() => validateReleasesDirectory(dir), /Missing Ed25519 signature file/i);
    fs.writeFileSync(path.join(dir, 'latest-mac.yml.sig'), origSig, 'utf8');

    // Missing .zip artifact fails
    fs.unlinkSync(path.join(dir, 'Helm-2.1.4-mac-arm64.zip'));
    assert.throws(() => validateReleasesDirectory(dir), /missing from/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('downloads router serves latest-mac.yml.sig with no-cache headers in both static and GCS redirect modes', async () => {
  const { dir } = createValidReleaseFixture('2.1.4');
  const prevReleasesDir = process.env.RELEASES_DIR;
  const prevBaseUrl = process.env.RELEASES_BASE_URL;

  try {
    process.env.RELEASES_DIR = dir;
    delete process.env.RELEASES_BASE_URL;

    const app = express();
    app.use(createDownloadsRouter());

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const base = `http://127.0.0.1:${address.port}`;

      // 1. Static fallback serves latest-mac.yml.sig with no-cache
      const staticSigRes = await fetch(`${base}/releases/latest-mac.yml.sig`);
      assert.equal(staticSigRes.status, 200);
      assert.equal(staticSigRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');

      // 2. GCS redirect mode redirects latest-mac.yml.sig with no-cache
      process.env.RELEASES_BASE_URL = 'https://storage.googleapis.com/helm-planner-releases';
      const redirectSigRes = await fetch(`${base}/releases/latest-mac.yml.sig`, {
        redirect: 'manual',
      });
      assert.equal(redirectSigRes.status, 302);
      assert.equal(redirectSigRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');
      assert.equal(
        redirectSigRes.headers.get('location'),
        'https://storage.googleapis.com/helm-planner-releases/latest-mac.yml.sig',
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    if (prevReleasesDir === undefined) delete process.env.RELEASES_DIR;
    else process.env.RELEASES_DIR = prevReleasesDir;
    if (prevBaseUrl === undefined) delete process.env.RELEASES_BASE_URL;
    else process.env.RELEASES_BASE_URL = prevBaseUrl;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
