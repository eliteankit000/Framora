import { z } from 'zod';
import { assertNoClientSecretExposure } from './supabase-auth.ts';

const BaseProdEnvSchema = z.object({
  NODE_ENV: z.literal('production'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required in production'),
  VISTOON_SIGNING_SECRET: z.string().min(32, 'VISTOON_SIGNING_SECRET must be at least 32 characters'),
});

const ApiProdEnvSchema = BaseProdEnvSchema.extend({
  DATABASE_URL_API: z.string().min(1, 'DATABASE_URL_API is required for API role'),
  EMAIL_PROVIDER: z.string().min(1, 'EMAIL_PROVIDER is required for verification/reset emails'),
  RUNNER_PUBLIC_KEY: z.string().min(1, 'RUNNER_PUBLIC_KEY is required to verify runner attestations'),
});

const WorkerProdEnvSchema = BaseProdEnvSchema.extend({
  DATABASE_URL_WORKER: z.string().min(1, 'DATABASE_URL_WORKER is required for Worker role'),
});

const RunnerProdEnvSchema = BaseProdEnvSchema.extend({
  DATABASE_URL_RUNNER: z.string().min(1, 'DATABASE_URL_RUNNER is required for Runner role'),
  RUNNER_PRIVATE_KEY: z.string().min(1, 'RUNNER_PRIVATE_KEY is required on the isolated Runner host'),
  SANDBOX_IMAGE_DIGEST: z.string().min(1, 'SANDBOX_IMAGE_DIGEST is required on the Runner host'),
});

export interface EnvValidationOptions {
  requireAiProviders?: boolean;
  requireVoiceProvider?: boolean;
}

export interface EnvValidationResult {
  valid: boolean;
  missing: string[];
  errors: string[];
  warnings: string[];
}

const SHA256_DIGEST_RE = /^sha256:[a-f0-9]{64}$/;
const SUPPORTED_LLM_PROVIDERS = new Set(['openai', 'anthropic']);
const SUPPORTED_SANDBOX_RUNTIMES = new Set(['runc', 'runsc']);

const RUNNER_FORBIDDEN_STORAGE_KEYS = [
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'STORAGE_ACCESS_KEY_ID',
  'STORAGE_SECRET_ACCESS_KEY',
  'STORAGE_ACCESS_KEY_ID_API',
  'STORAGE_SECRET_ACCESS_KEY_API',
  'STORAGE_ACCESS_KEY_ID_WORKER',
  'STORAGE_SECRET_ACCESS_KEY_WORKER',
  'STORAGE_ACCESS_KEY_ID_RUNNER',
  'STORAGE_SECRET_ACCESS_KEY_RUNNER',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
] as const;

export function resolveCanonicalStorageEnv(env: NodeJS.ProcessEnv, role: 'api' | 'worker' | 'runner') {
  const provider = (env.STORAGE_PROVIDER || env.S3_PROVIDER || 's3').toLowerCase();
  const endpoint = env.S3_ENDPOINT || env.STORAGE_ENDPOINT || '';
  const bucket = env.S3_BUCKET || env.STORAGE_BUCKET || '';
  const accessKeyId =
    role === 'api'
      ? (env.S3_ACCESS_KEY_ID_API || env.STORAGE_ACCESS_KEY_ID_API || env.S3_ACCESS_KEY_ID || env.STORAGE_ACCESS_KEY_ID || '')
      : role === 'worker'
        ? (env.S3_ACCESS_KEY_ID_WORKER || env.STORAGE_ACCESS_KEY_ID_WORKER || env.S3_ACCESS_KEY_ID || env.STORAGE_ACCESS_KEY_ID || '')
        : '';
  const secretAccessKey =
    role === 'api'
      ? (env.S3_SECRET_ACCESS_KEY_API || env.STORAGE_SECRET_ACCESS_KEY_API || env.S3_SECRET_ACCESS_KEY || env.STORAGE_SECRET_ACCESS_KEY || '')
      : role === 'worker'
        ? (env.S3_SECRET_ACCESS_KEY_WORKER || env.STORAGE_SECRET_ACCESS_KEY_WORKER || env.S3_SECRET_ACCESS_KEY || env.STORAGE_SECRET_ACCESS_KEY || '')
        : '';
  return { provider, endpoint, bucket, accessKeyId, secretAccessKey };
}

export function validateProductionConfig(
  role: 'api' | 'worker' | 'runner',
  env: NodeJS.ProcessEnv = process.env,
  options: EnvValidationOptions = {},
): EnvValidationResult {
  const schema =
    role === 'api'
      ? ApiProdEnvSchema
      : role === 'worker'
        ? WorkerProdEnvSchema
        : RunnerProdEnvSchema;
  const parsed = schema.safeParse(env);
  const errors: string[] = [];
  const missing: string[] = [];
  const warnings: string[] = [];

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'env');
      if (issue.code === 'invalid_type') missing.push(key);
      errors.push(`${key}: ${issue.message}`);
    }
  }

  if (env.REDIS_URL && env.REDIS_URL.trim() !== '') {
    try {
      const redisUrl = new URL(env.REDIS_URL);
      if (redisUrl.protocol !== 'redis:' && redisUrl.protocol !== 'rediss:') {
        errors.push('REDIS_URL: must use redis:// or rediss:// protocol');
      } else if (
        redisUrl.protocol === 'redis:' &&
        redisUrl.hostname !== 'redis' &&
        redisUrl.hostname !== '127.0.0.1' &&
        redisUrl.hostname !== 'localhost'
      ) {
        warnings.push('REDIS_URL uses unencrypted redis:// for a non-local host; prefer rediss:// in production.');
      }
    } catch {
      errors.push('REDIS_URL: REDIS_URL must be a valid URL');
    }
  }

  if (role === 'api' || role === 'worker') {
    const storage = resolveCanonicalStorageEnv(env, role);
    if (storage.provider === 'local') {
      errors.push('STORAGE_PROVIDER: local filesystem storage is prohibited in production');
    }
    if (!storage.endpoint) {
      missing.push('S3_ENDPOINT');
      errors.push('S3_ENDPOINT: S3_ENDPOINT (or STORAGE_ENDPOINT) is required in production');
    } else {
      try {
        const parsedEndpoint = new URL(storage.endpoint);
        if (
          parsedEndpoint.protocol === 'http:' &&
          parsedEndpoint.hostname !== 'minio' &&
          parsedEndpoint.hostname !== '127.0.0.1' &&
          parsedEndpoint.hostname !== 'localhost'
        ) {
          warnings.push('S3_ENDPOINT uses plaintext http:// for a remote object store; prefer https:// in production.');
        }
      } catch {
        errors.push('S3_ENDPOINT: S3_ENDPOINT must be a valid URL');
      }
    }
    if (!storage.bucket) {
      missing.push('S3_BUCKET');
      errors.push('S3_BUCKET: S3_BUCKET (or STORAGE_BUCKET) is required in production');
    }
    if (!storage.accessKeyId) {
      missing.push('S3_ACCESS_KEY_ID');
      errors.push(`S3_ACCESS_KEY_ID: S3_ACCESS_KEY_ID_${role.toUpperCase()} or S3_ACCESS_KEY_ID is required in production`);
    }
    if (!storage.secretAccessKey) {
      missing.push('S3_SECRET_ACCESS_KEY');
      errors.push(`S3_SECRET_ACCESS_KEY: S3_SECRET_ACCESS_KEY_${role.toUpperCase()} or S3_SECRET_ACCESS_KEY is required in production`);
    }
    if (storage.accessKeyId.startsWith('minio_dev_') || storage.secretAccessKey.startsWith('minio_dev_')) {
      errors.push('S3_CREDENTIALS: development MinIO credentials are prohibited in production');
    }
  }

  if (role === 'api') {
    if (env.RUNNER_PRIVATE_KEY) {
      errors.push('RUNNER_PRIVATE_KEY must NEVER be present in the API environment');
    }
    if (env.RUNNER_SECRET || env.SANDBOX_RUNNER_SECRET) {
      errors.push('RUNNER_SECRET must NEVER be present in the API environment');
    }
    if (env.DATABASE_URL_WORKER) {
      errors.push('DATABASE_URL_WORKER must NEVER be present in the API environment');
    }
    if (env.DATABASE_URL_RUNNER) {
      errors.push('DATABASE_URL_RUNNER must NEVER be present in the API environment');
    }
    if (env.OPENAI_API_KEY) {
      errors.push('OPENAI_API_KEY must NEVER be present in the API environment (worker-only)');
    }
    if (env.ANTHROPIC_API_KEY) {
      errors.push('ANTHROPIC_API_KEY must NEVER be present in the API environment (worker-only)');
    }
    if (env.ELEVENLABS_API_KEY) {
      errors.push('ELEVENLABS_API_KEY must NEVER be present in the API environment (worker-only)');
    }
    for (const secretErr of assertNoClientSecretExposure(env)) {
      errors.push(secretErr);
    }
  }

  if (role === 'worker') {
    if (env.RUNNER_PRIVATE_KEY) {
      errors.push('RUNNER_PRIVATE_KEY must NEVER be present in the worker environment');
    }
    if (env.RUNNER_SECRET || env.SANDBOX_RUNNER_SECRET) {
      errors.push('RUNNER_SECRET must NEVER be present in the worker environment');
    }
    if (env.DATABASE_URL_RUNNER) {
      errors.push('DATABASE_URL_RUNNER must NEVER be present in the worker environment');
    }

    const llmProvider = (env.VISTOON_LLM_PROVIDER || '').trim().toLowerCase();
    if (llmProvider && !SUPPORTED_LLM_PROVIDERS.has(llmProvider)) {
      errors.push(`VISTOON_LLM_PROVIDER: unsupported provider '${llmProvider}' (expected 'openai' or 'anthropic')`);
    }
    if (llmProvider === 'openai' && !env.OPENAI_API_KEY) {
      missing.push('OPENAI_API_KEY');
      errors.push('OPENAI_API_KEY: required when VISTOON_LLM_PROVIDER=openai');
    }
    if (llmProvider === 'anthropic' && !env.ANTHROPIC_API_KEY) {
      missing.push('ANTHROPIC_API_KEY');
      errors.push('ANTHROPIC_API_KEY: required when VISTOON_LLM_PROVIDER=anthropic');
    }

    const hasAiKey = Boolean(env.OPENAI_API_KEY?.trim() || env.ANTHROPIC_API_KEY?.trim());
    if (options.requireAiProviders && !hasAiKey) {
      missing.push('OPENAI_API_KEY');
      errors.push('AI_PROVIDER_KEY: OPENAI_API_KEY or ANTHROPIC_API_KEY is required when AI planning is enabled');
    } else if (!hasAiKey) {
      warnings.push('No AI text provider key (OPENAI_API_KEY or ANTHROPIC_API_KEY) is configured on worker.');
    }

    const hasVoiceKey = Boolean(env.ELEVENLABS_API_KEY?.trim());
    if (options.requireVoiceProvider && !hasVoiceKey) {
      missing.push('ELEVENLABS_API_KEY');
      errors.push('ELEVENLABS_API_KEY is required when voiceover synthesis is enabled');
    } else if (!hasVoiceKey) {
      warnings.push('ELEVENLABS_API_KEY is not configured on worker; hosted TTS synthesis will remain unavailable.');
    }

    if (env.SANDBOX_IMAGE_DIGEST && !SHA256_DIGEST_RE.test(env.SANDBOX_IMAGE_DIGEST.trim())) {
      errors.push('SANDBOX_IMAGE_DIGEST: must be a lowercase sha256:<64-hex> digest');
    }
    if (env.SANDBOX_RUNTIME && !SUPPORTED_SANDBOX_RUNTIMES.has(env.SANDBOX_RUNTIME.trim())) {
      errors.push(`SANDBOX_RUNTIME: unsupported runtime '${env.SANDBOX_RUNTIME}' (expected 'runc' or 'runsc')`);
    }
  }

  if (role === 'runner') {
    if (env.SANDBOX_IMAGE_DIGEST && !SHA256_DIGEST_RE.test(env.SANDBOX_IMAGE_DIGEST.trim())) {
      errors.push('SANDBOX_IMAGE_DIGEST: must be a lowercase sha256:<64-hex> digest');
    }
    if (env.SANDBOX_RUNTIME && !SUPPORTED_SANDBOX_RUNTIMES.has(env.SANDBOX_RUNTIME.trim())) {
      errors.push(`SANDBOX_RUNTIME: unsupported runtime '${env.SANDBOX_RUNTIME}' (expected 'runc' or 'runsc')`);
    }
    if (env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY || env.ELEVENLABS_API_KEY) {
      errors.push('AI/voice provider keys must NEVER be present in the sandbox runner environment');
    }
    for (const key of RUNNER_FORBIDDEN_STORAGE_KEYS) {
      if (env[key] && env[key]!.trim() !== '') {
        errors.push(`${key}: storage credentials must NEVER be present in the runner environment`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    missing: Array.from(new Set(missing)),
    errors,
    warnings,
  };
}
