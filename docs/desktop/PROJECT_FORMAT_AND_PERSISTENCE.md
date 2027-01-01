# FRAMORA Desktop — Project Format, Persistence Hardening & `.framora.zip` Security

**Status:** Implemented & Verified (Local Rust/Node Suites + Clean Windows 11 VM `framora-win11-gate1`, CI Run `53094802326`)  
**Scope:** Local `.framora` workspace structure, `project.json` schema v1, SQLite WAL database (`framora_local.sqlite`), crash autosave/startup temp recovery, SHA-256 content-addressed assets, `.framora.zip` interchange, and project/storage isolation boundaries.

---

## 1. `.framora` Workspace Structure (`crates/framora-core/src/project.rs`)

Each local project resides in a contained directory under `%LOCALAPPDATA%\app.framora.desktop\data\projects\<sanitized_title>_<short_uuid>.framora` (or `imported_<short_uuid>.framora` on `.framora.zip` import):

```text
<project>.framora/
├── project.json                   # Canonical ProjectManifest (schemaVersion = 1)
├── autosave.json                  # Optional crash-recovery draft + payloadSha256
├── assets/
│   ├── assets_index.json          # Indexed AssetRecord array
│   └── sha256/<hh>/<sha256>.<ext> # Content-addressed original assets
├── compositions/                  # Saved composition files (validated by framora-skills)
├── scenes/
│   ├── three/
│   └── blender/
├── graph/
├── revisions/
│   └── rev_<12hex>.json           # Immutable user-approved RevisionRecord snapshots
├── outputs/                       # Rendered MP4 artifacts
├── qa/                            # FFprobe / Decode / EBU-R128 QA reports
├── cache/                         # Purgeable render intermediates
└── backups/                       # Project snapshot backups
```

### `project.json` Validation Rules (`ProjectManifest::validate`)
- `schemaVersion`: `1..=CURRENT_PROJECT_SCHEMA_VERSION` (`1`), via forward-only `migrate_project_manifest`.
- `id`: `4..=120` ASCII alphanumeric / `_` / `-`.
- `title`: non-empty, `1..=200` chars.
- `aspectRatio`: strictly one of `"9:16"`, `"16:9"`, `"1:1"`, `"4:5"`, `"21:9"`.
- `width` / `height`: `16..=7680` × `16..=4320`.
- `fpsNum` / `fpsDen`: non-zero, `fpsDen <= 1001`, `fpsNum <= 240_000`, `fpsNum / fpsDen <= 240`.

---

## 2. SQLite Local Index (`crates/framora-core/src/db.rs`)

- Database path: `%LOCALAPPDATA%\app.framora.desktop\data\framora_local.sqlite`
- SQLite PRAGMAs enforced at connection open (`LocalDatabase::configure_and_migrate`):
  - `journal_mode = WAL`
  - `foreign_keys = ON`
  - `synchronous = NORMAL`
  - `busy_timeout = 5000`
- Embedded checksum-verified `schema_migrations` (`version = 1`, `"001_initial"`, SHA-256 tamper rejection on boot).
- Core tables (`001_initial.sql`): `schema_migrations`, `projects_index`, `jobs`, `job_nodes`, `tools_registry`, `tool_permissions`, `skills_registry`, `revocations`, `conversations`, `conversation_messages`, `conversation_events`, `conversation_approvals`, `conversation_selections`, `settings`, `audit_log`.
- `projects_open` / `project_get` / `project_list` verify that every indexed `root_path` still exists as a non-symlink/non-reparse directory strictly inside the canonical `projects_dir`.

---

## 3. Immutable Revisions & AI Approval Boundary (`crates/framora-core/src/revisions.rs`)

- `commit_revision` rejects any caller where `approved_by_actor_kind != "user"` (`AI_SELF_APPROVAL_FORBIDDEN`).
- Each revision writes an immutable `revisions/rev_<12hex>.json` file via `write_atomic` (refusing overwrites), records `parentRevisionId`, `contentHash`, `summary`, `files`, and optional `rolledBackFrom`.
- AI patch workflows (`crates/framora-skills/src/patch.rs`) bind preview proposals to the expected `contentHash`; stale/tampered hashes fail closed, and TypeScript `camelCase` IPC fields (`narrationText`, `fpsNum`, `fpsDen`, `engineId`, `assetId`) are canonicalized consistently with snake_case aliases.

---

## 4. SHA-256 Content-Addressed Asset Integrity (`crates/framora-core/src/assets.rs`)

- **Staged Import (`import_asset_immutable`):**
  1. Rejects non-regular files and symlinks/NTFS reparse points on source (`UNSAFE_SOURCE_SYMLINK`) and destination (`ASSET_CORRUPTED_SYMLINK`).
  2. Streams SHA-256 + byte length (`sha256_file`), stages copy into `assets/sha256/<2>/`, syncs and re-hashes the staged temp file before atomic rename, then checks or inserts `AssetRecord` (`ast_<16hex>`) in `assets/assets_index.json`.
  3. **Duplicate deduplication:** Identical content hashes under different source filenames reuse the single content-addressed shard and existing index record only after independently verifying `stored_rel_path` and `bytes`.
  4. **Self-healing recovery:** When a previously indexed shard is deleted or corrupted on disk, `verify_project_assets_integrity` fails closed (`Missing asset file` / `Corrupted asset`), and re-importing an authentic copy of the same SHA-256 file overwrites the corrupted/missing shard atomically after verification.
