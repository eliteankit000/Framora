# DATABASE AUDIT — POSTGRESQL & TENANT ISOLATION
## Schema Architecture, Migrations, Row-Level Security, and Integrity Review

**Audit Subject:** PostgreSQL 16 Schema, Migrations `001` through `029`, Connection Pooling, and RLS  
**Auditor:** Database & Supabase Engineer (`database`)  
**Status:** AUDITED & TENANT-ISOLATION TESTED ON EMBEDDED POSTGRESQL 16.16 (Migrations `001`–`029`)

---

### 1. Migrations & Schema Inventory (Actual Files on Disk)

| Migration Number | File Name | Domain & Scope | Key Controls & RLS Enforcement |
|---|---|---|---|
| `001` | `001_initial_schema.sql` | Core tables: `users`, `sessions`, `projects`, `project_assets`, `scripts`, `dna_*`, `reference_profiles`, `animation_*`, `video_projects`, `render_jobs`, `usage_records`, `settings` | Primary keys, FK cascades, domain CHECK constraints |
| `002` | `002_triggers_and_guards.sql` | Status transition guards & referential integrity triggers | Trigger-enforced lifecycle invariants |
| `003` | `003_job_queue.sql` | Durable job queue leasing, attempts, heartbeats | Worker lease claim helpers |
| `004` | `004_roles_and_permissions.sql` | Least-privilege PostgreSQL roles (`framora_migration_owner`, `framora_api`, `framora_worker`, `framora_runner`) | Role-separated `GRANT`/`REVOKE` boundaries |
| `005` | `005_supabase_hardening.sql` | Supabase public schema lock-down (`anon`, `authenticated`, `service_role`) | Schema/table/function revocations |
| `006` | `006_media_probing_queue.sql` | `media_probe_jobs`, quarantine statuses (`quarantine`, `processing`, `ready`, `rejected`) | Asynchronous isolated media probe queue |
| `007` | `007_scene_planning.sql` | `scene_plans`, `scenes`, `scene_planning_jobs` | Scene-level planning hierarchy |
| `008` | `008_planning_provider_and_counters.sql` | `ai_usage_counters` & planning provider metadata | Daily planning usage accounting |
| `009` | `009_mfa_credentials_and_recovery.sql` | `mfa_credentials`, `mfa_recovery_codes`, `mfa_used_steps`, `mfa_recovery_tokens` | Encrypted TOTP secrets + single-use step replay guard |
| `010` | `010_auth_tokens_and_key_usage.sql` | `auth_tokens`, `mfa_key_usage`, session epoch revocation | Hashed tokens + key rotation audit |
| `011` | `011_schema_cleanup.sql` | Schema constraints & index hygiene | Legacy column cleanup |
| `012` | `012_production_plans_and_approvals.sql` | `production_plans`, `plan_revisions`, `plan_approvals` | Immutable plan hash & explicit user approval lock |
| `013` | `013_credit_ledger_foundation.sql` | `credit_accounts`, `credit_lots`, `credit_reservations`, `credit_ledger_entries`, `payment_*` | Double-entry reservation/settle/release ledger |
| `014` | `014_asset_quarantine_and_scans.sql` | `scan_status`, `asset_scan_results` | Fail-closed quarantine before playback/render |
| `015` | `015_security_immutability_hardening.sql` | Immutable log/output/render completion triggers | Blocks `render_jobs` completion without passing QA output |
| `016` | `016_transaction_pinned_tenant_rls.sql` | Transaction-pinned tenant context (`app.current_tenant_id`) + `FORCE ROW LEVEL SECURITY` | **MANDATORY DEFENSE** across all core tenant tables |
| `017` | `017_razorpay_orders_sandbox.sql` | Razorpay sandbox order/webhook tracking | Tenant RLS active (`BILLING_COMMERCIAL_CONFIGURED=false`) |
| `018` | `018_create_mode_foundation.sql` | `cm_feature_entitlements`, `cm_brand_*`, `cm_campaigns`, `cm_research_*`, `cm_writing_style_profiles`, `cm_script_*` | `FORCE ROW LEVEL SECURITY` per tenant |
| `019` | `019_create_mode_production.sql` | `cm_voiceover_sessions`, `cm_visual_style_profiles`, `cm_characters*`, `cm_project_asset_metadata`, `cm_storyboards*`, `cm_production_graphs*`, `cm_timelines*`, `cm_platform_exports`, `cm_agent_executions`, `cm_orchestrator_sessions` | `FORCE ROW LEVEL SECURITY` per tenant |
| `020` | `020_edit_mode_foundation.sql` | `em_project_media`, `em_footage_analyses`, `em_media_segments`, `em_style_recipes*`, `em_edit_briefs` | `FORCE ROW LEVEL SECURITY` per tenant |
| `021` | `021_edit_mode_execution.sql` | `em_edit_storyboards*`, `em_edit_manifests*`, `em_edit_graphs*`, `em_edit_jobs`, `em_timelines*`, `em_platform_exports` | `FORCE ROW LEVEL SECURITY` per tenant |
| `022` | `022_supabase_auth_identity.sql` | `supabase_user_id` identity mapping | Tenant/user lookup index |
| `023` | `023_reverse_engineering_mode.sql` | `re_reference_sets*`, `re_forensic_findings`, `re_style_profiles*`, `re_analysis_jobs`, `re_preview_renders` | `FORCE ROW LEVEL SECURITY` + public template review gates |
| `024` | `024_style_foundry_foundation.sql` | Style foundry proposals, domain telemetry, checkpoints | `FORCE ROW LEVEL SECURITY` per tenant |
| `025` | `025_style_preview_flexible_sample_and_mode_bridge.sql` | Flexible preview durations & cross-mode pinned style bridge | Schema constraint update |
| `026` | `026_project_target_duration.sql` | Project `target_duration_sec` column | Duration target bounds |
| `027` | `027_conversation_mode_state.sql` | `conversations.active_composer_mode` per-chat mode state | Mode persistence without UI leakage |
| `028` | `028_r1_render_outbox_and_rpcs.sql` | `render_outbox`, composite FK constraints, `reconcile_dead_letter_outbox`, `settle_credit_reservation`, `record_payment_webhook_event` | Ambiguous `user_id` & `details::jsonb` casts fixed in Phase 10; `SECURITY DEFINER` RPCs |
| `029` | `029_create_mode_visual_assets_m6.sql` | `cm_visual_style_profile_revisions`, `cm_visual_style_approvals`, `project_assets` replacement lineage | `FORCE ROW LEVEL SECURITY` per tenant |

---

### 2. Multi-Tenant Isolation Testing Evidence
- **Test File:** `tests/database-transaction-rls.test.ts`
- **Execution Target:** Embedded PostgreSQL 16.16 (isolated in-memory cluster)
- **Results:** **4 / 4 PASSED** (Exit code: 0)
  1. `FORCE ROW LEVEL SECURITY` blocks cross-tenant reads even when direct SQL query bypasses application layer.
  2. Transaction-pinned context (`SET LOCAL app.current_tenant_id`) guarantees that User A's session cannot access User B's rows.
  3. Pooled connection checkout and release automatically clears tenant context, eliminating pool pollution.
  4. Non-admin users cannot elevate privileges or update foreign tenant rows.
