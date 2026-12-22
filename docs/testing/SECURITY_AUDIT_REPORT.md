# FRAMORA — Security Audit Report (OWASP ASVS L2 + PG16 RLS)

**Audit Date:** 2026-12-19  
**Methodology:** Static security inspection + live Express/HTTP attack probes + real Embedded PostgreSQL 16.16 role-privilege verification + subprocess/upload/zip containment tests.

---

## 1. Security Control Verification Matrix

| Domain | Probe / Test | Result Observed | Status |
|---|---|---|---|
| **Anonymous Route Auth** | 11 protected endpoints (`/api/projects`, `/api/dashboard`, `/api/conversations/recent`, `/api/search`, `/api/dna/collections`, `/api/credits/balance`, `/api/admin/styles`, `/api/admin/skills`, `/api/create/campaigns`, `/api/edit/projects`, `/api/reverse-engineering/styles`) | All `11 / 11` returned HTTP **`401`** | **PASS** |
| **RBAC Privilege Separation** | Non-admin Tenant A querying `/api/admin/styles` & `/api/admin/skills` | HTTP **`403`** on both | **PASS** |
| **Admin MFA Gate** | Admin account (`email_verified = true`, no enrolled MFA) at `/api/auth/signin` | HTTP **`403`** fail-closed | **PASS** |
| **Mass Assignment** | `POST /api/auth/signup` with `{ role: 'admin', plan: 'enterprise', credits: 99999 }` | Signed up with `role: 'user'`, `plan: 'beta'` (`admin` & `enterprise` ignored) | **PASS** |
| **Cross-Tenant IDOR / BOLA** | Tenant B accessing Tenant A across 6 endpoints (`GET/PATCH/DELETE /api/projects/:id`, `GET /api/dna/collections/:id`, `GET/POST /api/conversations/:id/messages`) | All `6 / 6` returned HTTP **`404`** (non-enumerable) | **PASS** |
| **SQL Injection** | `GET /api/search?q=%27%20OR%20%271%27=%271` as Tenant B | HTTP **`200`**, `projects` returned = **`0`** | **PASS** |
| **Upload Validation (Mime/Spoof)** | `fake.mp4` containing `<script>alert(1)</script>` via upload-intent -> PUT -> confirm | Confirm rejected with HTTP **`400`** | **PASS** |
| **Path Traversal (Upload & ZIP)** | `filename: ../../evil.mp4` in upload-intent; ZIP containing `../../outside.js` tested with `inspectZip()` | Basename sanitization on upload intent (`201`); `inspectZip()` rejected ZIP (`1 entry failed path/symlink/type validation.`) | **PASS** |
| **Security Slice (`npm run test:security`)** | `node --import tsx tests/security-slice.mjs` (post-fix) | Origin guard, ownership, cloud-render/package fail-closed, bounded skill inspect, media/style/ZIP validation, subprocess secret scrubbing -> **`PASS` (`EXIT=0`)** | **PASS** |
| **Python Containment Guard** | `python tests/contain_admin_test.py` (post-fix) | Isolated containment, rollback/confirmation, session revocation -> **`PASS` (`EXIT=0`)** | **PASS** |
| **HTTP Security Headers** | `GET /api/health` response headers | `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Request-Id` present; **`Content-Security-Policy` is `null`** | **PARTIAL** |
| **CSRF Guard (`origin-guard.ts`)** | Cross-site `POST /api/projects` with `Origin: https://evil.attacker.test`; Cross-site `DELETE` with `Referer: https://evil.attacker.test/attack.html` (no `Origin` / `Sec-Fetch-Site`) | Forged `Origin` -> **`403`** (Blocked). Forged `Referer` only -> **`404`** (Guard bypassed!) | **GAP** |
| **Email Verification Gating** | Unverified signed-in user calling `POST /api/projects` | Returned HTTP **`201`** (mode generation/workers gate with `requireVerifiedEmail`, project creation does not) | **GAP** |
| **Error Handling** | Malformed `{bad-json` `POST /api/projects` | HTTP **`400`** JSON syntax message + `requestId`, no internal stack frames or disk paths exposed | **PASS** |

