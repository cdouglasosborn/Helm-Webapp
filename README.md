# Helm Website & OAuth 2.0 Broker

Production-ready Node.js + TypeScript web application for **Google Cloud Run** hosted at **`https://www.helmplanner.com`** and **`https://auth.helmplanner.com`** that serves:

1. **Marketing Landing Page & Web APIs** (`public/`, `/api/*`, `/releases/*`) on `https://www.helmplanner.com` (and `helmplanner.com`), including Privacy Policy & Terms of Service pages required for Google/Notion OAuth app review, account sign-in (`/login`), pricing & Stripe checkout (`/pricing`), encrypted cloud backup, and desktop app auto-update feeds.
2. **Firestore-Backed OAuth 2.0 Broker & Admin UI** on `https://auth.helmplanner.com` (and on `localhost` under `/oauth/*` and `/admin/*`).

---

## Production Domains

| Domain | Role |
| --- | --- |
| `https://www.helmplanner.com` | Marketing website, `/login`, `/pricing`, `/integrations`, `/releases/*` auto-update feed, and `/api/*` endpoints |
| `https://auth.helmplanner.com` | OAuth 2.0 broker (`/oauth/*`) and Admin UI (`/admin/*`) |

---

## Architecture

- **Host-Based Routing (`src/app.ts`)**:
  - `auth.helmplanner.com` (`auth.*`) routes exclusively to `/oauth/*` and `/admin/*`.
  - `www.helmplanner.com` and `helmplanner.com` serve static assets from `public/`, integration pages, `/login`, and `/billing/success`.
  - `/api/*` and `/releases/*` are mounted ahead of host-based routing.
  - `localhost` / `127.0.0.1` and default Cloud Run `*.run.app` URLs serve `/oauth/*` and `/admin/*` on the broker router and everything else from `public/`.
  - `app.set('trust proxy', true)` with automatic HTTP → HTTPS `301` redirects when `x-forwarded-proto === 'http'` in production.
- **Firestore Native Mode (`src/db/firestore.ts`)**:
  - Uses Application Default Credentials (ADC) on Cloud Run with zero API keys.
  - `oauth_providers` collection: stores per-provider OAuth 2.0 configuration (`authMethod`, `contentType`, `scopes`, `scopeSeparator`, `extraAuthParams`, `tokenPath`, `enabled`).
  - `claim_codes` collection: stores normalized tokens for 60 seconds and consumes them atomically (read + delete) inside a Firestore transaction.
- **Stateless OAuth State (`src/services/stateJwt.ts`)**:
  - Signs `{ providerId, port, clientState, exp }` as an HMAC-SHA256 JWT (`STATE_SIGNING_SECRET`) — no cookies or server sessions required.

---

## OAuth 2.0 Broker Endpoints

| Method & Path | Description |
| --- | --- |
| `GET /oauth/start?provider=<id>[&port=<port>][&state=<clientState>]` | Loads enabled provider from Firestore, signs state JWT (defaulting `port` to `DEFAULT_CALLBACK_PORT`, `13791`), and `302` redirects to `authorizeUrl`. |
| `GET /oauth/callback?provider=<id>&code=<code>&state=<jwt>` | Verifies JWT, exchanges `code` at `tokenUrl`, saves normalized tokens into `claim_codes` (60s TTL), and `302` redirects to `http://127.0.0.1:<port>/callback?claim_id=<uuid>[&state=<clientState>]`. |
| `POST /oauth/claim` | Body: `{ "claim_id": "..." }`. Atomically reads & deletes the claim code in a Firestore transaction; returns `404` if missing or expired. |
| `POST /oauth/refresh` | Body: `{ "provider": "<id>", "refresh_token": "..." }`. Exchanges the refresh token using the provider config in Firestore and returns normalized JSON. |
| `GET /admin` | HTTP Basic Auth protected (`ADMIN_USER` / `ADMIN_PASSWORD`) UI to list, add, edit, toggle, and delete providers. |
| `GET /healthz` | Health check endpoint for Cloud Run (`200 { "status": "ok" }`). |

---

## Local Development

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
   Fill in `STATE_SIGNING_SECRET`, `ADMIN_USER`, and `ADMIN_PASSWORD`.

3. **Connect Firestore (either real GCP ADC or local emulator):**
   ```bash
   # Option A: Authenticate locally with Google Cloud ADC
   gcloud auth application-default login

   # Option B: Use the Firestore emulator
   gcloud emulators firestore start --host-port=127.0.0.1:8085
   # Then set FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 and GOOGLE_CLOUD_PROJECT=demo-helm in .env
   ```

4. **Seed Todoist and Notion provider templates:**
   ```bash
   npm run seed
   ```

5. **Run in development mode:**
   ```bash
   npm run dev
   ```
   - Landing page: `http://localhost:8080/`
   - Admin UI: `http://localhost:8080/admin`
   - OAuth start test: `http://localhost:8080/oauth/start?provider=todoist&port=43210&state=test123`

---

## Scripts

- `npm run dev` — Start hot-reloading TypeScript dev server (`tsx watch`).
- `npm run typecheck` — Run strict TypeScript typechecking (`tsc --noEmit`).
- `npm run build` — Compile TypeScript to `dist/`.
- `npm start` — Run compiled production server (`node dist/index.js`).
- `npm run seed` — Populate `todoist` and `notion` templates in Firestore `oauth_providers`.
- `npm run deploy` — Deploy to Google Cloud Run (`focus-web` in `europe-west1`) using `ADMIN_USER` and `ADMIN_PASSWORD` from `.env` (auto-generates `STATE_SIGNING_SECRET` if not set in `.env`; supports `npm run deploy -- --dry-run`).

---

## Deploying to Google Cloud Run

1. **Enable Firestore in Native Mode** in your GCP project and ensure the Cloud Run service account has the **Cloud Datastore User** (`roles/datastore.user`) IAM role.
2. **Build and deploy:**
   ```bash
   gcloud run deploy helm-web \
     --source . \
     --region us-central1 \
     --allow-unauthenticated \
     --set-env-vars NODE_ENV=production \
     --set-secrets STATE_SIGNING_SECRET=helm-state-secret:latest,ADMIN_USER=helm-admin-user:latest,ADMIN_PASSWORD=helm-admin-password:latest
   ```
3. **Map custom domains** (`helmplanner.com`, `www.helmplanner.com`, and `auth.helmplanner.com`) to your Cloud Run service or HTTPS Load Balancer.
4. **Register OAuth Redirect URIs** with each provider as:
   ```text
   https://auth.helmplanner.com/oauth/callback?provider=<providerId>
   ```
5. **(Recommended) Enable Firestore TTL** on the `claim_codes` collection using the `expiresAt` field so any unclaimed expired documents are automatically purged by Firestore.
