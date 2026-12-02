import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ED25519_SIGNATURE_BYTES = 64;

export function isMetadataFile(name) {
  return /^latest(-[a-z0-9-]+)?\.ya?ml(\.sig)?$/i.test(name) || name === 'manifest.json';
}

export function classifyReleaseFiles(entries, sourceDir) {
  const binaryFiles = [];
  const metadataFiles = [];

  for (const name of [...entries].sort()) {
    const fullPath = path.join(sourceDir, name);
    if (isMetadataFile(name)) {
      metadataFiles.push(fullPath);
    } else {
      binaryFiles.push(fullPath);
    }
  }

  return { binaryFiles, metadataFiles };
}

function parseLatestYaml(yamlText) {
  const lines = String(yamlText || '').replace(/\r\n/g, '\n').split('\n');
  let version = null;
  let primaryPath = null;
  const files = [];
  let inFiles = false;
  let current = null;

  const stripQuotes = (v) => v.trim().replace(/^['"]|['"]$/g, '');

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
      inFiles = false;
      current = null;
      const top = rawLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (!top) continue;
      if (top[1] === 'version') version = stripQuotes(top[2]);
      else if (top[1] === 'path') primaryPath = stripQuotes(top[2]);
      else if (top[1] === 'files') inFiles = true;
      continue;
    }

    if (inFiles) {
      const item = rawLine.match(/^\s*-\s+([A-Za-z0-9_-]+):\s*(.*)$/);
      if (item) {
        current = { [item[1]]: stripQuotes(item[2]) };
        files.push(current);
        continue;
      }
      const prop = rawLine.match(/^\s+([A-Za-z0-9_-]+):\s*(.*)$/);
      if (prop && current) {
        current[prop[1]] = stripQuotes(prop[2]);
      }
    }
  }

  return { version, path: primaryPath, files };
}

function decodePemOrBase64(raw, label = 'Ed25519 key') {
  const trimmed = String(raw || '').trim();
  if (trimmed.includes('-----BEGIN ')) {
    return `${trimmed.replace(/\r\n/g, '\n')}\n`;
  }
  const normalized = trimmed.replace(/\s+/g, '');
  const decoded = Buffer.from(normalized, 'base64').toString('utf8').trim();
  if (!decoded.includes('-----BEGIN ')) {
    throw new Error(`Invalid ${label} format.`);
  }
  return `${decoded.replace(/\r\n/g, '\n')}\n`;
}

function sha512Base64File(filePath) {
  return crypto.createHash('sha512').update(fs.readFileSync(filePath)).digest('base64');
}

function resolveExpectedEd25519PublicKey(env = process.env) {
  const explicitPublicRaw = (
    env.ELECTRON_BUILDER_UPDATE_PUBLIC_KEY ||
    env.HELM_UPDATE_SIGN_PUBLIC_KEY ||
    ''
  ).trim();

  let privateRaw = (
    env.ELECTRON_BUILDER_UPDATE_SIGN_KEY ||
    env.HELM_UPDATE_SIGN_PRIVATE_KEY ||
    ''
  ).trim();
  const privateFile = (
    env.ELECTRON_BUILDER_UPDATE_SIGN_KEY_FILE ||
    env.HELM_UPDATE_SIGN_PRIVATE_KEY_FILE ||
    ''
  ).trim();
  if (!privateRaw && privateFile) {
    if (!fs.existsSync(privateFile)) {
      throw new Error('ELECTRON_BUILDER_UPDATE_SIGN_KEY_FILE does not exist on disk.');
    }
    privateRaw = fs.readFileSync(privateFile, 'utf8').trim();
  }

  let derivedPublicKey = null;
  if (privateRaw) {
    const privKeyObj = crypto.createPrivateKey(decodePemOrBase64(privateRaw, 'Ed25519 private key'));
    if (privKeyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error('Configured update manifest signing key is not an Ed25519 key.');
    }
    derivedPublicKey = crypto.createPublicKey(privKeyObj);
  }

  if (explicitPublicRaw) {
    const pubKeyObj = crypto.createPublicKey(
      decodePemOrBase64(explicitPublicRaw, 'Ed25519 public key'),
    );
    if (pubKeyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error('Configured update manifest public key is not an Ed25519 key.');
    }
    if (derivedPublicKey) {
      const explicitDer = pubKeyObj.export({ type: 'spki', format: 'der' });
      const derivedDer = derivedPublicKey.export({ type: 'spki', format: 'der' });
      if (!explicitDer.equals(derivedDer)) {
        throw new Error(
          'Configured update manifest public key does not match the Ed25519 private signing key.',
        );
      }
    }
    return pubKeyObj;
  }

  return derivedPublicKey;
}

