# SiteSeeing Security Architecture, Public Launch Hardening & Cloud Runbook

This document records SiteSeeing's complete security inventory, the defense-in-depth protections implemented across **Phase SEC-1 (Groups A–K)** and the **Public LinkedIn Launch Hardening** pass (Application Firewall, Global AI Kill-Switch, Enforced CSP, Authenticated Link Previews, and Anti-Ransomware Integrity Storage), plus copy-paste **Google Cloud Armor**, **Firestore PITR/Backups**, and **Cloud Run** runbooks.

- **Firebase Project ID**: `nice-agility-3bpf3`
- **Firebase Auth Domain**: `nice-agility-3bpf3.firebaseapp.com`
- **Firestore Database ID**: `ai-studio-sightline-420128f9-bb8a-4212-aee5-934b6df35966`
- **Dev Preview Origin**: `https://ais-dev-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app`
- **Shared Preview Origin**: `https://ais-pre-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app`

---

## 1. Security Audit Inventory

### 1.1 Defense-in-Depth Request Layers

1. **Layer 1 — HTTP Server Timeouts (`server.ts`)**: `headersTimeout: 10s`, `requestTimeout: 90s`, `keepAliveTimeout: 65s`, `maxHeadersCount: 64`, `dotfiles: 'deny'` on static assets, and clean `SIGTERM`/`SIGINT` graceful shutdown.
2. **Layer 2 — Application Firewall & Auto-Ban (`server/firewall.ts`)**: Runs before JSON body parsing and rejects active banned IPs (`403 WAF_IP_BANNED`), disallowed HTTP methods (`405`), oversized URLs/headers/query params (`414`/`431`/`400`), non-JSON API write payloads (`415`), and exploit/scanner signatures (`.env`/`.git`/CMS/admin probes, path traversal, null bytes, JNDI headers, query XSS/SQLi/CMDi). Repeat high-severity probes automatically escalate IP bans (`15 min → 1 hour → 24 hours`).
3. **Layer 3 — Enforced Browser Headers & Strict Own-Origin CORS (`server/securityHeaders.ts`)**: Enforced `Content-Security-Policy` by default (`CSP_ENFORCE=true`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `X-Robots-Tag: noindex, nofollow` on public reports, and strict own-origin CORS (`403 CORS_FORBIDDEN` for third-party origins).
4. **Layer 4 — Deny-by-Default Auth, Rate Limits & Global AI Circuit Breaker**: Only `/api/health`, `/api/csp-report`, and `/api/public/reports/:token` are signed-out public routes. Every other `/api/*` route—including `/api/link-preview`—requires a cryptographically verified RS256 Firebase ID token (with a 5-second cert-fetch timeout), `Cache-Control: no-store, private`, per-IP + per-user sliding rate limits, 5-minute repeat-hit cooldowns, and the **Global Daily AI Kill-Switch & Circuit Breaker** (`server/globalCircuitBreaker.ts`).
5. **Layer 5 — Validated Handlers, Socket-Pinned Outbound Fetch & Tamper-Checked Storage**: Strict input validation (including `POST /api/workspace/import`), resolved-IP TCP/TLS socket pinning (`server/safeFetch.ts`), and SHA-256 tamper-checked `0o700`/`0o600` disk persistence with automatic corruption quarantine (`server/integrityStore.ts`).

### 1.2 API Endpoints (`/api/*`)

#### Public (Signed-Out) Allowlist

| Method & Path | Rate-Limit Tier | Purpose & Hardening |
|---|---|---|
| `GET /api/health` | `health` (per-IP) | Minimal liveness probe (`{ ok: true, product: "SiteSeeing" }`, `Cache-Control: no-store`). |
| `POST /api/csp-report` | `health` (per-IP) | Count-only CSP violation collector (`16kb` max, directive names only). |
| `GET /api/public/reports/:token` | `publicReport` (per-IP) | Read-only shared client report by 192-bit CSPRNG token (`X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`, zero PII/notes). |

#### Authenticated Routes (Verified RS256 Firebase ID Token + `Cache-Control: no-store, private`)

| Method & Path | Rate-Limit Tier | Purpose & Authorization |
|---|---|---|
| `GET /api/link-preview` | `standard` + `linkPreview` | Authenticated URL metadata preview routed through `safeFetch` with DNS validation, IP socket pinning, and redirect re-validation. |
| `GET /api/quota` | `standard` | Returns caller's server-authoritative daily live-run quota plus global AI circuit-breaker status. |
| `POST /api/run` | `standard` + `gemini` | Live Gemini Flash batch for an owned project; enforces per-user cap + global daily Gemini cap + `AI_KILL_SWITCH`. |
| `POST /api/ask-live` | `standard` + `gemini` | Ad-hoc live Gemini check; verifies optional `projectId` ownership + per-user cap + global daily Gemini cap + `AI_KILL_SWITCH`. |
| `GET /api/page-check`, `POST /api/page-check` | `standard` (+ `pageCheck` on POST) | Domain-allowlisted `safeFetch` HTML audit + optional PageSpeed Insights; enforces per-user and global daily caps. |
| `GET /api/advisor`, `POST /api/advisor`, `DELETE /api/advisor` | `standard` (+ `gemini` on POST) | Grounded Hybrid Advisor; gracefully falls back to verified rule-based Content Brief cards if per-user cap, global cap, or `AI_KILL_SWITCH` triggers. |
| `GET /api/shares`, `POST /api/shares`, `DELETE /api/shares/:token` | `standard` | Owner-only management and instant revocation of 192-bit share links. |
| `DELETE /api/account/data` | `standard` | Deletes all caller data across Firestore (`answers`, `prompts`, `pageChecks`, `advisorTurns`, `projects`, `users/{uid}`) and server disk stores (workspace, quota, share links). |
| `GET /api/workspace`, `PUT /api/brand`, `PUT /api/prompts`, `POST /api/workspace/import` | `standard` | Per-UID isolated workspace endpoints with strict schema & safe-URL validation on every field (including imported runs & fixes). |
| `POST /api/runs/preflight`, `POST /api/runs`, `POST /api/runs/:runId/paste`, `DELETE /api/runs/:runId` | `standard` (+ `gemini` on `/api/runs`) | Per-UID isolated run management protected by per-user + global Gemini circuit breaker. |
| `POST /api/fixes`, `PATCH /api/fixes/:fixId`, `DELETE /api/fixes/:fixId`, `POST /api/fixes/:fixId/verify`, `GET /api/budget`, `GET /api/reports/*` | `standard` | Per-UID isolated remediation fix tracking, budget status, and report exports. |

---

### 1.3 Secrets & Environment Variables

| Variable / Identifier | Scope | Default / Required | Notes |
|---|---|---|---|
| `GEMINI_API_KEY` | Server-only (`process.env`) | Required for live AI | Never prefixed with `VITE_`; never referenced in `ui/`, `src/`, or `dist/`. |
| `PAGESPEED_API_KEY` | Server-only (`process.env`) | Optional | Used server-side only by Page Check Lighthouse enrichment. |
| `APP_URL` | Server-only (`process.env`) | Auto-injected | Used for strict own-origin CORS allowlisting. |
| `CSP_ENFORCE` | Server-only (`process.env`) | `"true"` (enforced) | Set to `"false"` only for temporary Report-Only debugging. |
| `AI_KILL_SWITCH` | Server-only (`process.env`) | `"false"` | Set to `"true"` to pause all billable Gemini calls instantly while keeping Demo Mode & deterministic tools online. |
| `GLOBAL_DAILY_GEMINI_CAP` | Server-only (`process.env`) | `"250"` | Hard daily UTC ceiling on Gemini calls across all users combined. |
| `GLOBAL_DAILY_PSI_CAP` | Server-only (`process.env`) | `"100"` | Hard daily UTC ceiling on PageSpeed Insights calls across all users. |
| `GLOBAL_DAILY_PAGECHECK_CAP` | Server-only (`process.env`) | `"300"` | Hard daily UTC ceiling on Page Check executions across all users. |
| `APP_CHECK_ENFORCE` | Server-only (`process.env`) | `"false"` | Flip to `"true"` after registering reCAPTCHA in Firebase App Check. |
| `FIREBASE_PROJECT_NUMBER` | Server-only (`process.env`) | Required for App Check | Numeric GCP project number for App Check `aud` claim verification. |
| Firebase Web `apiKey` (`AIzaSy...lIeI`) | Public browser config | Public identifier | Must be restricted by HTTP referrer + API allowlist in Google Cloud Console (Section 3). |

---

### 1.4 Data Stores & Anti-Ransomware Controls

- **Zero Shell / Dynamic Code Execution**: Zero uses of `child_process`, `exec`, `spawn`, `eval`, `new Function`, or arbitrary file uploads anywhere in the codebase.
- **Tamper-Checked Server Disk Stores (`.data/`, ignored by git)**:
  - `.data/quotas/{uid}.json` & `.data/quotas/_global.json` (per-user + global daily caps, 256 KB max)
  - `.data/workspaces/{uid}.json` (per-UID workspaces, 2 MB max)
  - `.data/shares/shares.json` (192-bit share links, 2 MB max)
  - All disk stores use `server/integrityStore.ts`: `0o700` directory mode, `0o600` file mode, atomic temp-file rename, SHA-256 tamper envelopes checked via `crypto.timingSafeEqual`, and automatic `.corrupt.<ts>` quarantine on tampering/corruption.
- **Firestore Rules (`firestore.rules`, deployed & linted)**: Deny-by-default (`match /{document=**} { allow read, write: if false; }`), verified-email owner checks on `/users/{uid}`, `/projects/{projectId}`, `/prompts/{promptId}`, `/answers/{answerId}`, immutable `/pageChecks` and `/advisorTurns`, client writes denied on `/quota` and `/featureQuota`, and deny-all on `/sharedReports` and `/leads`.

---

## 2. Security Risk Register & Final Status

| Area | Severity | Protection Implemented | Status |
|---|---|---|---|
| Unauthenticated APIs & cross-user isolation | Critical | Deny-by-default RS256 Firebase auth on `/api/*` (including `/api/link-preview`), per-UID disk isolation, Firestore ownership checks. | **Fixed** |
| Automated scanners, exploit payloads & bots | High | Layer-7 `ApplicationFirewall` blocking dotfiles, CMS/admin probes, traversal, JNDI, query SQLi/XSS/CMDi, bad HTTP methods (`405`), non-JSON writes (`415`), plus escalating IP bans (`15m → 1h → 24h`). | **Fixed** |
| Viral traffic / runaway Gemini spend | High | Disk-persisted `GlobalCircuitBreaker` across all Gemini/PSI/PageCheck routes + instant `AI_KILL_SWITCH` + per-user caps + 5-minute cooldowns. | **Fixed** |
| Outbound URL fetches (SSRF / DNS rebinding) | High | Central `safeFetch` with private/loopback/link-local/metadata/NAT64 blocking, resolved-IP TCP/TLS socket pinning, max 3 re-validated redirects, byte/time/MIME caps. | **Fixed** |
| Ransomware / disk tampering & unvalidated imports | High | `0o700`/`0o600` SHA-256 tamper-checked storage with auto-quarantine, byte ceilings, strict schema/URL validation on `POST /api/workspace/import`, zero shell/upload sinks. | **Fixed** |
| Browser XSS, clickjacking, MIME sniffing & CSRF | Medium | Enforced `Content-Security-Policy` by default (zero inline scripts), HSTS, `nosniff`, `COOP`, strict own-origin CORS (`403`), `Cache-Control: no-store, private` on authenticated APIs, URL & CSV formula sanitization. | **Fixed** |
| Slowloris / connection exhaustion | Medium | Strict Node HTTP server timeouts (`headersTimeout`, `requestTimeout`, `keepAliveTimeout`, `maxHeadersCount`) + 5s auth cert-fetch timeout + graceful shutdown. | **Fixed** |
| Supply-chain dependencies & secret hygiene | High | `bun audit` verified **0 vulnerabilities** across 461 packages; automated tests confirm zero secrets and zero developer tools in `dist/`. | **Fixed** |
| Privacy logs, self-service deletion & share links | Medium | Count-only hashed-UID logging, `DELETE /api/account/data`, 192-bit revocable share links with `noindex, nofollow` and zero PII. | **Fixed** |
| Edge DDoS/WAF, Cloud Run caps, API key lock & PITR backups | High | Copy-paste Google Cloud Console & `gcloud` runbooks below. | **Needs your action in Cloud Console** |

---

## 3. Pre-LinkedIn Launch Checklist (Google Cloud & Firebase Console)

Complete these actions in Google Cloud Console before posting publicly on LinkedIn:

### 3.1 Cap Cloud Run Scaling & Harden Runtime
Run or apply in **Google Cloud Console → Cloud Run → Edit & Deploy New Revision**:
- **Maximum instances**: `3` (or `5`)
- **Maximum concurrent requests per instance**: `40`
- **Request timeout**: `90s`
- **Dedicated least-privilege service account**: Do NOT use the default Compute Engine Editor service account; create a minimal service account with only the permissions the container needs (none needed for Firestore since calls use caller Firebase ID tokens).
- **Environment variables**: Verify `CSP_ENFORCE=true`, `GLOBAL_DAILY_GEMINI_CAP=250`, `AI_KILL_SWITCH=false` (flip to `true` anytime to pause live AI immediately).

```bash
gcloud run services update <YOUR_CLOUD_RUN_SERVICE> \
  --project=nice-agility-3bpf3 \
  --region=asia-southeast1 \
  --max-instances=3 \
  --concurrency=40 \
  --timeout=90 \
  --update-env-vars="CSP_ENFORCE=true,GLOBAL_DAILY_GEMINI_CAP=250,AI_KILL_SWITCH=false"
```

### 3.2 Configure Cloud Billing Budget Alerts
1. Open **Google Cloud Console → Billing → Budgets & alerts → Create budget**.
2. Scope to project `nice-agility-3bpf3`.
3. Set a monthly cap (for example `$15` or `$25`) with email alerts at **50%**, **80%**, and **100%** of actual and forecasted spend.

### 3.3 Restrict the Firebase Web API Key (`AIzaSy...lIeI`)
1. Open **Google Cloud Console → APIs & Services → Credentials** and select the browser key ending in `lIeI`.
2. **Application restrictions → Websites (HTTP referrers)**: allow ONLY:
   - `https://ais-dev-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app/*`
   - `https://ais-pre-gggwxluhgojrud56evdijz-983517743711.asia-southeast1.run.app/*`
   - `https://<your-custom-domain>/*` (if attached)
   - `http://localhost:3000/*`
3. **API restrictions → Restrict key**: allow ONLY Identity Toolkit API, Token Service API, Cloud Firestore API, Firebase Installations API, and Firebase App Check API (**never** Generative Language / Gemini API).

---

## 4. Edge Firewall (Cloud Armor) & Anti-Ransomware Backup Runbook

### 4.1 Google Cloud Armor Edge WAF & Volumetric DDoS Protection
If you put a custom domain + Google Cloud Global External Application Load Balancer in front of Cloud Run, attach a Cloud Armor security policy with preconfigured OWASP ModSecurity rules and edge rate limiting:

```bash
# 1. Create the Cloud Armor edge WAF policy
gcloud compute security-policies create siteseeing-edge-waf \
  --project=nice-agility-3bpf3 \
  --description="Edge WAF & DDoS protection for SiteSeeing"

# 2. Block SQL injection & XSS at the Google edge (before Cloud Run is even invoked)
gcloud compute security-policies rules create 1000 \
  --project=nice-agility-3bpf3 \
  --security-policy=siteseeing-edge-waf \
  --expression="evaluatePreconfiguredWaf('sqli-v33-stable') || evaluatePreconfiguredWaf('xss-v33-stable')" \
  --action=deny-403 \
  --description="Block OWASP SQLi and XSS signatures at edge"

# 3. Block Local File Inclusion (LFI), Remote Code Execution (RCE), and Scanner Probes
gcloud compute security-policies rules create 1100 \
  --project=nice-agility-3bpf3 \
  --security-policy=siteseeing-edge-waf \
  --expression="evaluatePreconfiguredWaf('lfi-v33-stable') || evaluatePreconfiguredWaf('rce-v33-stable') || evaluatePreconfiguredWaf('scannerdetection-v33-stable')" \
  --action=deny-403 \
  --description="Block LFI, RCE, and vulnerability scanners at edge"

# 4. Edge per-IP rate limiting (auto-ban 10 minutes on flood > 120 req/min)
gcloud compute security-policies rules create 2000 \
  --project=nice-agility-3bpf3 \
  --security-policy=siteseeing-edge-waf \
  --src-ip-ranges="*" \
  --action=rate-based-ban \
  --rate-limit-threshold-count=120 \
  --rate-limit-threshold-interval-sec=60 \
  --conform-action=allow \
  --exceed-action=deny-429 \
  --enforce-on-key=IP \
  --ban-duration-sec=600 \
  --description="Edge DDoS rate-based IP ban"

# 5. Attach policy to your Cloud Run serverless NEG backend service
gcloud compute backend-services update <YOUR_BACKEND_SERVICE> \
  --project=nice-agility-3bpf3 \
  --global \
  --security-policy=siteseeing-edge-waf
```

### 4.2 Anti-Ransomware Firestore Recovery (PITR + Daily Immutable Backups)
Enable Point-in-Time Recovery (PITR) and automated daily backups so even a worst-case account compromise or destructive bug can be rolled back cleanly:

```bash
# 1. Enable Firestore Point-in-Time Recovery (PITR — 7-day minute-level rollback)
gcloud firestore databases update \
  --project=nice-agility-3bpf3 \
  --database=ai-studio-sightline-420128f9-bb8a-4212-aee5-934b6df35966 \
  --enable-pitr

# 2. Create a daily managed Firestore backup schedule (retained for 14 days)
gcloud firestore backups schedules create \
  --project=nice-agility-3bpf3 \
  --database=ai-studio-sightline-420128f9-bb8a-4212-aee5-934b6df35966 \
  --recurrence=daily \
  --retention=14d

# 3. Enable Firebase App Check (optional extra bot barrier)
# Register your web app with reCAPTCHA Enterprise in Firebase Console -> App Check,
# then flip APP_CHECK_ENFORCE=true and set FIREBASE_PROJECT_NUMBER in Cloud Run.
```

---

## 5. Verification Commands

```bash
npm run lint         # TypeScript static typecheck
npm test             # Full security, WAF, circuit-breaker, and analysis test suite
npm run build        # Production client bundle build (verified clean of secrets & dev tools)
npm run lint:rules   # Firestore security rules linter
bun audit            # Dependency vulnerability audit
```
