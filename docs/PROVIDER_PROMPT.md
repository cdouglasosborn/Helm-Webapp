# Gemini / AI Prompt Template — Helm OAuth Broker Providers

Copy and paste the prompt below into Gemini (or any AI assistant), replacing `[LIST YOUR APPS HERE]` with the app(s) you want to add or update. The output can be pasted directly into **Bulk CSV Import / Update** at `/admin`.

---

## Prompt to Copy

```text
You are generating RFC-4180 CSV rows for the Helm OAuth 2.0 & API Key Broker.
Output ONLY a single valid CSV code block (header row + data rows) followed by a brief "Notes & Omitted Apps" bullet list for any apps that require tenant placeholders, developer-console scope setup, or could not be included.

### Required CSV Header (exact column names and order)
providerId,name,authType,clientId,clientSecret,authorizeUrl,tokenUrl,scopes,scopeSeparator,authMethod,contentType,extraAuthParams,tokenPath,pkce,apiKeyDocsUrl,apiKeyHeader,enabled

### Column Specification
1. providerId: Lowercase slug matching `^[a-z0-9_-]+$` (e.g. `google_calendar`, `todoist`, `microsoft_teams`).
2. name: Human-readable display name (e.g. `Google Calendar`).
3. authType:
   - `oauth2` for standard OAuth 2.0 Authorization Code flow.
   - `api_key` ONLY if the app has no public self-serve OAuth 2.0 flow, but DOES have a cloud REST/GraphQL API using a Personal Access Token or API Key.
   - If the app has NO cloud OAuth 2.0 AND NO standard user API key (e.g. local-only desktop apps, shut-down services, or enterprise-approval-only APIs), OMIT it from the CSV and explain why in "Notes & Omitted Apps".
4. clientId: Leave BLANK (do not invent placeholders).
5. clientSecret: Leave BLANK (do not invent placeholders).
6. authorizeUrl: Official OAuth 2.0 authorization endpoint URL (blank if `authType=api_key`). Use `{tenant}` if tenant-specific.
7. tokenUrl: Official OAuth 2.0 token exchange endpoint URL (blank if `authType=api_key`).
8. scopes: Space-separated list of official OAuth 2.0 scopes covering:
   - Reading & listing items
   - Searching
   - Creating & editing items
   - Viewing "priority", starred, notifications, or "inbox" items
   - Refresh tokens (`offline_access` / `refresh_token`) where required by the provider
   Leave blank if the provider configures scopes solely in its developer console (e.g., Notion, ClickUp, Pipedrive) or if `authType=api_key`.
9. scopeSeparator: Usually a single space ` `. Use `","` (quoted comma) only for providers that require comma-separated scopes (e.g., Todoist, Slack).
10. authMethod: `body` (client_id & client_secret in POST body) or `basic_header` (HTTP Basic Auth header, e.g., Notion, Airtable, Dropbox, Pipedrive, Zoom). Leave blank for `api_key`.
11. contentType: `form` (`application/x-www-form-urlencoded`) or `json` (`application/json`, e.g., Notion, Jira, GitHub). Leave blank for `api_key`.
12. extraAuthParams: Valid minified JSON object (escape quotes per RFC-4180 CSV rules, e.g. `"{""access_type"":""offline"",""prompt"":""consent""}"`), or `{}` if none. Use this for required query params like Google's `access_type`/`prompt`, Notion's `owner`, Jira's `audience`, Basecamp's `type`, Dropbox's `token_access_type`, or Slack's `user_scope`.
13. tokenPath: Dot-notation path to the access token in the JSON token response. Default `access_token` (use `authed_user.access_token` for Slack user tokens).
14. pkce: `true` if the provider requires PKCE S256 (e.g., Airtable), otherwise `false`.
15. apiKeyDocsUrl: Direct URL where a user generates their API key/PAT (only for `authType=api_key`, blank for `oauth2`).
16. apiKeyHeader: Auth header or query format hint for the Helm client (e.g., `Authorization: Bearer`, `Shortcut-Token`, `x-goog-api-key`; only for `authType=api_key`, blank for `oauth2`).
17. enabled: `false` for `oauth2` rows (since clientId/clientSecret are blank), `true` for `api_key` rows.

### Formatting Rules
- Follow RFC-4180 strictly: quote any field containing a comma or double-quote, and double any internal quotes (`""`).
- Deduplicate apps if any appear more than once.
- Sort rows alphabetically by `providerId`.
- Do NOT guess deprecated or shut-down APIs; verify current official endpoints.

### Apps to Generate
[LIST YOUR APPS HERE]
```