function detectArchBucket(filename) {
  const lower = filename.toLowerCase();
  if (lower.includes('universal')) return 'universal';
  if (lower.includes('arm64')) return 'arm64';
  if (lower.includes('x64') || lower.includes('x86_64')) return 'x64';
  return 'default';
}

/**
 * Validate release directory completeness before uploading to gs://helm-planner-releases:
 *  - `manifest.json` must exist and be valid JSON
 *  - When `latest-mac.yml` is present:
 *    - Must match `manifest.json` version
 *    - Must contain matching `.dmg` and `.zip` entries for `universal` or both `arm64` + `x64`
 *    - Primary `path` must reference a `.zip` artifact (for Squirrel.Mac)
 *    - Every referenced `.dmg` / `.zip` and its `.blockmap` must exist in `sourceDir`
 *    - `latest-mac.yml.sig` must exist with a valid 64-byte Ed25519 signature (and is
 *      cryptographically verified when `ELECTRON_BUILDER_UPDATE_PUBLIC_KEY` or
 *      `HELM_UPDATE_SIGN_PUBLIC_KEY` is provided) unless `allowUnsigned: true`.
 *
 * @param {string} sourceDir
 * @param {object} [options]
 */
export function validateReleasesDirectory(
  sourceDir,
  { allowUnsigned = false, env = process.env } = {},
) {
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`Release directory not found: ${sourceDir}`);
  }

  const entries = fs
    .readdirSync(sourceDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();

  if (entries.length === 0) {
    throw new Error(`No release files found in ${sourceDir}`);
  }

  if (!entries.includes('manifest.json')) {
    throw new Error(`Missing manifest.json in ${sourceDir}. Run \`npm run release:sync\` in apps/desktop first.`);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(sourceDir, 'manifest.json'), 'utf8'));
  } catch {
    throw new Error(`Invalid JSON in ${path.join(sourceDir, 'manifest.json')}`);
  }

  if (!manifest?.version || typeof manifest.version !== 'string') {
    throw new Error('manifest.json is missing a valid `version` field.');
  }

  if (entries.includes('latest-mac.yml')) {
    const macManifestPath = path.join(sourceDir, 'latest-mac.yml');
    const macBytes = fs.readFileSync(macManifestPath);
    const macYaml = macBytes.toString('utf8');
    const parsedMac = parseLatestYaml(macYaml);

    if (!parsedMac.version) {
      throw new Error('latest-mac.yml is missing a `version` field.');
    }
    if (parsedMac.version !== manifest.version) {
      throw new Error(
        `Version mismatch between latest-mac.yml (${parsedMac.version}) and manifest.json (${manifest.version}).`,
      );
    }
    if (!parsedMac.path || !parsedMac.path.toLowerCase().endsWith('.zip')) {
      throw new Error(
        `latest-mac.yml primary \`path\` must reference a .zip artifact for Squirrel.Mac (got "${parsedMac.path || 'missing'}").`,
      );
    }

    const zipArches = new Set();
    const dmgArches = new Set();

    for (const fileEntry of parsedMac.files) {
      const name = fileEntry.url;
      if (!name) {
        throw new Error('latest-mac.yml contains a file entry without a `url`.');
      }
      if (!entries.includes(name)) {
        throw new Error(`Artifact referenced in latest-mac.yml is missing from ${sourceDir}: ${name}`);
      }
      const lower = name.toLowerCase();
      const arch = detectArchBucket(name);
      if (lower.endsWith('.zip')) zipArches.add(arch);
      if (lower.endsWith('.dmg')) dmgArches.add(arch);

      if ((lower.endsWith('.zip') || lower.endsWith('.dmg')) && !entries.includes(`${name}.blockmap`)) {
        throw new Error(`Missing differential .blockmap for macOS artifact: ${name}.blockmap`);
      }

      if (lower.endsWith('.zip') || lower.endsWith('.dmg')) {
        if (!fileEntry.sha512) {
          throw new Error(
            `Artifact ${name} in latest-mac.yml is missing a required sha512 digest.`,
          );
        }
        const actualSha512 = sha512Base64File(path.join(sourceDir, name));
        if (actualSha512 !== fileEntry.sha512) {
          throw new Error(
            `SHA-512 mismatch for ${name} in latest-mac.yml (on-disk binary differs from manifest).`,
          );
        }
      }
    }

    const hasCoverage = (set) => set.has('universal') || (set.has('arm64') && set.has('x64'));
    if (!hasCoverage(zipArches)) {
      throw new Error(
        `latest-mac.yml must include .zip artifacts for universal or both arm64 + x64 (found: ${[...zipArches].join(', ') || 'none'}).`,
      );
    }
    if (!hasCoverage(dmgArches)) {
      throw new Error(
        `latest-mac.yml must include .dmg artifacts for universal or both arm64 + x64 (found: ${[...dmgArches].join(', ') || 'none'}).`,
      );
    }
    for (const arch of dmgArches) {
      if (!zipArches.has(arch)) {
        throw new Error(`macOS artifact mismatch: .dmg exists for "${arch}" without matching .zip.`);
      }
    }
    for (const arch of zipArches) {
      if (!dmgArches.has(arch)) {
        throw new Error(`macOS artifact mismatch: .zip exists for "${arch}" without matching .dmg.`);
      }
    }

    if (!allowUnsigned) {
      if (!entries.includes('latest-mac.yml.sig')) {
        throw new Error(
          'Missing Ed25519 signature file latest-mac.yml.sig in releases directory. Sign manifests in apps/desktop before publishing to GCS.',
        );
      }
      const sigRaw = fs.readFileSync(path.join(sourceDir, 'latest-mac.yml.sig'), 'utf8').trim();
      if (!sigRaw || !/^[A-Za-z0-9+/]+=*$/.test(sigRaw)) {
        throw new Error('Malformed base64 signature in latest-mac.yml.sig.');
      }
      const sigBuf = Buffer.from(sigRaw, 'base64');
      if (sigBuf.length !== ED25519_SIGNATURE_BYTES) {
        throw new Error(
          `Invalid Ed25519 signature length in latest-mac.yml.sig (expected ${ED25519_SIGNATURE_BYTES} bytes, got ${sigBuf.length}).`,
        );
      }

      const keyObj = resolveExpectedEd25519PublicKey(env);
      if (keyObj) {
        const verified = crypto.verify(null, macBytes, keyObj, sigBuf);
        if (!verified) {
          throw new Error(
            'Ed25519 cryptographic signature verification FAILED for latest-mac.yml against configured public key.',
          );
        }
      }
    }
  }

  return {
    entries,
    manifest,
    ...classifyReleaseFiles(entries, sourceDir),
  };
}

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return fallback;
}

