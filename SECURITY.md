# SiteSeeing Security Architecture, Audit Inventory & Operations Runbook

This document records SiteSeeing's complete security inventory, the hardening work completed across **Phase SEC-1 (Groups A–K)**, and the remaining operational controls that must be configured in Google Cloud Console and Firebase Console before production launch.

- **Firebase Project ID**: `nice-agility-3bpf3`
- **Firebase Auth Domain**: `nice-agility-3bpf3.firebaseapp.com`
- **Firestore Database ID**: `ai-studio-sightline-420128f9-bb8a-4212-aee5-934b6df35966`
- **Dev Preview Origin**: `https://ais-dev-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app`
- **Shared Preview Origin**: `https://ais-pre-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app`

---

## 1. Security Audit Inventory

### 1.1 API Endpoints (`/api/*`)

All `/api/*` routes are wrapped in strict own-origin CORS (`server/securityHeaders.ts`), a `100kb` JSON body cap (`16kb` on `/api/csp-report`), prototype-pollution key rejection (`server/validation.ts`), and an Express deny-by-default Firebase ID token authentication barrier (`server/app.ts`) for every route outside the explicit public allowlist.

#### Public (Signed-Out) Allowlist

| Method & Path | Rate-Limit Tier | App Check Hook | Purpose & Hardening |
|---|---|---|---|
| `GET /api/health` | `health` (per-IP) | Off | Minimal liveness probe (`{ ok: true, product: "SiteSeeing" }`). |
| `POST /api/csp-report` | `health` (per-IP) | Off | Count-only Content-Security-Policy report collector (`16kb` max, strips query strings and bodies). |
| `GET /api/link-preview` | `linkPreview` (per-IP) | When `APP_CHECK_ENFORCE=true` | Public URL metadata preview routed through central `safeFetch` with DNS validation, resolved-IP socket pinning, redirect re-validation, and byte/time caps. |
| `GET /api/public/reports/:token` | `publicReport` (per-IP) | Off | Read-only shared client report by 192-bit CSPRNG token. Returns `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store`. Strips owner email, UID, and private notes. |

#### Authenticated Routes (Verified RS256 Firebase ID Token Required)

| Method & Path | Rate-Limit Tier | Purpose & Authorization |
|---|---|---|
| `GET /api/quota` | `standard` | Returns the caller's server-authoritative daily live-run quota. |
| `POST /api/run` | `standard` + `gemini` | Runs live Gemini Flash prompt batch for an owned project; enforces server-side monotonic quota and cooldowns. |
| `POST /api/ask-live` | `standard` + `gemini` | Runs a single live Gemini check; verifies caller owns `projectId` in Firestore before calling Gemini. |
| `GET /api/page-check` | `standard` | Lists Page Check history and daily Page Check / PSI quota for an owned project. |
| `POST /api/page-check` | `standard` + `pageCheck` | Fetches target HTML via `safeFetch`, runs deterministic checks + optional PageSpeed Insights, persists snapshot under caller's project. |
| `GET /api/advisor` | `standard` | Reads Hybrid Advisor history and remaining daily turn quota for an owned project. |
| `POST /api/advisor` | `standard` + `gemini` | Answers project questions via Gemini (or deterministic fallback) grounded in owned project evidence. |
| `DELETE /api/advisor` | `standard` | Clears Advisor chat history for an owned project. |
| `GET /api/shares` | `standard` | Lists active share links created by the authenticated caller. |
| `POST /api/shares` | `standard` | Generates a 192-bit unguessable share link from a strictly sanitized client report snapshot. |
| `DELETE /api/shares/:token` | `standard` | Immediately revokes a share link (verified owner-only). |
| `DELETE /api/account/data` | `standard` | Permanently deletes all caller data across Firestore (`answers`, `prompts`, `pageChecks`, `advisorTurns`, `projects`, `users/{uid}`) and server disk stores (workspace, quota, share links). |
| `GET /api/workspace`, `PUT /api/brand`, `PUT /api/prompts`, `POST /api/workspace/import` | `standard` | Per-UID isolated legacy workspace endpoints (`server/store.ts`). |
| `POST /api/runs/preflight`, `POST /api/runs`, `POST /api/runs/:runId/paste`, `DELETE /api/runs/:runId` | `standard` (+ `gemini` on `/api/runs`) | Per-UID isolated run management and manual paste endpoints. |
| `POST /api/fixes`, `PATCH /api/fixes/:fixId`, `DELETE /api/fixes/:fixId`, `POST /api/fixes/:fixId/verify` | `standard` | Per-UID isolated remediation fix tracking endpoints. |
| `GET /api/budget` | `standard` | Per-UID isolated budget status endpoint. |
| `GET /api/reports/workspace/json`, `GET /api/reports/:runId/markdown`, `GET /api/reports/:runId/json` | `standard` | Per-UID isolated report export endpoints. |