---

## 2. Deep Finding: PostgreSQL 16 Least-Privilege RLS Split-Brain (`SEC-PG-01`)

### Static Route Query Audit (`db.prepare` vs `withTransaction`)
Inspecting all `22` files under `server/routes/*.ts` found **`370` direct `db.prepare()` call sites** across `13` route modules (plus `server/lib/auth.ts` session checks) versus `206` `withTransaction()` calls across `10` modules:

- High `db.prepare()` counts: `auth.ts` (`93`), `styles.ts` (`51`), `projects.ts` (`43`), `dna.ts` (`32`), `messages.ts` (`27`), `admin-styles.ts` (`27`), `references.ts` (`22`), `admin-skills.ts` (`21`), `conversations.ts` (`21`), `chat.ts` (`19`), `plans.ts` (`7`), `public-styles.ts` (`4`), `search.ts` (`3`).

### Empirical PG16 Proof (`EmbeddedPostgres 16.16` + Migrations `001–029`)
Executed live against PostgreSQL 16.16 with seeded tenants `u_a` (`p_a`) and `u_b` (`p_b`):
1. Superuser/owner connection running `SELECT id FROM projects`: sees **`2`** rows (`u_a` + `u_b`).
2. Least-privilege role `framora_api` WITHOUT `set_config('app.tenant_id', ..., true)`: `SELECT id FROM projects` returns **`0`** rows.
3. `framora_api` executing un-pinned `INSERT INTO projects (...)`: fails immediately with PG16 error **`new row violates row-level security policy for table "projects"`**.
4. `framora_api` WITH transaction-pinned `set_config('app.tenant_id', 'u_a', true)`: returns strictly **`["p_a"]`**.
5. **Unrestricted `users` Read under `framora_api`:** `SELECT id FROM users` executed by `framora_api` WITHOUT tenant context returned all **`2`** user rows.

**Production Consequence:** Running the HTTP server with owner credentials neutralizes database-level RLS (`db.prepare()` reads across tenants rely solely on `WHERE user_id = ?` SQL filters); switching `DATABASE_URL` to least-privilege `framora_api` without migrating those `370` `db.prepare()` call sites will break authentication, projects, styles, DNA, and admin routes with `0` rows or RLS write failures.

---

## 3. Fixed & Open Security Items

- **Fixed (`DEF-04`):** `server/lib/edit-mode/intelligence-engine.ts` previously invoked bare `'ffmpeg'` inheriting full `process.env` secrets. Now resolves binary `FFMPEG` via `media.ts`, guards `storage_key`, passes scrubbed `buildChildProcessEnv(process.env)` (`shell: false`, `windowsHide: true`), and verifies cleanly in `test:security` and `edit-mode-e3`.
- **Fixed (`DEF-05`):** Added explicit `AND user_id = ?` tenant predicate inside `applyStyleRecipeToProjectTx` (`server/lib/edit-mode/reference-styles.ts:537`).
- **Open High (`SEC-PG-01`):** Migrate remaining `db.prepare()` paths to transaction-pinned `withTransaction()` and lock `users` visibility under `framora_api`.
- **Open Medium (`SEC-CSRF-01`):** `server/lib/origin-guard.ts:14` should validate `Referer` origin when `Origin` and `Sec-Fetch-Site` headers are absent on state-changing requests.
- **Open Medium (`SEC-HDR-01`):** Emit strict `Content-Security-Policy` headers alongside `X-Frame-Options` and `X-Content-Type-Options`.
- **Open Low (`SEC-VERIF-01`):** Confirm/enforce `requireVerifiedEmail` policy consistently on `POST /api/projects`.
- **Open Infra Gaps (`SEC-INFRA-01`):** Host `clamscan` (`ClamAV`), Docker sandbox engine (`framora_runner`), and cloud worker TLS/network isolation remain unprovisioned locally; production HTTP/worker startup guards correctly fail closed until satisfied.
