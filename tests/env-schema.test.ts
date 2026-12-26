import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProductionConfig } from '../server/lib/env-schema.ts';

test('validateProductionConfig fails closed on missing API production variables', () => {
  const res = validateProductionConfig('api', { NODE_ENV: 'production' } as any);
  assert.equal(res.valid, false);
  assert.ok(res.missing.includes('REDIS_URL'));
  assert.ok(res.missing.includes('DATABASE_URL_API'));
  assert.ok(res.missing.includes('EMAIL_PROVIDER'));
});

test('validateProductionConfig rejects RUNNER_PRIVATE_KEY on API role', () => {
  const res = validateProductionConfig('api', {
    NODE_ENV: 'production',
    REDIS_URL: 'redis://localhost:6379',
    VISTOON_SIGNING_SECRET: 'a'.repeat(32),
    S3_ENDPOINT: 'https://r2.example.com',
    S3_BUCKET: 'framora-private',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: 'secret',
    DATABASE_URL_API: 'postgres://framora_api:pass@host:5432/db',
    EMAIL_PROVIDER: 'ses',
    RUNNER_PUBLIC_KEY: 'pub',
    RUNNER_PRIVATE_KEY: 'forbidden',
  } as any);
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('RUNNER_PRIVATE_KEY')));
});

test('validateProductionConfig passes when all required worker variables are present', () => {
  const res = validateProductionConfig('worker', {
    NODE_ENV: 'production',
    REDIS_URL: 'redis://localhost:6379',
    VISTOON_SIGNING_SECRET: 'a'.repeat(32),
    S3_ENDPOINT: 'https://r2.example.com',
    S3_BUCKET: 'framora-private',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: 'secret',
    DATABASE_URL_WORKER: 'postgres://framora_worker:pass@host:5432/db',
  } as any);
  assert.equal(res.valid, true);
  assert.equal(res.errors.length, 0);
  assert.ok(Array.isArray(res.warnings));
});

test('validateProductionConfig rejects worker AI/voice keys on API role', () => {
  const res = validateProductionConfig('api', {
    NODE_ENV: 'production',
    REDIS_URL: 'rediss://redis.internal:6380',
    VISTOON_SIGNING_SECRET: 'a'.repeat(32),
    S3_ENDPOINT: 'https://r2.example.com',
    S3_BUCKET: 'framora-private',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: 'secret',
    DATABASE_URL_API: 'postgres://framora_api:pass@host:5432/db',
    EMAIL_PROVIDER: 'resend',
    RUNNER_PUBLIC_KEY: 'pub',
    OPENAI_API_KEY: 'sk-forbidden-on-api',
    ANTHROPIC_API_KEY: 'sk-ant-forbidden-on-api',
    ELEVENLABS_API_KEY: 'el-forbidden-on-api',
  } as any);
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('OPENAI_API_KEY')));
  assert.ok(res.errors.some((e) => e.includes('ANTHROPIC_API_KEY')));
  assert.ok(res.errors.some((e) => e.includes('ELEVENLABS_API_KEY')));
});

test('validateProductionConfig enforces AI provider and sandbox digest rules on worker', () => {
  const missingAi = validateProductionConfig(
    'worker',
    {
      NODE_ENV: 'production',
      REDIS_URL: 'invalid-url',
      VISTOON_SIGNING_SECRET: 'a'.repeat(32),
      S3_ENDPOINT: 'https://r2.example.com',
      S3_BUCKET: 'framora-private',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret',
      DATABASE_URL_WORKER: 'postgres://framora_worker:pass@host:5432/db',
      SANDBOX_IMAGE_DIGEST: 'not-a-sha256-digest',
      SANDBOX_RUNTIME: 'docker',
      RUNNER_PRIVATE_KEY: 'forbidden-on-worker',
    } as any,
    { requireAiProviders: true, requireVoiceProvider: true },
  );
  assert.equal(missingAi.valid, false);
  assert.ok(missingAi.errors.some((e) => e.includes('REDIS_URL')));
  assert.ok(missingAi.errors.some((e) => e.includes('AI_PROVIDER_KEY')));
  assert.ok(missingAi.errors.some((e) => e.includes('ELEVENLABS_API_KEY')));
  assert.ok(missingAi.errors.some((e) => e.includes('SANDBOX_IMAGE_DIGEST')));
  assert.ok(missingAi.errors.some((e) => e.includes('SANDBOX_RUNTIME')));
  assert.ok(missingAi.errors.some((e) => e.includes('RUNNER_PRIVATE_KEY')));

  const validWorker = validateProductionConfig(
    'worker',
    {
      NODE_ENV: 'production',
      REDIS_URL: 'rediss://:pass@redis.example.com:6380',
      VISTOON_SIGNING_SECRET: 'a'.repeat(32),
      S3_ENDPOINT: 'https://r2.example.com',
      S3_BUCKET: 'framora-private',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret',
      DATABASE_URL_WORKER: 'postgres://framora_worker:pass@host:5432/db',
      VISTOON_LLM_PROVIDER: 'openai',
      OPENAI_API_KEY: 'sk-test-worker',
      ELEVENLABS_API_KEY: 'el-test-worker',
      SANDBOX_IMAGE: 'framora-sandbox:0.1.0',
      SANDBOX_IMAGE_DIGEST: `sha256:${'a'.repeat(64)}`,
      SANDBOX_RUNTIME: 'runc',
    } as any,
    { requireAiProviders: true, requireVoiceProvider: true },
  );
  assert.equal(validWorker.valid, true);
  assert.equal(validWorker.errors.length, 0);
});

test('validateProductionConfig validates isolated runner role with zero storage or AI secrets', () => {
  const dirtyRunner = validateProductionConfig('runner', {
    NODE_ENV: 'production',
    REDIS_URL: 'redis://:pass@redis:6379',
    VISTOON_SIGNING_SECRET: 'a'.repeat(32),
    DATABASE_URL_RUNNER: 'postgres://framora_runner:pass@host:5432/db',
    RUNNER_PRIVATE_KEY: 'ed25519-priv',
    SANDBOX_IMAGE_DIGEST: `sha256:${'b'.repeat(64)}`,
    S3_ACCESS_KEY_ID: 'forbidden',
    OPENAI_API_KEY: 'forbidden',
  } as any);
  assert.equal(dirtyRunner.valid, false);
  assert.ok(dirtyRunner.errors.some((e) => e.includes('S3_ACCESS_KEY_ID')));
  assert.ok(dirtyRunner.errors.some((e) => e.includes('AI/voice')));

  const cleanRunner = validateProductionConfig('runner', {
    NODE_ENV: 'production',
    REDIS_URL: 'redis://:pass@redis:6379',
    VISTOON_SIGNING_SECRET: 'a'.repeat(32),
    DATABASE_URL_RUNNER: 'postgres://framora_runner:pass@host:5432/db',
    RUNNER_PRIVATE_KEY: 'ed25519-priv',
    SANDBOX_IMAGE: 'framora-sandbox:0.1.0',
    SANDBOX_IMAGE_DIGEST: `sha256:${'b'.repeat(64)}`,
    SANDBOX_RUNTIME: 'runc',
  } as any);
  assert.equal(cleanRunner.valid, true);
  assert.equal(cleanRunner.errors.length, 0);
});