---

### 1.2 Secrets & Environment Variables

| Variable / Identifier | Scope | Required | Notes |
|---|---|---|---|
| `GEMINI_API_KEY` | Server-only (`process.env`) | Yes (for live runs / AI Advisor) | Never prefixed with `VITE_`; never referenced in `ui/`, `src/`, or `dist/`. |
| `PAGESPEED_API_KEY` | Server-only (`process.env`) | Optional | Used server-side only by Page Check Lighthouse enrichment. |
| `APP_URL` | Server-only (`process.env`) | Auto-injected | Used for strict own-origin CORS allowlisting. |
| `CSP_ENFORCE` | Server-only (`process.env`) | Optional (default `"false"`) | `"false"` sends `Content-Security-Policy-Report-Only`; `"true"` enforces `Content-Security-Policy`. |
| `APP_CHECK_ENFORCE` | Server-only (`process.env`) | Optional (default `"false"`) | `"true"` requires verified `X-Firebase-AppCheck` JWTs on protected API routes. |
| `FIREBASE_PROJECT_NUMBER` | Server-only (`process.env`) | Required when `APP_CHECK_ENFORCE="true"` | Numeric GCP project number used to verify App Check `aud` claims. |
| `VITE_ENABLE_DEV_TOOLS` | Build-time optional flag | Optional (default unset) | Never set in production. When unset, Vite removes `AnalysisDebugPanel` and the `Developer tools` button from `dist/`. |
| Firebase Web `apiKey` (`AIzaSy...lIeI`) | Public client config (`firebase-applet-config.json`) | Public identifier | Safe to ship in browser config **only when restricted by HTTP referrer and API allowlist** in Google Cloud Console (see Section 3). |

---

### 1.3 Data Stores (Firestore Collections & Server Disk Stores)

#### Firestore (`firestore.rules` — Deny-by-Default)

| Collection Path | Read Access | Write Access | Key Constraints |
|---|---|---|---|
| `/users/{userId}` | Owner `get` only (`list` denied) | Verified owner only | Strict schema, immutable `ownerUid`/`createdAt`, server timestamp check. |
| `/users/{userId}/quota/{dateUtc}` | Owner `get` only (`list` denied) | **Denied for clients** | Server-authoritative quota enforcement in `server/quotaStore.ts`. |
| `/users/{userId}/featureQuota/{dateKey}` | Owner `get` only (`list` denied) | **Denied for clients** | Server-authoritative Page Check / PSI / Advisor caps. |
| `/projects/{projectId}` | Owner `get`/`list` only | Verified owner only | Bounded arrays (`aliases <= 20`, `keyFacts <= 6`, `competitors <= 5`), strict allowed-field diffs. |
| `/projects/{projectId}/pageChecks/{checkId}` | Owner `get`/`list` only | Verified owner `create`/`delete` (`update` denied) | Verified via `ownsProject(projectId)`, validated `http(s)` URL and bounded findings. |
| `/projects/{projectId}/advisorTurns/{turnId}` | Owner `get`/`list` only | Verified owner `create`/`delete` (`update` denied) | Verified via `ownsProject(projectId)`, bounded prompt/reply lengths. |
| `/prompts/{promptId}` | Owner `get`/`list` only | Verified owner only | Parent project ownership verified on `create`; `projectId` immutable on `update`. |
| `/answers/{answerId}` | Owner `get`/`list` only | Verified owner only | Parent project ownership verified on `create`; `text` capped at 20,000 chars; `http(s)` URL validation. |
| `/sharedReports/{token}` | **Denied for clients** | **Denied for clients** | Reserved server-only path. |
| `/leads/{leadId}` | **Denied for clients** | **Denied for clients** | Reserved server-only path. |

#### Server Disk Stores (`.data/`, excluded via `.gitignore`)