- **Full Audit (`verify_project_assets_integrity`):** Verifies unique `assetId` / `sha256`, valid 64-hex digests, byte size bounds (`1..=MAX_SINGLE_ASSET_BYTES`, `10 GiB`), exact `storedRelPath` format, non-symlink/reparse status, real on-disk byte/SHA-256 match, and absence of unindexed orphan files in `assets/sha256/`.

---

## 5. Crash Recovery & Startup Temp Cleanup (`crates/framora-core/src/recovery.rs`, `src-tauri/src/desktop_runtime.rs`)

- **Autosave Drafts:** `write_autosave` stores `autosave.json` atomically with `payloadSha256`; `recover_autosave` verifies checksum integrity before offering draft recovery and rejects tampered JSON.
- **Startup Orphan Temp Sweep (`cleanup_incomplete_workspace_temps`):** Runs during desktop runtime startup (`DesktopRuntime::new`) without deleting committed project workspaces, exports, backups, or databases:
  - Removes stale `.project.json.*.tmp` and `.part.tmp` files inside project directories (without traversing symlink/reparse targets).
  - Removes incomplete `.import_*` staging directories under `projects/`.
  - Removes incomplete `.export_*.tmp` staging archives under `projects/exports/`.
- **Safe Atomic Writes:** `write_atomic` flushes `.tmp` files and commits via rename so interrupted writes never corrupt `project.json`, `assets_index.json`, or `autosave.json`.

---

## 6. `.framora.zip` Round-Trip & Malicious Archive Defense (`crates/framora-core/src/archive.rs`)

- **Export (`export_project_zip`):** Writes strictly into an atomic staging `.tmp` file inside `projects/exports/`, packages project contents cleanly while validating relative paths and canonical sizes, and commits atomically (`<slug>_<id_prefix8>_<YYYYMMDDTHHMMSSZ>.framora.zip`).
- **Staged Non-Destructive Import (`import_project_zip_safe` + `project_import_zip`):**
  1. Rejects symlink/reparse ZIP file paths (`UNSAFE_ARCHIVE_SYMLINK`).
  2. Extracts into an isolated `.import_<uuid>` staging directory (never directly into an active project folder) and rolls back staging completely on any validation failure.
  3. Rewrites imported `project.json` `id` to a fresh `prj_<uuid>` and allocates a distinct `imported_<10hex>.framora` folder so imports never overwrite existing user projects.
  4. Runs post-extraction `load_project` + `verify_project_assets_integrity` before promoting staging and indexing in SQLite (`audit_log`: `project.import_zip`).
- **Archive Security Limits (`extract_zip_core`):**
  - `MAX_ZIP_ENTRIES = 10_000`
  - `MAX_SINGLE_ENTRY_BYTES = 2 GiB` (`2 * 1024^3`)
  - `MAX_TOTAL_UNPACKED_BYTES = 10 GiB` (`10 * 1024^3`)
  - `MAX_MANIFEST_ENTRY_BYTES = 1 MiB` (`1024 * 1024`)
  - `MAX_COMPRESSION_RATIO = 200` (enforced both on declared central-directory sizes above `RATIO_CHECK_MIN_BYTES = 512 KiB` and against actual streamed decompressed bytes).
  - Pre-extraction rejection of: `../` traversal, `/`/`\`/`//` UNC or root paths, `:` drive/ADS paths, Windows reserved names (`CON`, `NUL`, etc.), ZIP symlink / non-regular `unix_mode` entries, duplicate and case-insensitive path collisions, forbidden executable extensions (`.exe`, `.dll`, `.bat`, `.cmd`, `.ps1`, `.msi`, etc.), missing/oversized/unsupported `project.json`, invalid `assets_index.json`, and corrupt ZIP central directories.

---

## 7. Cross-Project & Internal Storage Isolation (`src-tauri/src/desktop_runtime.rs`, `src-tauri/src/commands.rs`)

- `import_local_asset_file_scoped`:
  - Rejects symlinks/NTFS reparse points on source files (`PROJECT_ISOLATION_VIOLATION`).
  - Blocks importing files located inside any sibling project workspace (`PROJECT_ISOLATION_VIOLATION`).
  - Blocks importing internal runtime state (`data_dir`: `framora_local.sqlite`, WAL/SHM, `settings.json`, `.migration-complete.json`, `logs/`, `projects/exports/`) (`STORAGE_ISOLATION_VIOLATION`), permitting only the active project's own `.framora` subtree or external user media paths.
- `desktop_reverse_analyze_file` shares the same scoped project isolation enforcement when referencing/importing local video assets.
