import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const prodEnvPath = path.resolve(process.cwd(), '.env.production');
if (!fs.existsSync(prodEnvPath)) {
  console.error(
    'Error: .env.production not found in Helm Website/. Create .env.production (copied from .env.example with production values) before deploying so local dev .env values are never deployed to production.',
  );
  process.exit(1);
}

// Load .env.production strictly for Cloud Run deployment (dev/local continues using .env)
dotenv.config({ path: prodEnvPath, override: true });

const project = process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'helm-planner';
const service = process.env.CLOUD_RUN_SERVICE || 'focus-web';
const region = process.env.CLOUD_RUN_REGION || 'europe-west1';
const artifactRepo = process.env.ARTIFACT_REGISTRY_REPO || 'cloud-run-source-deploy';
const imageBase = `${region}-docker.pkg.dev/${project}/${artifactRepo}/${service}`;
const imageTag = `deploy-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`;
const imageRef = `${imageBase}:${imageTag}`;

const adminUser = process.env.ADMIN_USER?.trim();
const adminPassword = process.env.ADMIN_PASSWORD;

if (!adminUser || !adminPassword) {
  console.error(
    'Error: ADMIN_USER and ADMIN_PASSWORD must be set in your .env.production file before deploying.',
  );
  process.exit(1);
}

const envSecret = process.env.STATE_SIGNING_SECRET?.trim();
const isPlaceholderSecret = !envSecret || envSecret === 'replace-with-a-long-random-secret';
const signingSecret = isPlaceholderSecret ? randomBytes(32).toString('hex') : envSecret;

const optionalEnvKeys = [
  'APP_ENV',
  'APP_BASE_URL',
  'DEFAULT_CALLBACK_PORT',
  'ENABLE_RESTRICTED_GOOGLE_SCOPES',
  'DEFAULT_CURRENCY',
  'PRICE_USD_MONTHLY',
  'PRICE_USD_ANNUAL',
  'PRICE_USD_FOUNDING',
  'PRICE_GBP_MONTHLY',
  'PRICE_GBP_ANNUAL',
  'PRICE_GBP_FOUNDING',
  'PRICE_EUR_MONTHLY',
  'PRICE_EUR_ANNUAL',
  'PRICE_EUR_FOUNDING',
  'FOUNDING_OFFER_ENABLED',
  'FOUNDING_MEMBER_CAP',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PRICE_PRO_MONTHLY',
  'STRIPE_PRICE_PRO_ANNUAL',
  'STRIPE_PRICE_PRO_USD_MONTHLY',
  'STRIPE_PRICE_PRO_USD_ANNUAL',
  'STRIPE_PRICE_PRO_USD_FOUNDING',
  'STRIPE_PRICE_PRO_GBP_MONTHLY',
  'STRIPE_PRICE_PRO_GBP_ANNUAL',
  'STRIPE_PRICE_PRO_GBP_FOUNDING',
  'STRIPE_PRICE_PRO_EUR_MONTHLY',
  'STRIPE_PRICE_PRO_EUR_ANNUAL',
  'STRIPE_PRICE_PRO_EUR_FOUNDING',
  'TRIAL_DAYS',
  'MAX_DEVICES_PER_LICENSE',
  'LICENSE_LEASE_SECONDS',
  'LICENSE_SIGNING_PRIVATE_KEY',
  'LICENSE_SIGNING_PUBLIC_KEY',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_WEB_API_KEY',
  'FIREBASE_AUTH_DOMAIN',
  'FIREBASE_APP_ID',
  'CLOUD_SYNC_ENCRYPTION_KEY',
  'OAUTH_TOKEN_ENCRYPTION_KEY',
  'FIRESTORE_DATABASE_ID',
  'RELEASES_BASE_URL',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'CONTACT_TO_EMAIL',
  'HCAPTCHA_SITE_KEY',
  'HCAPTCHA_SECRET_KEY',
];

