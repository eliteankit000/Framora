-- FRAMORA Desktop Local SQLite Migration 001 (additive, WAL + foreign_keys enforced in code)

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum_sha256 TEXT NOT NULL,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects_index (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    root_path TEXT NOT NULL UNIQUE,
    schema_version INTEGER NOT NULL,
    aspect_ratio TEXT NOT NULL,
    fps_num INTEGER NOT NULL,
    fps_den INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    active_revision_id TEXT,
    last_opened_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects_index(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('preflight', 'dry_run', 'preview', 'render', 'qa', 'probe', 'tool_install')),
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    progress_pct REAL NOT NULL DEFAULT 0,
    error_code TEXT,
    error_message TEXT,
    revision_id TEXT,
    content_hash TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_project_status ON jobs(project_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS job_nodes (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    engine_id TEXT NOT NULL,
    engine_version TEXT NOT NULL,
    input_fingerprint TEXT NOT NULL,
    output_sha256 TEXT,
    output_path TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending', 'cached_reused', 'running', 'completed', 'failed', 'cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE(job_id, node_id)
);

CREATE INDEX IF NOT EXISTS idx_job_nodes_fingerprint ON job_nodes(input_fingerprint);

CREATE TABLE IF NOT EXISTS tools_registry (
    tool_id TEXT NOT NULL,
    version TEXT NOT NULL,
    trust_tier TEXT NOT NULL CHECK (trust_tier IN ('tier1_curated', 'tier2_unverified')),
    publisher TEXT NOT NULL,
    license TEXT NOT NULL,
    source_url TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    signature_ok INTEGER NOT NULL DEFAULT 0 CHECK (signature_ok IN (0, 1)),
    install_dir TEXT NOT NULL,
    health_status TEXT NOT NULL CHECK (health_status IN ('healthy', 'unhealthy', 'revoked', 'staging')),
    installed_at TEXT NOT NULL,
    PRIMARY KEY (tool_id, version)
);

CREATE TABLE IF NOT EXISTS tool_permissions (
    tool_id TEXT NOT NULL,
    permission_key TEXT NOT NULL,
    granted INTEGER NOT NULL DEFAULT 0 CHECK (granted IN (0, 1)),
    scope_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tool_id, permission_key)
);

CREATE TABLE IF NOT EXISTS skills_registry (
    skill_id TEXT NOT NULL,
    version TEXT NOT NULL,
    trust_tier TEXT NOT NULL CHECK (trust_tier IN ('tier1_curated', 'tier2_unverified')),
    sha256 TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    manifest_json TEXT NOT NULL,
    installed_at TEXT NOT NULL,
    PRIMARY KEY (skill_id, version)
);

CREATE TABLE IF NOT EXISTS revocations (
    entity_kind TEXT NOT NULL CHECK (entity_kind IN ('tool', 'skill', 'version')),
    entity_id TEXT NOT NULL,
    version_constraint TEXT,
    reason TEXT NOT NULL,
    revoked_at TEXT NOT NULL,
    PRIMARY KEY (entity_kind, entity_id)
);

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects_index(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'create',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversation_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    parts_json TEXT,
    parent_message_id TEXT,
    branch_id TEXT,
    idempotency_key TEXT,
    status TEXT NOT NULL DEFAULT 'sent',
    created_at TEXT NOT NULL,
    finalized_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_local_msg_idem
    ON conversation_messages(conversation_id, role, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS conversation_events (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(conversation_id, seq)
);

CREATE TABLE IF NOT EXISTS conversation_approvals (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    bound_revision_id TEXT NOT NULL,
    bound_content_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'stale', 'cancelled')),
    decided_by_actor_kind TEXT CHECK (decided_by_actor_kind IS NULL OR decided_by_actor_kind IN ('user', 'system')),
    expires_at TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversation_selections (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    source_artifact_id TEXT NOT NULL,
    source_artifact_revision INTEGER NOT NULL,
    item_type TEXT NOT NULL,
    item_ids_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'sent', 'cleared', 'stale')),
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    actor_kind TEXT NOT NULL CHECK (actor_kind IN ('user', 'system', 'worker', 'tool')),
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);
