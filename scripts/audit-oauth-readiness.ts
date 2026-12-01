import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { getSlackWorkspaceCount, listProviders } from '../src/db/firestore.js';
import { auditOAuthReadiness } from '../src/services/oauthReadiness.js';
import type { OAuthProviderConfig } from '../src/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const csvPath = path.join(rootDir, 'data', 'providers.csv');
const publicDir = path.join(rootDir, 'public');

const strictMode = process.argv.includes('--strict');
const skipFirestore = process.argv.includes('--local-only');

async function main(): Promise<void> {
  const csvContent = fs.readFileSync(csvPath, 'utf8');

  let liveProviders: OAuthProviderConfig[] | undefined;
  let uniqueSlackWorkspaces = 0;
  let firestoreStatus = 'skipped (--local-only)';

  if (!skipFirestore) {
    const hasFirestoreTarget = Boolean(
      process.env.FIRESTORE_EMULATOR_HOST ||
        process.env.GOOGLE_CLOUD_PROJECT ||
        config.firebaseProjectId ||
        config.firebaseServiceAccountJson,
    );

    if (hasFirestoreTarget) {
      try {
        const [providers, slackCount] = await Promise.race([
          Promise.all([listProviders(), getSlackWorkspaceCount().catch(() => 0)]),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Firestore lookup timed out after 5s')), 5000),
          ),
        ]);
        liveProviders = providers;
        uniqueSlackWorkspaces = slackCount;
        firestoreStatus = `connected (${providers.length} providers loaded)`;
      } catch (err) {
        firestoreStatus = `unavailable (${err instanceof Error ? err.message : String(err)})`;
      }
    } else {
      firestoreStatus = 'not configured locally (no GCP/Firebase project or emulator env set)';
    }
  }

  const report = auditOAuthReadiness({
    csvContent,
    liveProviders,
    publicDir,
    uniqueSlackWorkspaces,
    applicationObjectId: config.entraApplicationObjectId,
    mpnId: config.entraMpnId,
    associatedAppIds: config.entraAssociatedAppIds,
    publisherVerified: config.entraPublisherVerified,
  });

  console.log('=== Helm Third-Party OAuth Readiness Audit ===');
  console.log(`Firestore: ${firestoreStatus}`);
  console.log(`CSV parse errors: ${report.csvErrors.length}`);
  console.log(
    `Least-privilege policy checks: ${report.summary.policiesPassing}/${report.summary.policiesChecked} passing`,
  );
  console.log(
    `Non-Google OAuth live credentials ready: ${report.summary.nonGoogleOAuthReady}/${report.summary.nonGoogleOAuthTotal}`,
  );
  console.log('');
  console.log('--- Provider Least-Privilege & Credential Status ---');
  for (const p of report.providers) {
    const scopeLabel = p.leastPrivilegeOk ? 'OK' : 'FAIL';
    const credLabel = p.credentialsConfigured && p.enabled ? 'READY' : 'UNCONFIGURED';
    console.log(`  [${scopeLabel}] ${p.providerId} (${p.family}) | creds=${credLabel} | redirect=${p.redirectUri}`);
    for (const issue of p.issues) {
      console.log(`     - ${issue}`);
    }
  }

  console.log('');
  console.log('--- Microsoft Entra ID Publisher Verification ---');
  console.log(`  Ready: ${report.entraVerification.ready}`);
  console.log(`  Domain association URL: ${report.entraVerification.domainAssociationUrl}`);
  console.log(
    `  Graph Explorer fallback: ${report.entraVerification.graphMethod} ${report.entraVerification.graphEndpoint}`,
  );
  console.log(`  Payload: ${JSON.stringify(report.entraVerification.graphPayload)}`);
  for (const m of report.entraVerification.missing) {
    console.log(`  Missing: ${m}`);
  }

  console.log('');
  console.log('--- Slack App Directory Prerequisites ---');
  console.log(`  Ready: ${report.slackDirectory.ready}`);
  console.log(`  Icon (${report.slackDirectory.iconUrl}): ${report.slackDirectory.iconPresent}`);
  console.log(`  Privacy (${report.slackDirectory.privacyUrl}): ${report.slackDirectory.privacyPolicyPresent}`);
  console.log(`  Terms (${report.slackDirectory.termsUrl}): ${report.slackDirectory.termsPresent}`);
  console.log(`  Support (${report.slackDirectory.supportUrl}): ${report.slackDirectory.supportPagePresent}`);
  console.log(
    `  Workspaces: ${report.slackDirectory.uniqueWorkspaces}/${report.slackDirectory.workspaceThreshold}`,
  );
  for (const m of report.slackDirectory.missing) {
    console.log(`  Missing: ${m}`);
  }

  if (strictMode && !report.ok) {
    console.error('\nStrict OAuth readiness check FAILED.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('OAuth readiness audit failed:', err);
  process.exit(1);
});
