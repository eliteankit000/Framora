# FRAMORA Web & Cloud Production Configuration Guide (W3)

**Scope:** Production environment validation, least-privilege service separation (`api`, `worker`, `runner`), Redis/BullMQ queue configuration, MinIO/S3 object storage, AI/Voice provider credentials, and Docker sandbox worker hardening.  
**Important:** Do **not** store live credentials in `.env.example`, Git, logs, or container images. Production credentials must be injected by the owner through the host secrets manager at deployment time.

---

## 1. Service Role Separation (`validateProductionConfig` & `startup-check.ts`)

FRAMORA separates credentials across three distinct runtime roles enforced by `server/lib/env-schema.ts` (`validateProductionConfig`) and `server/lib/startup-check.ts`:

| Variable Group | `api` Role | `worker` Role | `runner` Role | Notes |
|---|---|---|---|---|
| `NODE_ENV` | `production` (Required) | `production` (Required) | `production` (Required) | Non-production dev fallbacks disabled |
| `DATABASE_URL_*` | `DATABASE_URL_API` only | `DATABASE_URL_WORKER` only | `DATABASE_URL_RUNNER` only | Cross-role DB URLs aborted at startup |
| `REDIS_URL` | Required (`redis://` or `rediss://`) | Required (`redis://` or `rediss://`) | Required (`redis://` or `rediss://`) | Prefer `rediss://` when outside internal Docker network |
| `VISTOON_SIGNING_SECRET` | Required (>= 32 chars) | Required (>= 32 chars) | Required (>= 32 chars) | Separate CSPRNG secret (`openssl rand -hex 32`) |
| `EMAIL_PROVIDER` | Required | Not required | Not required | E.g. `resend` |
| `S3_*` / `STORAGE_*` | Required (`_API` keys recommended) | Required (`_WORKER` keys recommended) | **FORBIDDEN** | `runner` aborts if any `S3_*`, `STORAGE_*`, or `AWS_*` key is present; `STORAGE_PROVIDER=local` and `minio_dev_*` rejected in prod |
| `RUNNER_PUBLIC_KEY` | Required (Ed25519 public PEM) | Optional | Optional | Verifies signed runner attestations |
| `RUNNER_PRIVATE_KEY` | **FORBIDDEN** | **FORBIDDEN** | Required (Ed25519 private PEM) | Asymmetric Ed25519 attestation boundary; legacy `RUNNER_SECRET` / `SANDBOX_RUNNER_SECRET` forbidden |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY` | **FORBIDDEN** | Optional by default; required when `{ requireAiProviders, requireVoiceProvider }` enabled | **FORBIDDEN** | Text/voice generation stays strictly off the public API & untrusted runner processes |
| `SANDBOX_IMAGE`, `SANDBOX_IMAGE_DIGEST`, `SANDBOX_RUNTIME` | Optional | Optional (`sha256:<64-hex>`, `runc`\|`runsc`) | `SANDBOX_IMAGE_DIGEST` required (`sha256:<64-hex>`) | Matches `server/lib/sandbox/sandbox-runner.ts` (`DEFAULT_SANDBOX_CONFIG`) |

Validate configuration programmatically before starting each process:

```ts
import { validateProductionConfig } from './server/lib/env-schema.ts';

const check = validateProductionConfig('worker', process.env, {
  requireAiProviders: true,
  requireVoiceProvider: true,
});
if (!check.valid) {
  throw new Error(check.errors.join('\n'));
}
```

---

## 2. Production Provider & Infrastructure Configuration

### 2.1 AI Text & Voice Providers (Worker Host Only)
- `VISTOON_LLM_PROVIDER`: `'openai'` or `'anthropic'` (`server/lib/llm.ts`).
- `VISTOON_LLM_MODEL` / `OPENAI_MODEL` / `ANTHROPIC_MODEL`: Explicit model identifier matching your provider quota.
- `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`: Supplied **only** to `worker` (`docker-compose.prod.yml` `worker.environment`). Must **never** be passed to `api` or `runner`.
- `OPENAI_STT_MODEL`: Speech-to-text model (e.g. `whisper-1`) when enabled.
- `ELEVENLABS_API_KEY`: Supplied **only** to `worker` for TTS synthesis; omit to operate in user-recorded voice upload mode only.
- `AI_PROVIDER_TIMEOUT_MS`: Explicit request timeout for provider API calls.

### 2.2 Redis (`REDIS_URL`)
- Local development (`docker-compose.yml`) runs `redis:7-alpine` with `--requirepass ${REDIS_PASSWORD}`, `--appendonly yes`, `--maxmemory 256mb`, `--maxmemory-policy noeviction` bound to `127.0.0.1:6379`.
- Production (`docker-compose.prod.yml`) runs Redis on private `framora_internal` network (`internal: true`) or managed TLS Redis (`rediss://:<password>@<host>:<port>`). Never expose Redis on `0.0.0.0:6379` publicly.
- `validateProductionConfig` enforces `redis:` or `rediss:` URL schemes and warns when remote non-Docker hosts use unencrypted `redis://`.

### 2.3 Object Storage (`MinIO` / S3 / Cloudflare R2)
- Canonical variables: `STORAGE_PROVIDER=s3`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, plus least-privilege key pairs (`S3_ACCESS_KEY_ID_API` / `S3_SECRET_ACCESS_KEY_API` on API; `S3_ACCESS_KEY_ID_WORKER` / `S3_SECRET_ACCESS_KEY_WORKER` on Worker).
- Bucket access must remain private (`mc anonymous set none`); all client media access uses short-lived pre-signed URLs.
- Local dev uses `docker-compose.yml` MinIO (`9000` API, `9001` Console) with buckets `framora-assets` and `framora-test-assets`.

### 2.4 Docker Sandbox Worker (`Dockerfile.sandbox` + `sandbox-runner.ts`)
Build the pinned, unprivileged container image on the Worker/Runner host:

```sh
docker build -t framora-sandbox:0.1.0 -f Dockerfile.sandbox .
```

`server/lib/sandbox/sandbox-runner.ts` (`buildHardenedDockerArgs`) launches each Tier A/B verification job with:
- `--network none`
- `--read-only` + `--tmpfs /tmp:rw,noexec,nosuid,size=64m`
- `--user 10001:10001` (`framora` nologin user inside `Dockerfile.sandbox`)
- `--cap-drop ALL` and `--security-opt no-new-privileges`
- `--pids-limit 64`, `--memory 512m`, `--memory-swap 512m`, `--cpus 1.5`
- `--ulimit nofile=256:512`, `--ulimit nproc=64:64`
- Read-only input mount `:/input:ro` and writable output mount `:/output:rw` (checked by `collectUntrustedOutput` to reject symlinks and oversize files `> 50 MB`)
- Optional `SANDBOX_RUNTIME=runsc` (gVisor) when supported on the Linux host kernel.

For full container & network isolation notes, see [DOCKER_WORKER_CONFIGURATION_REVIEW.md](file:///C:/Users/admin/Downloads/Framora/docs/infrastructure/DOCKER_WORKER_CONFIGURATION_REVIEW.md) and [DATABASE_AND_REDIS_PRODUCTION_READINESS.md](file:///C:/Users/admin/Downloads/Framora/docs/infrastructure/DATABASE_AND_REDIS_PRODUCTION_READINESS.md).
