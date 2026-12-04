# Third-Party OAuth Readiness & Publisher Verification (APO-30)

This guide documents the least-privilege OAuth audit for Helm's non-Google providers (`auth.helmplanner.com`), Microsoft Entra ID Publisher Verification steps, and Slack App Directory prerequisites.

---

## 1. Least-Privilege Scope Matrix (`data/providers.csv` & `apps/desktop/src/main/oauth.ts`)

All brokered OAuth providers use the callback URI:

```text
https://auth.helmplanner.com/oauth/callback?provider=<providerId>
```

| Provider Family | `providerId` | Auth / Content / Token Path | Least-Privilege Scopes | Notes |
| --- | --- | --- | --- | --- |
| Microsoft Graph | `outlook_calendar` | `body` / `form` / `access_token` | `offline_access User.Read Calendars.ReadWrite` | No mail scopes (`Mail.*`) |
| Microsoft Graph | `microsoft_to_do` | `body` / `form` / `access_token` | `offline_access User.Read Tasks.ReadWrite` | Canonical ID matches `@helm/core` (`microsoft_to_do`) |
| Microsoft Graph | `microsoft_planner` | `body` / `form` / `access_token` | `offline_access User.Read Tasks.ReadWrite Group.Read.All` | Read group plans + task completion sync |
| Microsoft Graph | `microsoft_teams` | `body` / `form` / `access_token` | `offline_access User.Read Chat.Read ChannelMessage.Read.All` | Read-only chat & channel search |
| Microsoft Graph | `onedrive` | `body` / `form` / `access_token` | `offline_access User.Read Files.Read` | Read-only recent files |
| Microsoft Graph | `onenote` | `body` / `form` / `access_token` | `offline_access User.Read Notes.ReadWrite` | Notebook pages |
| Microsoft Graph | `outlook_contacts` | `body` / `form` / `access_token` | `offline_access User.Read Contacts.ReadWrite` | Read & create contacts |
| Microsoft Graph | `sharepoint` | `body` / `form` / `access_token` | `offline_access User.Read Sites.Read.All` | Read-only SharePoint sites |
| Slack | `slack` | `body` / `form` / `authed_user.access_token` | `extraAuthParams.user_scope`: `search:read,stars:read,stars:write,reminders:write,users.profile:write` | User tokens only; excludes channel/DM history & `chat:write` |
| Notion | `notion` | `basic_header` / `json` / `access_token` | Configured in Notion Portal (`extraAuthParams.owner=user`) | Redirect URI: `https://auth.helmplanner.com/oauth/callback?provider=notion` |
| Linear | `linear` | `body` / `form` / `access_token` (`pkce=true`) | `read,write` | Desktop uses direct PKCE (`HELM_LINEAR_CLIENT_ID` -> `http://127.0.0.1:13791/callback`); broker CSV also aligned |
| Todoist | `todoist` | `body` / `form` / `access_token` | `data:read_write` (`,`) | Redirect URI: `https://auth.helmplanner.com/oauth/callback?provider=todoist` |

---

## 2. Microsoft Entra ID Publisher Verification

### Required Identifiers (fill in from Azure / Microsoft Partner Center)

| Field | Env Var (`Helm Website`) | Value / Where to Find |
| --- | --- | --- |
| Application (Client) ID | `ENTRA_ASSOCIATED_APP_IDS` | Entra ID -> App registrations -> Helm -> **Application (client) ID** |
| Application Object ID (`application-object-id`) | `ENTRA_APPLICATION_OBJECT_ID` | Entra ID -> App registrations -> Helm -> **Object ID** (NOT the Client ID) |
| MPN PartnerGlobal ID (`verifiedPublisherId`) | `ENTRA_MPN_ID` | Microsoft Partner Center -> Account settings -> Organization profile -> **PartnerID / MPN ID** |
| Verification Flag | `ENTRA_PUBLISHER_VERIFIED` | Set to `true` once Entra shows the verified blue badge |

### Domain Association Endpoint

`Helm Website` serves `/.well-known/microsoft-identity-association.json` on `www.helmplanner.com`, `helmplanner.com`, and `auth.helmplanner.com`.

- Configure `ENTRA_ASSOCIATED_APP_IDS=<application-client-id>` (or save the Microsoft OAuth `clientId` in `/admin`).
- Verify `GET https://www.helmplanner.com/.well-known/microsoft-identity-association.json` returns:

```json
{
  "associatedApplications": [
    {
      "applicationId": "<application-client-id>"
    }
  ]
}
```

### Graph Explorer Fallback Payload

If the Entra portal UI throws a generic service error during Publisher Verification, sign into [Microsoft Graph Explorer](https://developer.microsoft.com/en-us/graph/graph-explorer) as a Global Administrator / Application Administrator with `Application.ReadWrite.All` consent and execute:

- **Method & URL:**
  ```text
  POST https://graph.microsoft.com/v1.0/applications/{application-object-id}/setVerifiedPublisher
  ```
- **Request Body:**
  ```json
  {
    "verifiedPublisherId": "<MPN_PARTNER_GLOBAL_ID>"
  }
  ```

---

## 3. Slack App Directory Submission Prerequisites

1. **App Icon (512x512–2000x2000 PNG):** `https://www.helmplanner.com/assets/helm-icon-1024.png` (`public/assets/helm-icon-1024.png`, 1024x1024 RGBA PNG).
2. **Privacy Policy URL:** `https://www.helmplanner.com/privacy.html`
3. **Terms of Service URL:** `https://www.helmplanner.com/terms.html`
4. **Support & Contact URLs:** `https://www.helmplanner.com/support.html` and `https://www.helmplanner.com/contact`
5. **10+ Active Workspace Installations:** Anonymous distinct workspace count is tracked in Firestore `slack_workspaces` (SHA-256 hash of `team.id` only) and visible on `/admin` and `/admin/oauth-readiness`.
6. **Least-Privilege User Scopes:** Only `search:read`, `stars:read`, `stars:write`, `reminders:write`, `users.profile:write`.

---

## 4. Verification Commands

```bash
npm run typecheck
npm run build
npm test
npm run audit:oauth -- --local-only   # Offline CSV, scope, asset, & Entra config audit
npm run audit:oauth -- --strict       # Strict production readiness check (requires Firestore + Entra/Slack gates)
```
