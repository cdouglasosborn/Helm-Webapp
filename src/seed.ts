import 'dotenv/config';
import { upsertProvider } from './db/firestore.js';
import type { OAuthProviderData } from './types.js';

interface SeedTemplate {
  id: string;
  data: OAuthProviderData;
}

const templates: SeedTemplate[] = [
  {
    id: 'todoist',
    data: {
      name: 'Todoist',
      authType: 'oauth2',
      clientId: process.env.TODOIST_CLIENT_ID || 'REPLACE_WITH_TODOIST_CLIENT_ID',
      clientSecret: process.env.TODOIST_CLIENT_SECRET || 'REPLACE_WITH_TODOIST_CLIENT_SECRET',
      authorizeUrl: 'https://todoist.com/oauth/authorize',
      tokenUrl: 'https://todoist.com/oauth/access_token',
      scopes: ['data:read_write'],
      scopeSeparator: ',',
      authMethod: 'body',
      contentType: 'form',
      extraAuthParams: {},
      tokenPath: 'access_token',
      pkce: false,
      apiKeyDocsUrl: '',
      apiKeyHeader: '',
      enabled: true,
    },
  },
  {
    id: 'notion',
    data: {
      name: 'Notion',
      authType: 'oauth2',
      clientId: process.env.NOTION_CLIENT_ID || 'REPLACE_WITH_NOTION_CLIENT_ID',
      clientSecret: process.env.NOTION_CLIENT_SECRET || 'REPLACE_WITH_NOTION_CLIENT_SECRET',
      authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
      tokenUrl: 'https://api.notion.com/v1/oauth/token',
      scopes: [],
      scopeSeparator: ' ',
      authMethod: 'basic_header',
      contentType: 'json',
      extraAuthParams: {
        owner: 'user',
      },
      tokenPath: 'access_token',
      pkce: false,
      apiKeyDocsUrl: '',
      apiKeyHeader: '',
      enabled: true,
    },
  },
];

async function main(): Promise<void> {
  console.log('Seeding OAuth provider templates into Firestore (collection: oauth_providers)...');

  for (const template of templates) {
    const saved = await upsertProvider(template.id, template.data);
    console.log(
      `  ✓ Seeded "${saved.id}" (${saved.name}) — authMethod=${saved.authMethod}, contentType=${saved.contentType}`,
    );
  }

  console.log(
    '\nDone! Visit /admin to replace any placeholder Client ID / Client Secret values with your real OAuth app credentials.',
  );
}

main().catch((err) => {
  console.error('Failed to seed OAuth providers:', err);
  process.exit(1);
});