const optionalEntries = optionalEnvKeys
  .map((key) => [key, process.env[key]?.trim()])
  .filter(([, value]) => Boolean(value));

const envEntries = [
  ['NODE_ENV', 'production'],
  ['STATE_SIGNING_SECRET', signingSecret],
  ['ADMIN_USER', adminUser],
  ['ADMIN_PASSWORD', adminPassword],
  ...optionalEntries,
];

function formatGcloudEnvVars(entries) {
  const values = entries.map(([, v]) => v);
  if (values.every((v) => !v.includes(','))) {
    return entries.map(([k, v]) => `${k}=${v}`).join(',');
  }

  const candidates = ['@', '~', '|', '#', ';', ':'];
  const delimiter = candidates.find((d) => values.every((v) => !v.includes(d)));
  if (!delimiter) {
    throw new Error('Could not find a safe delimiter for gcloud --set-env-vars.');
  }
  return `^${delimiter}^${entries.map(([k, v]) => `${k}=${v}`).join(delimiter)}`;
}

const buildArgs = [
  'builds',
  'submit',
  '.',
  '--project',
  project,
  '--region',
  region,
  '--config',
  'cloudbuild.yaml',
  `--substitutions=_IMAGE=${imageBase},_TAG=${imageTag}`,
];

const deployArgs = [
  'run',
  'deploy',
  service,
  '--project',
  project,
  '--image',
  imageRef,
  '--region',
  region,
  '--allow-unauthenticated',
  '--min-instances',
  '0',
  '--max-instances',
  '2',
  '--memory',
  '256Mi',
  `--set-env-vars=${formatGcloudEnvVars(envEntries)}`,
];

const isDryRun = process.argv.includes('--dry-run');

console.log(
  `Deploying "${service}" to Cloud Run (${project}/${region}) using .env.production with ADMIN_USER="${adminUser}" and ${
    isPlaceholderSecret ? 'newly generated' : '.env.production'
  } STATE_SIGNING_SECRET...`,
);

if (isDryRun) {
  const secretKeys = new Set([
    'STATE_SIGNING_SECRET',
    'ADMIN_PASSWORD',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'LICENSE_SIGNING_PRIVATE_KEY',
    'CLOUD_SYNC_ENCRYPTION_KEY',
    'OAUTH_TOKEN_ENCRYPTION_KEY',
    'RESEND_API_KEY',
    'HCAPTCHA_SECRET_KEY',
  ]);
  const redactedEntries = envEntries.map(([k, v]) =>
    secretKeys.has(k) ? `${k}=***` : `${k}=${v}`,
  );
  const redactedDeployArgs = deployArgs.map((arg) =>
    arg.startsWith('--set-env-vars=')
      ? `--set-env-vars=${redactedEntries.join(',')}`
      : arg,
  );
  console.log('[dry-run] step 1 (build): gcloud', buildArgs.join(' '));
  console.log('[dry-run] step 2 (deploy): gcloud', redactedDeployArgs.join(' '));
  process.exit(0);
}

console.log(`\n[1/2] Building and caching container image (${imageRef}) via Cloud Build (${region}, e2-highcpu-8)...`);
const buildResult = spawnSync('gcloud', buildArgs, { stdio: 'inherit' });
if (buildResult.error) {
  console.error('Failed to run gcloud builds submit:', buildResult.error.message);
  process.exit(1);
}
if ((buildResult.status ?? 1) !== 0) {
  process.exit(buildResult.status ?? 1);
}

console.log(`\n[2/2] Deploying ${imageRef} to Cloud Run service "${service}" (${region})...`);
const deployResult = spawnSync('gcloud', deployArgs, { stdio: 'inherit' });
if (deployResult.error) {
  console.error('Failed to run gcloud run deploy:', deployResult.error.message);
  process.exit(1);
}

process.exit(deployResult.status ?? 1);