| Store Path | Module | Purpose & Isolation |
|---|---|---|
| `.data/quotas/{uid}.json` | `server/quotaStore.ts` | Atomic, monotonic per-user daily counters (live runs, Page Checks, PSI calls, Advisor turns). |
| `.data/workspaces/{uid}.json` | `server/store.ts` | Per-UID isolated legacy workspace files with strict UID path sanitization. |
| `.data/shares/shares.json` | `server/shareStore.ts` | Atomic store for 192-bit token share snapshots with expiry and owner-only revoke. |

---

### 1.4 Outbound Network Calls

| Destination | Caller | Protection |
|---|---|---|
| Gemini API (`@google/genai`) | `engines/gemini.ts`, `server/routes/advisor.ts` | Server-only `GEMINI_API_KEY`, per-user + per-IP rate limits, daily quota caps, temporary cooldowns. |
| Google PageSpeed Insights API | `server/pageSpeed.ts` | Server-only `PAGESPEED_API_KEY`, URL pre-validated by `safeFetch` rules, daily PSI cap. |
| Google JWKS / Secure Token Certs | `server/firebaseAuth.ts`, `server/appCheck.ts` | Fixed official Google HTTPS endpoints for RS256 signature verification. |
| Cloud Firestore REST API | `server/firestoreRest.ts` | Called using the verified caller's own Firebase ID token (never elevated admin privileges). |
| User-supplied URLs (Link Preview & Page Check) | `server/safeFetch.ts` | `http:`/`https:` only, credentialed URLs blocked, DNS resolution validated against private/loopback/link-local/metadata/NAT64 ranges, real TCP/TLS socket pinned to validated IP (preserving `Host` + TLS SNI), per-hop redirect re-validation (max 3 hops), 5s timeout, strict byte and MIME-type caps. |

---

### 1.5 User Input & Output Safety Boundaries

