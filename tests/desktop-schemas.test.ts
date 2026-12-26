import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Desktop JSON schemas, SQLite migration, and Tauri least-privilege capabilities stay valid and aligned', () => {
  const projectSchema = JSON.parse(fs.readFileSync(path.resolve('schemas/project.schema.json'), 'utf8'));
  const timelineSchema = JSON.parse(fs.readFileSync(path.resolve('schemas/timeline.schema.json'), 'utf8'));
  const tauriConf = JSON.parse(fs.readFileSync(path.resolve('src-tauri/tauri.conf.json'), 'utf8'));
  const cap = JSON.parse(fs.readFileSync(path.resolve('src-tauri/capabilities/default.json'), 'utf8'));
  const mig001 = fs.readFileSync(path.resolve('crates/framora-core/migrations/001_initial.sql'), 'utf8');

  // Schema integrity
  assert.equal(projectSchema.properties.schemaVersion.const, 1);
  assert.equal(timelineSchema.properties.schemaVersion.const, 1);
  assert.equal(projectSchema.additionalProperties, false);
  assert.equal(timelineSchema.additionalProperties, false);
  for (const field of ['id', 'title', 'aspectRatio', 'width', 'height', 'fpsNum', 'fpsDen', 'engineVersions']) {
    assert.ok(projectSchema.required.includes(field), `project.schema.json missing required ${field}`);
  }
  for (const field of ['fpsNum', 'fpsDen', 'width', 'height', 'nodes', 'tracks']) {
    assert.ok(timelineSchema.required.includes(field), `timeline.schema.json missing required ${field}`);
  }

  // SQLite migration tables cover all Phase 2+ entities
  for (const tbl of [
    'schema_migrations',
    'projects_index',
    'jobs',
    'job_nodes',
    'tools_registry',
    'tool_permissions',
    'skills_registry',
    'revocations',
    'conversations',
    'conversation_messages',
    'conversation_events',
    'conversation_approvals',
    'conversation_selections',
    'settings',
    'audit_log',
  ]) {
    assert.ok(mig001.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `001_initial.sql missing table ${tbl}`);
  }

  // AI can never approve in local DB schema either
  assert.ok(mig001.includes("decided_by_actor_kind IN ('user', 'system')"));

  // Least-privilege webview capabilities
  assert.deepEqual(cap.permissions, ['core:default']);
  assert.ok(tauriConf.app.security.csp.includes("frame-src 'none'"));
  assert.ok(tauriConf.app.security.csp.includes("object-src 'none'"));
});
