import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return fallback;
}

const bucket = getArg('--bucket', process.env.RELEASES_GCS_BUCKET || 'helm-planner-releases');
const project = getArg('--project', process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'helm-planner');
const sourceDir = path.resolve(process.cwd(), getArg('--dir', 'public/releases'));
const isDryRun = process.argv.includes('--dry-run');

if (!fs.existsSync(sourceDir)) {
  console.error(`Error: Release directory not found: ${sourceDir}`);
  process.exit(1);
}

const entries = fs
  .readdirSync(sourceDir, { withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
  .map((entry) => entry.name);

const isMetadataFile = (name) => /^latest(-[a-z0-9]+)?\.ya?ml$/i.test(name) || name === 'manifest.json';

const binaryFiles = entries.filter((name) => !isMetadataFile(name)).map((name) => path.join(sourceDir, name));
const metadataFiles = entries.filter((name) => isMetadataFile(name)).map((name) => path.join(sourceDir, name));

if (binaryFiles.length === 0 && metadataFiles.length === 0) {
  console.error(`Error: No release files found in ${sourceDir}`);
  process.exit(1);
}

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

// Upload immutable binaries/blockmaps first, then metadata (manifest.json, latest*.yml) last
// so clients never observe a manifest referencing an artifact that hasn't finished uploading.
runUpload(binaryFiles, 'public, max-age=31536000, immutable', 'Uploading versioned installers & blockmaps');
runUpload(metadataFiles, 'no-cache, max-age=0', 'Uploading release manifests');

console.log(`\nDone! Public base URL: https://storage.googleapis.com/${bucket}`);