- **HTML/XSS**: Zero uses of `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, or `eval` across the entire UI.
- **URL Safety**: All user-supplied and AI-returned URLs pass through `analysis/urlSafety.ts` (`toSafeHttpUrl` / `sanitizeHttpUrlList`), blocking `javascript:`, `data:`, `vbscript:`, and `file:` schemes before rendering or storage.
- **CSV Export Safety**: `analysis/csvSafety.ts` neutralizes spreadsheet formula-injection prefixes (`=`, `+`, `-`, `@`, tab, CR) on every exported CSV cell.
- **JSON Validation**: `server/validation.ts` rejects non-object write payloads and strips/blocks `__proto__`, `constructor`, and `prototype` keys recursively.
- **Pasted Answer Limit**: Capped at `20,000` characters both in client validation (`MAX_PASTED_ANSWER_CHARS`) and in `firestore.rules`.

---

## 2. Security Risk Register & Final Status (Phase SEC-1)

| Group | Risk / Issue | Severity | Location | Abuse Scenario | Remediation Implemented | Final Status |
|---|---|---|---|---|---|---|
| A | Unauthenticated legacy `/api/*` routes & shared workspace | Critical | `server/app.ts`, `server/store.ts` | Anonymous users could read/overwrite workspace data or trigger server-side Gemini runs. | Added deny-by-default RS256 Firebase ID token barrier on `/api/*`, explicit public allowlist, per-UID isolated workspace storage, and Firestore project ownership check on `/api/ask-live`. | **Fixed** |
| B | Client-writable Firestore quota counters & oversized answer writes | High | `firestore.rules`, `server/quotaStore.ts` | Signed-in user could reset their own daily Gemini/Page Check quota in Firestore or write unbounded documents. | Denied all client writes to `/quota` and `/featureQuota`, moved monotonic quota tracking to server disk store, added 20 KB answer text limit, and deployed updated `firestore.rules`. | **Fixed** |
| C | Missing rate limits, body size caps & prototype pollution checks | High | `server/rateLimiter.ts`, `server/app.ts`, `server/validation.ts` | Automated scripts could exhaust Gemini budget, send multi-MB payloads, or inject `__proto__` keys. | Added tiered per-IP + per-user rate limiter (`AbuseGuard`) with 5-minute cooldown after 3 cap/rate strikes, `100kb` JSON cap, prototype-pollution guard, and App Check verifier hook. | **Fixed** |
| D | Unsafe URL schemes & CSV formula injection | Medium | `analysis/urlSafety.ts`, `analysis/csvSafety.ts`, UI views | Untrusted links could inject `javascript:` URLs; exported CSVs opened in Excel could execute formulas. | Enforced `http:`/`https:`-only URL sanitization across UI & server and neutralized spreadsheet formula characters in CSV exports. | **Fixed** |
| E | Outbound URL fetch bypasses (DNS rebinding, redirect hops, private IPs) | High | `server/safeFetch.ts`, `server/urlGuard.ts`, `server/pageCheckFetch.ts` | Attacker could point Link Preview or Page Check at Cloud Run metadata (`169.254.169.254`) or internal services via redirects or DNS rebinding. | Built central `safeFetch` pinning TCP/TLS sockets to validated public IPs with preserved SNI/`Host`, re-validating every redirect hop (max 3), blocking all private/link-local/NAT64 ranges, and capping bytes/time/MIME types. | **Fixed** |
| F | Secret leakage into repo or client `dist/` bundle | High | `.env.example`, `.gitignore`, `server/__tests__/secretsHygiene.test.ts` | Accidental inclusion of `GEMINI_API_KEY` or `.data/` files in git or built JS bundles. | Verified 0 private keys in repo and `dist/`, ignored `.data/` and `.env*`, and added automated secret-scanning tests. | **Fixed** |
| G | Missing browser security headers, inline boot script & permissive CORS | Medium | `index.html`, `public/theme-init.js`, `server/securityHeaders.ts` | Cross-origin sites could call API endpoints; inline scripts prevented strict CSP; missing clickjacking/MIME/referrer headers. | Externalized theme bootstrap script, added HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, `X-Robots-Tag` on public reports, strict own-origin CORS, and Report-Only CSP. | **Fixed** (Enforcement: **Needs my action in the Cloud console**) |
| H | Vulnerable transitive npm packages & unused dev tooling | High | `package.json`, `bun.lock` | Known flaws in transitive `cross-spawn`, `websocket-driver`, and `@grpc/grpc-js`. | Removed unused `autoprefixer`/`esbuild`, added `@grpc/grpc-js` override (`^1.13.6`), refreshed lockfile; `bun audit` reports **0 vulnerabilities** across 461 packages. | **Fixed** |
| I | PII in client/server error logs & missing self-service data deletion | Medium | `server/securityLog.ts`, `ui/firebase/client.ts`, `server/routes/account.ts`, `ui/components/PrivacyAccountModal.tsx` | Emails, UIDs, or raw upstream URLs could leak into logs; users had no in-app way to delete all stored account data. | Added count-only hashed-UID security logger, scrubbed PII from client error logs, removed prod stack logs, and shipped `DELETE /api/account/data` + Privacy & Account modal. | **Fixed** |
| J | Insecure or indexable public client report sharing | Medium | `server/shareStore.ts`, `server/routes/shares.ts`, `ui/views/SharedReportView.tsx` | Predictable share IDs, search-engine indexing, or leakage of owner email/notes in shared views. | Implemented 192-bit CSPRNG share tokens, optional expiry, instant owner-only revocation, strict allowlist snapshot sanitization, per-IP rate limiting, and `noindex, nofollow` headers/meta. | **Fixed** |
| K | Developer debug panel shipping in production bundle | Low | `ui/views/DashboardView.tsx`, `ui/views/DashboardPlaceholderView.tsx` | Internal `AnalysisDebugPanel` and `Developer tools` toggle exposed in production builds. | Gated behind `import.meta.env.DEV \|\| import.meta.env.VITE_ENABLE_DEV_TOOLS === 'true'` with lazy loading so Vite tree-shakes both out of `dist/`; verified by automated `dist/` test. | **Fixed** |
| Ops | Uncapped Cloud Run scaling & billing runaway protection | High | Google Cloud Console | Traffic spike or sustained abuse could scale Cloud Run instances beyond budget. | Documented Cloud Run `--max-instances` and Cloud Billing budget alert setup below. | **Needs my action in the Cloud console** |
| Ops | Unrestricted Firebase Web API key (`AIzaSy...lIeI`) | Medium | Google Cloud Console (Credentials) | Key copied from browser bundle could be reused from unauthorized websites or against unintended Google APIs. | Documented exact HTTP referrer & API restriction steps below. | **Needs my action in the Cloud console** |
| Ops | App Check enforcement currently off (`APP_CHECK_ENFORCE=false`) | Medium | Firebase Console + Cloud Run env | Automated non-browser clients with a valid Firebase account could still hit protected routes without browser attestation. | Server verifier (`server/appCheck.ts`) is implemented and tested; flip `APP_CHECK_ENFORCE=true` after registering reCAPTCHA in Firebase Console. | **Needs my action in the Cloud console** |

---

## 3. Required Actions in Google Cloud & Firebase Console

Complete these five console actions before opening SiteSeeing to external users:

### 3.1 Cap Cloud Run Scaling (`max-instances`)
1. Open **Google Cloud Console → Cloud Run → select the SiteSeeing service → Edit & Deploy New Revision**.
2. Under **Capacity / Autoscaling**:
   - Set **Maximum number of instances** to `3` (or `5` for higher traffic).
   - Set **Maximum concurrent requests per instance** to `40`.
   - Set **Request timeout** to `60s`.
3. Deploy the revision. This guarantees a hard ceiling on compute spend even under sustained automated traffic.

### 3.2 Configure Cloud Billing Budget Alerts
1. Open **Google Cloud Console → Billing → Budgets & alerts → Create budget**.
2. Scope to project `nice-agility-3bpf3` (and Gemini API / Cloud Run services).
3. Set a comfortable monthly target amount (for example `$10`, `$25`, or `$50`).
4. Add email notification thresholds at **50%**, **80%**, and **100%** of actual and forecasted spend.

### 3.3 Restrict the Firebase Web API Key (`AIzaSy...lIeI`)
The Firebase Web `apiKey` in `firebase-applet-config.json` is a public client identifier, not a private secret, but it **must** be locked down in Google Cloud Console:
1. Open **Google Cloud Console → APIs & Services → Credentials**.
2. Select the browser API key ending in `lIeI`.
3. Under **Application restrictions → Websites (HTTP referrers)**, add ONLY:
   - `https://ais-dev-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app/*`
   - `https://ais-pre-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app/*`
   - `https://<your-custom-production-domain>/*` (if using a custom domain)
   - `http://localhost:3000/*` (for local development)
4. Under **API restrictions → Restrict key**, allow **ONLY** these APIs:
   - Identity Toolkit API (Firebase Auth)
   - Token Service API
   - Cloud Firestore API
   - Firebase Installations API
   - Firebase App Check API
   - **Do NOT allow** the Generative Language API (Gemini) or PageSpeed Insights API on this key.
5. Click **Save**.

### 3.4 Switch Content-Security-Policy from Report-Only to Enforced
CSP is intentionally running in Report-Only mode (`CSP_ENFORCE=false`) so you can verify normal flows first:
1. Click through every normal flow in the deployed app (Google Sign-In popup/redirect, Dashboard, Live Run, Answers, Page Check, Advisor, Client Reports, Shared Report link, Link Previews) while checking browser DevTools Console for any `Content-Security-Policy-Report-Only` warnings.
2. Once zero unexpected violations appear, set `CSP_ENFORCE=true` in your Cloud Run service environment variables and redeploy.
3. The server will automatically switch from `Content-Security-Policy-Report-Only` to enforced `Content-Security-Policy` with zero code changes required.

### 3.5 Enable Firebase App Check (`APP_CHECK_ENFORCE=true`)
1. Open **Firebase Console → App Check** for project `nice-agility-3bpf3`.
2. Register the SiteSeeing web app with **reCAPTCHA Enterprise** (or reCAPTCHA v3) and configure your allowed domains.
3. Initialize `initializeAppCheck` in `ui/firebase/client.ts` and send the App Check token in the `X-Firebase-AppCheck` header on `/api/*` requests.
4. Set `FIREBASE_PROJECT_NUMBER=<your-numeric-project-number>` and `APP_CHECK_ENFORCE=true` in Cloud Run environment variables.
5. Verify sign-in, live runs, page checks, and link previews work normally, then optionally enable App Check enforcement for Cloud Firestore in the Firebase Console.

---

## 4. Verification Commands

Run these commands locally or in CI after any security-relevant change:

```bash
# TypeScript static typecheck
npm run lint

# Full automated security, analysis, and server test suite
npm test

# Production client bundle build (also verifies dev tools & secrets stay out of dist/)
npm run build

# Firestore security rules static linter
npm run lint:rules

# Dependency vulnerability audit
bun audit
```