function runCli() {
  const bucket = getArg('--bucket', process.env.RELEASES_GCS_BUCKET || 'helm-planner-releases');
  const project = getArg('--project', process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'helm-planner');
  const sourceDir = path.resolve(process.cwd(), getArg('--dir', 'public/releases'));
  const isDryRun = process.argv.includes('--dry-run');
  const allowUnsigned =
    process.argv.includes('--allow-unsigned') ||
    process.env.HELM_ALLOW_UNSIGNED_UPDATE_MANIFEST === '1';

  const { binaryFiles, metadataFiles } = validateReleasesDirectory(sourceDir, {
    allowUnsigned,
    env: process.env,
  });

  function runUpload(files, cacheControl, label) {
    if (files.length === 0) return;
    const args = [
      'storage',
      'cp',
      '--project',
      project,
      `--cache-control=${cacheControl}`,
      ...files,
      `gs://${bucket}/`,
    ];

    console.log(`\n[publish-releases] ${label} (${files.length} file${files.length === 1 ? '' : 's'}) -> gs://${bucket}/`);
    if (isDryRun) {
      console.log('[dry-run] gcloud', args.join(' '));
      return;
    }

    const result = spawnSync('gcloud', args, { stdio: 'inherit' });
    if (result.error) {
      console.error('Failed to run gcloud storage cp:', result.error.message);
      process.exit(1);
    }
    if ((result.status ?? 1) !== 0) {
      process.exit(result.status ?? 1);
    }
  }

  // Upload immutable binaries/blockmaps first, then metadata (manifest.json, latest*.yml, latest*.yml.sig)
  // last with no-cache so clients never observe a manifest referencing an artifact that hasn't uploaded
  // or a stale cached .sig file.
  runUpload(binaryFiles, 'public, max-age=31536000, immutable', 'Uploading versioned installers & blockmaps');
  runUpload(metadataFiles, 'no-cache, max-age=0', 'Uploading release manifests & Ed25519 signatures');

  console.log(`\nDone! Public base URL: https://storage.googleapis.com/${bucket}`);
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectExecution) {
  try {
    runCli();
  } catch (err) {
    console.error(`[publish-releases] ERROR: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
}
