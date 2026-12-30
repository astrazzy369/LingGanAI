CREATE TABLE system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','locked')),
  email_verified_at INTEGER, auth_version INTEGER NOT NULL DEFAULT 1 CHECK(auth_version>0),
  mfa_secret_ciphertext TEXT, mfa_last_counter INTEGER NOT NULL DEFAULT -1,
  last_login_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
, membership_tier TEXT NOT NULL DEFAULT 'standard'
 CHECK(membership_tier IN ('standard','premium')), membership_expires_at INTEGER CHECK(membership_expires_at IS NULL OR membership_expires_at >= 0), blocked_modules_json TEXT NOT NULL DEFAULT '[]', permissions_version INTEGER NOT NULL DEFAULT 0, card_premium_until INTEGER, member_plan TEXT CHECK(member_plan IN ('basic','plus','standard','premium')));
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, auth_version INTEGER NOT NULL,
  mfa_verified INTEGER NOT NULL DEFAULT 0 CHECK(mfa_verified IN (0,1)),
  expires_at INTEGER NOT NULL, revoked_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE invite_codes (
  id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, code_last4 TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK(max_uses BETWEEN 1 AND 1000),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count>=0 AND used_count<=max_uses),
  expires_at INTEGER NOT NULL, revoked_at INTEGER,
  created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL
);
CREATE TABLE email_codes (
  id TEXT PRIMARY KEY, email_normalized TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('register','password_reset')),
  invite_id TEXT REFERENCES invite_codes(id), code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at INTEGER NOT NULL, consumed_at INTEGER, delivered_at INTEGER,
  created_at INTEGER NOT NULL
, auth_version INTEGER);
CREATE TABLE auth_rate_limits (
  key_hash TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL
);
CREATE TABLE email_events (
  id TEXT PRIMARY KEY, email_hash TEXT NOT NULL, purpose TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('accepted','failed')), provider_message_id TEXT,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE admin_audit_logs (
  id TEXT PRIMARY KEY, admin_user_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL,
  target_id TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE auth_events (
  id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), event TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE products (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 kind TEXT NOT NULL,
 data_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 deleted_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 history_expires_at INTEGER,
 UNIQUE(id,user_id)
);
CREATE TABLE works (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 kind TEXT NOT NULL,
 data_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 deleted_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 history_expires_at INTEGER, generation_run_id TEXT REFERENCES provider_runs(id), generation_task_id TEXT REFERENCES tasks(id), generation_edited INTEGER NOT NULL DEFAULT 0 CHECK(generation_edited IN (0,1)), generation_batch_id TEXT REFERENCES image_batches(id), target_revisions_json TEXT NOT NULL DEFAULT '{"title":1,"body":1,"topics":1,"images":[1,1,1,1,1,1,1,1,1]}'  CHECK(json_valid(target_revisions_json)), auto_saved INTEGER NOT NULL DEFAULT 0 CHECK(auto_saved IN (0,1)), copy_index INTEGER NOT NULL DEFAULT 0 CHECK(copy_index BETWEEN 0 AND 2 AND (copy_index=0 OR kind='copywriting')),
 UNIQUE(id,user_id)
);
CREATE TABLE inspiration_posts (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 kind TEXT NOT NULL,
 data_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 deleted_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 history_expires_at INTEGER,
 UNIQUE(id,user_id)
);
CREATE TABLE activities (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 kind TEXT NOT NULL,
 data_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 deleted_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 history_expires_at INTEGER,
 UNIQUE(id,user_id)
);
CREATE TABLE topics (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 kind TEXT NOT NULL,
 data_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 deleted_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 history_expires_at INTEGER,
 UNIQUE(id,user_id)
);
CREATE TABLE tasks (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 kind TEXT NOT NULL,
 data_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 deleted_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 history_expires_at INTEGER, tab_closed_at INTEGER,
 UNIQUE(id,user_id)
);
CREATE TABLE note_drafts (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 data_json TEXT NOT NULL CHECK(json_valid(data_json)),
 version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(id,user_id) REFERENCES tasks(id,user_id) ON DELETE CASCADE
);
CREATE TABLE workspace_state (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 active_task_id TEXT,
 version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(active_task_id,user_id) REFERENCES tasks(id,user_id)
);
CREATE TABLE asset_groups (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 group_type TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','deleting','cleanup_failed','deleted')),
 retention_policy_version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1,
 expires_at INTEGER NOT NULL, cleanup_claim TEXT, cleanup_lease_until INTEGER NOT NULL DEFAULT 0, cleanup_attempts INTEGER NOT NULL DEFAULT 0, cleanup_error TEXT, deleted_at INTEGER, deleted_bytes INTEGER NOT NULL DEFAULT 0, cleanup_requested_at INTEGER,
 UNIQUE(id,user_id)
);
CREATE TABLE assets (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 asset_group_id TEXT NOT NULL,
 asset_type TEXT NOT NULL CHECK(asset_type IN ('product_original','reference_original','generated_image','generated_video')),
 object_key TEXT NOT NULL UNIQUE,
 filename TEXT NOT NULL,
 content_type TEXT NOT NULL,
 file_size INTEGER NOT NULL,
 checksum_sha256 TEXT,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','expired','deleting','deleted','failed')),
 upload_token_hash TEXT NOT NULL,
 upload_expires_at INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 deleted_at INTEGER,
 FOREIGN KEY(asset_group_id,user_id) REFERENCES asset_groups(id,user_id),
 UNIQUE(id,user_id)
);
CREATE TABLE provider_model_catalog (
 model_id TEXT PRIMARY KEY,
 display_name TEXT NOT NULL,
 evidence_note TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id),
 version INTEGER NOT NULL DEFAULT 1,
 enabled INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE TABLE prompt_templates (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 active_version_id TEXT,
 revision INTEGER NOT NULL DEFAULT 1,
 last_mutation_id TEXT NOT NULL DEFAULT 'seed',
 updated_at INTEGER NOT NULL
);
CREATE TABLE prompt_versions (
 id TEXT PRIMARY KEY,
 template_id TEXT NOT NULL REFERENCES prompt_templates(id),
 version_number INTEGER NOT NULL,
 body TEXT NOT NULL,
 fragments_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(fragments_json)),
 change_note TEXT NOT NULL,
 created_by TEXT REFERENCES users(id),
 created_at INTEGER NOT NULL,
 published_at INTEGER, overrides_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(overrides_json)),
 UNIQUE(template_id,version_number)
);
CREATE TABLE provider_runs (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider TEXT NOT NULL DEFAULT 'openai',
 model_id TEXT NOT NULL,
 credential_version INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('probe','text','debug')),
 capability TEXT NOT NULL,
 feature TEXT NOT NULL,
 idempotency_key TEXT NOT NULL,
 input_fingerprint TEXT NOT NULL,
 prompt_version_id TEXT,
 prompt_snapshot_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(prompt_snapshot_json)),
 status TEXT NOT NULL CHECK(status IN ('submitted','succeeded','failed','unknown_provider_state','superseded')),
 result_json TEXT,
 error_code TEXT,
 provider_request_id TEXT,
 input_tokens INTEGER,
 output_tokens INTEGER,
 total_tokens INTEGER,
 output_count INTEGER NOT NULL DEFAULT 0,
 latency_ms INTEGER,
 deadline_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 completed_at INTEGER, finalization_id TEXT, creation_task_id TEXT REFERENCES tasks(id), creation_task_version INTEGER, creation_input_json TEXT CHECK(creation_input_json IS NULL OR json_valid(creation_input_json)), creation_mapping_version INTEGER, creation_kind TEXT NOT NULL DEFAULT 'copywriting' CHECK(creation_kind IN ('copywriting','images')), creation_batch_id TEXT REFERENCES image_batches(id), creation_item_id TEXT REFERENCES image_batch_items(id), creation_edit_id TEXT REFERENCES full_note_edits(id), source_asset_id TEXT, charge_cny_micros INTEGER
 CHECK(charge_cny_micros IS NULL OR (typeof(charge_cny_micros)='integer' AND charge_cny_micros>=0)), provider_finished_at INTEGER, tariff_version INTEGER NOT NULL DEFAULT 1, billing_after INTEGER NOT NULL DEFAULT 0, billing_attempts INTEGER NOT NULL DEFAULT 0, billing_request TEXT, charge_basis TEXT CHECK(charge_basis IN ('receipt','tokens')), billing_module TEXT,
 UNIQUE(user_id,idempotency_key)
);
CREATE TABLE image_batches (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),task_id TEXT NOT NULL REFERENCES tasks(id),
 task_version INTEGER NOT NULL,credential_version INTEGER NOT NULL,request_hash TEXT NOT NULL,input_fingerprint TEXT NOT NULL,
 input_json TEXT NOT NULL CHECK(json_valid(input_json)),models_json TEXT NOT NULL CHECK(json_valid(models_json)),
 reserved_calls INTEGER NOT NULL CHECK(reserved_calls BETWEEN 4 AND 12),
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','cancelled','expired')),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,expires_at INTEGER NOT NULL, task_kind TEXT NOT NULL DEFAULT 'images' CHECK(task_kind IN ('images','full-note')), retry_stamp TEXT,
 UNIQUE(user_id,request_hash)
);
CREATE TABLE image_batch_items (
 id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES image_batches(id),user_id TEXT NOT NULL REFERENCES users(id),
 ordinal INTEGER NOT NULL,group_index INTEGER NOT NULL,stage TEXT NOT NULL CHECK(stage IN ('plan','image')),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','succeeded','failed','unknown_provider_state','blocked','cancelled')),
 request_key TEXT NOT NULL,provider_run_id TEXT UNIQUE REFERENCES provider_runs(id),error_code TEXT,
 started_at INTEGER,completed_at INTEGER, claim_id TEXT REFERENCES provider_runs(id) DEFERRABLE INITIALLY DEFERRED, role TEXT CHECK(role IS NULL OR role='copywriting'), is_analysis INTEGER NOT NULL DEFAULT 0 CHECK(is_analysis IN (0,1)), plan_retries INTEGER NOT NULL DEFAULT 0 CHECK(plan_retries BETWEEN 0 AND 1), cached_run_id TEXT, retry_count INTEGER NOT NULL DEFAULT 0, copy_snapshot TEXT,UNIQUE(batch_id,ordinal)
);
CREATE TABLE storage_policies (
 asset_type TEXT PRIMARY KEY CHECK(asset_type IN ('generated_image','generated_video','product_original','reference_original')),
 retention_ms INTEGER NOT NULL CHECK(retention_ms BETWEEN 3600000 AND 2592000000),
 version INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE download_links (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 token_hash TEXT NOT NULL UNIQUE,
 asset_ids_json TEXT NOT NULL CHECK(json_valid(asset_ids_json)),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 max_downloads INTEGER NOT NULL CHECK(max_downloads BETWEEN 1 AND 100),
 download_count INTEGER NOT NULL DEFAULT 0,
 revoked_at INTEGER, shortcut_video_job_id TEXT REFERENCES video_jobs(id) ON DELETE SET NULL, shortcut_data_json TEXT CHECK(shortcut_data_json IS NULL OR json_valid(shortcut_data_json)), copy_run_id TEXT, topic_selection_json TEXT
 CHECK(topic_selection_json IS NULL OR (copy_run_id IS NOT NULL AND json_valid(topic_selection_json) AND json_type(topic_selection_json)='array')), copy_index INTEGER NOT NULL DEFAULT 0 CHECK(copy_index BETWEEN 0 AND 2 AND (copy_index=0 OR copy_run_id IS NOT NULL)), photo_batches TEXT NOT NULL DEFAULT '{}',
 CHECK(download_count BETWEEN 0 AND max_downloads)
);
CREATE TABLE video_jobs (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 session_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('probe','live')),
 task_id TEXT,
 task_version INTEGER,
 source_asset_id TEXT NOT NULL,
 model_id TEXT NOT NULL,
 credential_version INTEGER NOT NULL,
 mapping_version INTEGER,
 request_hash TEXT NOT NULL,
 input_fingerprint TEXT NOT NULL,
 input_json TEXT NOT NULL CHECK(json_valid(input_json)),
 prompt_version_id TEXT,
 prompt_snapshot_json TEXT NOT NULL CHECK(json_valid(prompt_snapshot_json)),
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','submitting','polling','saving','succeeded','failed','unknown_provider_state','cancelled','superseded')),
 provider_id TEXT,
 provider_request_id TEXT,
 provider_state TEXT,
 progress INTEGER NOT NULL DEFAULT 0,
 usage_json TEXT NOT NULL DEFAULT '{"inputTokens":null,"outputTokens":null,"totalTokens":null}',
 lease_token TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0,
 next_poll_at INTEGER NOT NULL DEFAULT 0,
 query_attempts INTEGER NOT NULL DEFAULT 0,
 content_attempts INTEGER NOT NULL DEFAULT 0,
 dispatched_at INTEGER,
 error_code TEXT,
 output_asset_id TEXT,
 output_json TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 deadline_at INTEGER NOT NULL,
 completed_at INTEGER, batch_id TEXT, output_index INTEGER NOT NULL DEFAULT 0,
 UNIQUE(user_id,request_hash)
);
CREATE TABLE media_jobs (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 session_id TEXT NOT NULL,
 video_job_id TEXT NOT NULL REFERENCES video_jobs(id),
 source_asset_id TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 pair_id TEXT NOT NULL,
 group_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','succeeded','failed','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL DEFAULT 0,
 error_code TEXT,
 result_json TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 deadline_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL, admin_retry_user_id TEXT, admin_retry_session_id TEXT, cover_json TEXT CHECK(cover_json IS NULL OR json_valid(cover_json)), export_number INTEGER CHECK(export_number > 0),
 UNIQUE(user_id,video_job_id),
 UNIQUE(user_id,request_hash)
);
CREATE TABLE media_cleanup_groups (
 group_id TEXT PRIMARY KEY,
 next_attempt_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE motion_jobs (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 session_id TEXT NOT NULL,
 video_job_id TEXT NOT NULL REFERENCES video_jobs(id),
 source_asset_id TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 pair_id TEXT NOT NULL,
 group_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','succeeded','failed','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL DEFAULT 0,
 error_code TEXT,
 result_json TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 deadline_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL, admin_retry_user_id TEXT, admin_retry_session_id TEXT, cover_json TEXT CHECK(cover_json IS NULL OR json_valid(cover_json)),
 UNIQUE(user_id,video_job_id),
 UNIQUE(user_id,request_hash)
);
CREATE TABLE "provider_models" (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider TEXT NOT NULL DEFAULT 'openai' CHECK(provider='openai'),model_id TEXT NOT NULL,display_name TEXT NOT NULL,credential_version INTEGER NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('api','catalog','manual')),capabilities_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(capabilities_json)),available INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(user_id,credential_version,model_id)
);
CREATE TABLE provider_mapping_revisions (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK(purpose IN ('text','vision','image_generation','image_edit','video')),
 version INTEGER NOT NULL CHECK(version>0), mutation_id TEXT,PRIMARY KEY(user_id,purpose)
);
CREATE TABLE storage_bulk_previews (
 id TEXT PRIMARY KEY,
 admin_user_id TEXT NOT NULL REFERENCES users(id),
 asset_type TEXT NOT NULL CHECK(asset_type IN ('generated_image','generated_video','product_original','reference_original')),
 retention_ms INTEGER NOT NULL CHECK(retention_ms BETWEEN 3600000 AND 2592000000),
 user_id TEXT REFERENCES users(id),
 status TEXT NOT NULL DEFAULT 'preview' CHECK(status IN ('preview','applied')),
 summary_json TEXT NOT NULL CHECK(json_valid(summary_json)),
 result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
 claim_token TEXT,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 applied_at INTEGER
);
CREATE TABLE storage_bulk_preview_groups (
 preview_id TEXT NOT NULL REFERENCES storage_bulk_previews(id) ON DELETE CASCADE,
 group_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 group_version INTEGER NOT NULL,
 group_created_at INTEGER NOT NULL,
 group_expires_at INTEGER NOT NULL,
 target_expires_at INTEGER NOT NULL,
 assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
 file_count INTEGER NOT NULL,
 file_bytes INTEGER NOT NULL,
 applied INTEGER NOT NULL DEFAULT 0 CHECK(applied IN (0,1)),
 PRIMARY KEY(preview_id,group_id)
);
CREATE TABLE request_logs (
 id TEXT PRIMARY KEY,
 method TEXT NOT NULL,
 route TEXT NOT NULL,
 status INTEGER NOT NULL,
 duration_ms INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
, navigation_sample TEXT);
CREATE TABLE photosync_receivers (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 auth_version INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1,
 media_job_id TEXT REFERENCES media_jobs(id) ON DELETE SET NULL
);
CREATE TABLE download_link_items (
 link_id TEXT NOT NULL REFERENCES download_links(id) ON DELETE CASCADE,
 asset_id TEXT NOT NULL REFERENCES assets(id),
 download_count INTEGER NOT NULL DEFAULT 0 CHECK(download_count BETWEEN 0 AND 3),
 saved_at INTEGER,
 PRIMARY KEY(link_id,asset_id)
);
CREATE TABLE xhs_categories (name TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL);
CREATE TABLE xhs_notes (
  id TEXT PRIMARY KEY, external_note_id TEXT, title TEXT, description TEXT, cover_url TEXT,
  note_url TEXT NOT NULL, author_name TEXT, author_avatar_url TEXT, author_profile_url TEXT,
  fans_raw TEXT, fans_value REAL, fans_precision TEXT NOT NULL DEFAULT 'unknown', public_time TEXT,
  raw_payload_json TEXT NOT NULL DEFAULT '{}', sample INTEGER NOT NULL DEFAULT 0,
  first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE xhs_rank_snapshots (
  id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES xhs_notes(id), rank_date TEXT NOT NULL, category TEXT NOT NULL,
  rank_position INTEGER, metrics_json TEXT NOT NULL, source_sync_job_id TEXT, captured_at INTEGER NOT NULL,
  sample INTEGER NOT NULL DEFAULT 0, note_payload_json TEXT NOT NULL DEFAULT '{}', UNIQUE(note_id, rank_date, category)
);
CREATE TABLE xhs_sync_jobs (
  id TEXT PRIMARY KEY, job_type TEXT NOT NULL, rank_date TEXT NOT NULL, category TEXT NOT NULL,
  status TEXT NOT NULL, attempt_count INTEGER NOT NULL DEFAULT 0, request_id TEXT NOT NULL,
  started_at INTEGER, finished_at INTEGER, result_count INTEGER, error_code TEXT, error_message_safe TEXT,
  sample INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, received_count INTEGER NOT NULL DEFAULT 0, rejected_count INTEGER NOT NULL DEFAULT 0, duplicate_count INTEGER NOT NULL DEFAULT 0, retryable INTEGER NOT NULL DEFAULT 0, next_retry_at INTEGER, auto_managed INTEGER NOT NULL DEFAULT 0,
  UNIQUE(job_type,rank_date,category)
);
CREATE TABLE xhs_comment_jobs (
  id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES xhs_notes(id), rank_date TEXT NOT NULL,
  opus_id TEXT, provider_task_id TEXT, requested_count INTEGER NOT NULL, status TEXT NOT NULL,
  visible_after_time INTEGER, submitted_at INTEGER, next_poll_at INTEGER, completed_at INTEGER,
  received_count INTEGER NOT NULL DEFAULT 0, error_code TEXT, error_message_safe TEXT,
  sample INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, business_date TEXT, submit_attempts INTEGER NOT NULL DEFAULT 0, poll_attempts INTEGER NOT NULL DEFAULT 0, poll_failures INTEGER NOT NULL DEFAULT 0, request_id TEXT, lease_until INTEGER, started_at INTEGER, provider_status TEXT, provider_received INTEGER NOT NULL DEFAULT 0, rejected_count INTEGER NOT NULL DEFAULT 0, duplicate_count INTEGER NOT NULL DEFAULT 0, priority_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(note_id, rank_date)
);
CREATE TABLE xhs_comments (
  id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES xhs_notes(id), external_comment_id TEXT NOT NULL,
  content TEXT NOT NULL, source_created_at TEXT, like_count INTEGER, reply_count INTEGER,
  comment_task_id TEXT REFERENCES xhs_comment_jobs(id), fetched_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(note_id,external_comment_id)
);
CREATE TABLE xhs_saved_notes (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, note_id TEXT NOT NULL REFERENCES xhs_notes(id),
  folder_name TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(user_id,note_id)
);
CREATE TABLE xhs_product_candidates (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, product_name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '',
  keywords_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL CHECK(status IN ('researching','sourcing','validated','abandoned')),
  price_range TEXT NOT NULL DEFAULT '', supplier_notes TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  analysis_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE xhs_candidate_notes (
  candidate_id TEXT NOT NULL REFERENCES xhs_product_candidates(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL REFERENCES xhs_notes(id), PRIMARY KEY(candidate_id,note_id)
);
CREATE TABLE xhs_api_usage (
  id TEXT PRIMARY KEY, called_at INTEGER NOT NULL, interface_type TEXT NOT NULL, target TEXT,
  status TEXT NOT NULL, duration_ms INTEGER, estimated_units REAL, provider_status TEXT
, business_date TEXT, request_id TEXT, sync_job_id TEXT, comment_job_id TEXT);
CREATE TABLE xhs_raw_responses (
  id TEXT PRIMARY KEY, sync_job_id TEXT NOT NULL REFERENCES xhs_sync_jobs(id),
  rank_date TEXT NOT NULL, category TEXT NOT NULL, payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE xhs_sync_runs (
  id TEXT PRIMARY KEY, business_date TEXT NOT NULL, rank_date TEXT NOT NULL, phase TEXT NOT NULL,
  status TEXT NOT NULL, planned_count INTEGER NOT NULL DEFAULT 0, enqueued_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(business_date,phase)
);
CREATE TABLE xhs_sync_outbox (
  id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES xhs_sync_jobs(id), expected_attempt INTEGER NOT NULL,
  state TEXT NOT NULL, lease_until INTEGER, sent_at INTEGER, last_error TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(job_id,expected_attempt)
);
CREATE TABLE xhs_sync_circuits (
  business_date TEXT PRIMARY KEY, error_code TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE xhs_sync_alerts (
  id TEXT PRIMARY KEY, business_date TEXT NOT NULL, job_id TEXT, error_code TEXT NOT NULL,
  message_safe TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(business_date,error_code)
);
CREATE TABLE xhs_sync_commits (
  request_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, allowed INTEGER NOT NULL CHECK(allowed=1)
);
CREATE TABLE xhs_comment_outbox (
 id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES xhs_comment_jobs(id), operation TEXT NOT NULL CHECK(operation IN ('submit','poll')),
 sequence INTEGER NOT NULL, state TEXT NOT NULL, lease_until INTEGER, sent_at INTEGER, last_error TEXT,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(job_id,operation,sequence)
);
CREATE TABLE xhs_comment_job_comments (
 job_id TEXT NOT NULL REFERENCES xhs_comment_jobs(id), comment_id TEXT NOT NULL REFERENCES xhs_comments(id), PRIMARY KEY(job_id,comment_id)
);
CREATE TABLE xhs_comment_commits (request_id TEXT PRIMARY KEY,job_id TEXT NOT NULL,allowed INTEGER NOT NULL CHECK(allowed=1));
CREATE TABLE xhs_product_imports (candidate_id TEXT PRIMARY KEY REFERENCES xhs_product_candidates(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, product_id TEXT NOT NULL UNIQUE REFERENCES products(id), created_at INTEGER NOT NULL);
CREATE TABLE xhs_local_clock (delivery_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE xhs_data_imports (id TEXT PRIMARY KEY, imported_at INTEGER NOT NULL, counts_json TEXT NOT NULL);
CREATE TABLE photo_wash_batches (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_key TEXT NOT NULL,
 request_json TEXT NOT NULL,
 settings_json TEXT NOT NULL,
 items_json TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','running','done')),
 version INTEGER NOT NULL DEFAULT 1,
 lease_token TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 UNIQUE(user_id,request_key)
);
CREATE TABLE image_provenance_reports (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 asset_id TEXT NOT NULL,
 request_key TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 source_sha256 TEXT NOT NULL,
 filename TEXT NOT NULL,
 content_type TEXT NOT NULL,
 local_json TEXT NOT NULL,
 openai_json TEXT NOT NULL DEFAULT '{"status":"not_run"}',
 google_json TEXT NOT NULL DEFAULT '{"status":"not_run"}',
 manual_json TEXT NOT NULL DEFAULT '{"status":"not_checked","result":null}',
 version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 UNIQUE(user_id,request_key),
 FOREIGN KEY(asset_id,user_id) REFERENCES assets(id,user_id)
);
CREATE TABLE notifications (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 source TEXT NOT NULL CHECK(source IN ('provider','batch','edit','video','media','motion','wash')),
 source_id TEXT NOT NULL,
 category TEXT NOT NULL CHECK(category IN ('images','copywriting','full-note','edit','live','media','motion','wash')),
 outcome TEXT NOT NULL CHECK(outcome IN ('succeeded','failed','unknown_provider_state')),
 task_id TEXT,
 video_id TEXT,
 occurred_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 read_at INTEGER,
 expires_at INTEGER NOT NULL,
 UNIQUE(user_id,source,source_id,outcome,occurred_at)
);
CREATE TABLE "full_note_edits" (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),work_id TEXT NOT NULL REFERENCES works(id),
 task_id TEXT NOT NULL REFERENCES tasks(id),task_version INTEGER NOT NULL,
 target TEXT NOT NULL CHECK(target IN ('title','body','topics','image')),slot INTEGER,
 target_path TEXT NOT NULL,revision_path TEXT NOT NULL,target_revision INTEGER NOT NULL,
 credential_version INTEGER NOT NULL,model_id TEXT NOT NULL,mapping_version INTEGER NOT NULL,
 request_hash TEXT NOT NULL,input_fingerprint TEXT NOT NULL,input_json TEXT NOT NULL CHECK(json_valid(input_json)),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','succeeded','failed','unknown_provider_state','cancelled')),
 claim_id TEXT REFERENCES provider_runs(id) DEFERRABLE INITIALLY DEFERRED,provider_run_id TEXT UNIQUE REFERENCES provider_runs(id),
 error_code TEXT,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,started_at INTEGER,completed_at INTEGER,applied_at INTEGER,
 UNIQUE(user_id,request_hash),CHECK((target='image' AND slot BETWEEN 0 AND 9) OR (target!='image' AND slot IS NULL))
);
CREATE TABLE inspiration_categories (
 id TEXT PRIMARY KEY,name TEXT NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),version INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL
);
CREATE TABLE inspiration_templates (
 id TEXT PRIMARY KEY,name TEXT NOT NULL,platform TEXT NOT NULL CHECK(platform IN ('xiaohongshu','instagram','pinterest')),category_id TEXT REFERENCES inspiration_categories(id),tags_json TEXT NOT NULL DEFAULT '[]',source_asset_ids_json TEXT NOT NULL DEFAULT '[]',media_json TEXT NOT NULL DEFAULT '[]',featured INTEGER NOT NULL DEFAULT 0,sort_order INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','deleted')),title TEXT NOT NULL DEFAULT '',body TEXT NOT NULL DEFAULT '',topics_json TEXT NOT NULL DEFAULT '[]',source_url TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL
);
CREATE TABLE inspiration_user_state (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,origin TEXT NOT NULL CHECK(origin IN ('public','personal')),template_id TEXT NOT NULL,favorite INTEGER,viewed_at INTEGER,updated_at INTEGER NOT NULL, favorite_at INTEGER,PRIMARY KEY(user_id,origin,template_id)
);
CREATE TABLE inspiration_template_media (
 object_key TEXT PRIMARY KEY,template_id TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('staging','active','cleanup')),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,cleanup_error TEXT
);
CREATE TABLE inspiration_template_uses (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,request_key TEXT NOT NULL,fingerprint TEXT NOT NULL,origin TEXT NOT NULL,template_id TEXT NOT NULL,task_id TEXT NOT NULL UNIQUE,source_id TEXT NOT NULL,claim TEXT,status TEXT NOT NULL DEFAULT 'copying' CHECK(status IN ('copying','ready','failed')),lease_until INTEGER NOT NULL DEFAULT 0,asset_ids_json TEXT NOT NULL DEFAULT '[]',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,request_key)
);
CREATE TABLE copywriting_style_profiles (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 samples_json TEXT NOT NULL CHECK(json_valid(samples_json) AND json_type(samples_json)='array'),
 version INTEGER NOT NULL CHECK(version>=1),
 updated_at INTEGER NOT NULL
);
CREATE TABLE xhs_hotspot_sync (
  day TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK(state IN ('ready','fetching','complete','failed')),
  next_page INTEGER NOT NULL DEFAULT 1,
  pages INTEGER NOT NULL DEFAULT 0,
  supplier_total INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  error_code TEXT
);
CREATE TABLE xhs_hotspot_entries (
  day TEXT NOT NULL REFERENCES xhs_hotspot_sync(day) ON DELETE CASCADE,
  hot_id TEXT NOT NULL,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  heat INTEGER,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  PRIMARY KEY(day,hot_id)
);
CREATE TABLE xhs_hotspot_work_receipts (
 hot_id TEXT NOT NULL, sort TEXT NOT NULL, page INTEGER NOT NULL,
 outcome TEXT NOT NULL, checked_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 PRIMARY KEY(hot_id,sort,page)
);
CREATE TABLE xhs_hotspot_work_pages (
 day TEXT NOT NULL, hot_id TEXT NOT NULL, sort TEXT NOT NULL, page INTEGER NOT NULL,
 result_json TEXT NOT NULL, fetched_at INTEGER NOT NULL,
 PRIMARY KEY(day,hot_id,sort,page)
);
CREATE TABLE redfox_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), schedules_json TEXT NOT NULL,
 ciphertext TEXT, iv TEXT, key_version INTEGER, version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE invite_redemptions (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 invite_id TEXT NOT NULL REFERENCES invite_codes(id) ON DELETE CASCADE,
 redeemed_at INTEGER NOT NULL
);
CREATE TABLE point_card_batches (
 id TEXT PRIMARY KEY,
 admin_id TEXT NOT NULL REFERENCES users(id),
 request_key TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000),
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 50),
 expires_at INTEGER,
 created_at INTEGER NOT NULL, issued_env TEXT CHECK(issued_env IN ('local','staging','production')),
 UNIQUE(admin_id,request_key)
);
CREATE TABLE point_cards (
 id TEXT PRIMARY KEY,
 batch_id TEXT NOT NULL REFERENCES point_card_batches(id),
 ordinal INTEGER NOT NULL,
 code_hash TEXT NOT NULL UNIQUE,
 last4 TEXT NOT NULL,
 revoked_at INTEGER,
 UNIQUE(batch_id,ordinal)
);
CREATE TABLE point_ledger (
 id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('gift','adjust','redeem','spend','refund','expire')),
 delta INTEGER NOT NULL CHECK(delta!=0 AND delta BETWEEN -1000000 AND 1000000),
 operation_key TEXT NOT NULL UNIQUE,actor_id TEXT REFERENCES users(id),card_id TEXT UNIQUE REFERENCES point_cards(id),
 note TEXT NOT NULL,grant_until INTEGER,created_at INTEGER NOT NULL
);
CREATE TABLE point_consumptions (
 debit_id INTEGER NOT NULL REFERENCES point_ledger(id),credit_id INTEGER NOT NULL REFERENCES point_ledger(id),
 amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(debit_id,credit_id)
);
CREATE TABLE point_cost_rules (
 action TEXT PRIMARY KEY,amount INTEGER NOT NULL DEFAULT 0 CHECK(amount BETWEEN 0 AND 1000000),version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE point_requests (
 operation_key TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),action TEXT NOT NULL,
 amount INTEGER NOT NULL,token TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('reserved','succeeded','failed')),created_at INTEGER NOT NULL
);
CREATE TABLE inspiration_imports (
 post_id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 note_id TEXT,
 entry TEXT NOT NULL CHECK(entry IN ('creation','capture')),
 is_public INTEGER NOT NULL DEFAULT 0 CHECK(is_public=0),
 FOREIGN KEY(post_id,user_id) REFERENCES inspiration_posts(id,user_id) ON DELETE CASCADE
);
CREATE TABLE inspiration_reviews (
 note_id TEXT PRIMARY KEY,
 decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
 template_id TEXT UNIQUE REFERENCES inspiration_templates(id),
 reviewed_by TEXT NOT NULL REFERENCES users(id),
 reviewed_at INTEGER NOT NULL,
 CHECK((decision='approved')=(template_id IS NOT NULL))
);
CREATE TABLE "provider_model_mappings" (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK(purpose IN ('text','vision','image_generation','image_edit','video')),
 model_id TEXT NOT NULL,
 credential_version INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 direct_use INTEGER NOT NULL DEFAULT 0 CHECK(direct_use IN (0,1)),
 priority INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(user_id,purpose,credential_version,model_id)
);
CREATE TABLE provider_model_registry(
 model_id TEXT PRIMARY KEY,
 display_name TEXT NOT NULL,
 discovered_at INTEGER NOT NULL,
 override_json TEXT CHECK (override_json IS NULL OR json_valid(override_json))
);
CREATE TABLE login_devices (
 event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 fingerprint TEXT NOT NULL, ip TEXT, location TEXT, browser TEXT NOT NULL, os TEXT NOT NULL, device TEXT NOT NULL,
 created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, risk TEXT, expires_at INTEGER NOT NULL
);
CREATE TABLE account_alerts (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, topic TEXT NOT NULL,
 message TEXT NOT NULL, dedup TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER, expires_at INTEGER NOT NULL, audience TEXT NOT NULL DEFAULT 'none' CHECK(audience IN ('none','personal','admin')), mail_status TEXT CHECK(mail_status IN ('sending','accepted','unknown','simulated','skipped')), mail_at INTEGER,
 UNIQUE(user_id,dedup)
);
CREATE TABLE admin_confirmations (
 id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, session_id TEXT NOT NULL, signature TEXT NOT NULL,
 created_at INTEGER NOT NULL, used_at INTEGER, expires_at INTEGER NOT NULL
);
CREATE TABLE admin_changes (
 id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, operation TEXT NOT NULL, target TEXT, status INTEGER,
 summary TEXT NOT NULL, device_event TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE usage_alert_policy (
 id INTEGER PRIMARY KEY CHECK(id=1), threshold INTEGER NOT NULL, global_fen INTEGER NOT NULL, user_fen INTEGER NOT NULL,
 rates TEXT NOT NULL, version INTEGER NOT NULL
);
CREATE TABLE product_presets (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 presets_json TEXT NOT NULL CHECK(json_valid(presets_json)),
 version INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL
);
CREATE TABLE note_hd_receipts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL,
  post_id TEXT NOT NULL UNIQUE,
  operation TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK(state IN ('requesting','saving','ready','retry_files','blocked')),
  amount INTEGER NOT NULL CHECK(amount>=0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  payload TEXT,
  error_code TEXT, shared_hit INTEGER NOT NULL DEFAULT 0, transfer_trace TEXT, transfer_due INTEGER, transfer_lease INTEGER NOT NULL DEFAULT 0, transfer_attempts INTEGER NOT NULL DEFAULT 0, transfer_total INTEGER NOT NULL DEFAULT 0, transfer_done INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id,note_id)
);
CREATE TABLE note_hd_aliases (
  user_id TEXT NOT NULL, link_hash TEXT NOT NULL, note_id TEXT NOT NULL,
  PRIMARY KEY(user_id,link_hash),
  FOREIGN KEY(user_id,note_id) REFERENCES note_hd_receipts(user_id,note_id) ON DELETE CASCADE
);
CREATE TABLE "daily_safety_limits" (
 metric TEXT PRIMARY KEY,
 global_limit INTEGER NOT NULL,
 user_limit INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, global_mode TEXT NOT NULL DEFAULT 'custom' CHECK(global_mode IN ('custom','paused','unlimited')), user_mode TEXT NOT NULL DEFAULT 'custom' CHECK(user_mode IN ('custom','paused','unlimited')),
 CHECK(typeof(global_limit)='integer' AND global_limit BETWEEN 0 AND CASE metric WHEN 'output_tokens' THEN 9007199254740991 ELSE 1000000000 END),
 CHECK(typeof(user_limit)='integer' AND user_limit BETWEEN 0 AND CASE metric WHEN 'output_tokens' THEN 9007199254740991 ELSE 1000000000 END)
);
CREATE TABLE "daily_safety_usage" (
 operation TEXT NOT NULL,metric TEXT NOT NULL REFERENCES "daily_safety_limits"(metric),
 day TEXT NOT NULL,subject TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),created_at INTEGER NOT NULL,
 PRIMARY KEY(operation,metric)
);
CREATE TABLE hot_titles (
 id TEXT PRIMARY KEY, title TEXT NOT NULL UNIQUE CHECK(length(title) BETWEEN 1 AND 120),
 category_id TEXT NOT NULL REFERENCES inspiration_categories(id), published INTEGER NOT NULL DEFAULT 1 CHECK(published IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE hot_title_favorites (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title_id TEXT NOT NULL REFERENCES hot_titles(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL, PRIMARY KEY(user_id,title_id)
);
CREATE TABLE template_maintainers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at INTEGER NOT NULL
);
CREATE TABLE login_email_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auth_version INTEGER NOT NULL,
  device_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  delivered INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE(user_id,device_hash)
);
CREATE TABLE mfa_enrollments (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  auth_version INTEGER NOT NULL,
  ciphertext TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE title_variant_edits (
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 titles_json TEXT NOT NULL CHECK(json_valid(titles_json)),
 version INTEGER NOT NULL
);
CREATE TABLE title_variant_favorites (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title TEXT NOT NULL, category_id TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(user_id,title)
);
CREATE TABLE studio_announcements (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 body TEXT NOT NULL,
 category TEXT NOT NULL CHECK(category IN ('notice','update','guide')),
 pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)),
 published_at INTEGER,
 updated_at INTEGER NOT NULL,
 updated_by TEXT NOT NULL REFERENCES users(id),
 version INTEGER NOT NULL DEFAULT 1
, placement TEXT NOT NULL DEFAULT 'inline' CHECK(placement IN ('inline','both','only')), details TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details)), cover_key TEXT);
CREATE TABLE model_tariffs (
 version INTEGER PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 fx INTEGER NOT NULL CHECK(fx BETWEEN 1 AND 1000000),
 per_yuan INTEGER NOT NULL CHECK(per_yuan BETWEEN 1 AND 1000000),
 openai INTEGER NOT NULL DEFAULT 10000 CHECK(openai BETWEEN 1 AND 1000000),
 max_points INTEGER NOT NULL CHECK(max_points BETWEEN 1 AND 1000000),
 created_at INTEGER NOT NULL
);
CREATE TABLE model_billing_health(id INTEGER PRIMARY KEY,stage TEXT NOT NULL,updated_at INTEGER NOT NULL);
CREATE TABLE model_holds(
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id),user_id TEXT NOT NULL REFERENCES users(id),
 amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000),discount INTEGER NOT NULL CHECK(discount BETWEEN 1 AND 100),
 state TEXT NOT NULL CHECK(state IN ('held','released','charged')),paid INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,closed_at INTEGER
, discount_divisor INTEGER NOT NULL DEFAULT 1 CHECK(discount_divisor IN (1,3)), list_amount INTEGER CHECK(list_amount>=amount), copy_count INTEGER NOT NULL DEFAULT 1 CHECK(copy_count IN (1,2,3)), copy_unit_micros INTEGER CHECK(copy_unit_micros>0), recovery_id TEXT, settlement_basis TEXT CHECK(settlement_basis IN ('awaiting','catalog','receipt')), reserved_cost_micros INTEGER CHECK(reserved_cost_micros>=0), fixed_copy INTEGER NOT NULL DEFAULT 0 CHECK(fixed_copy IN (0,1)));
CREATE TABLE store_policy(id INTEGER PRIMARY KEY,version INTEGER NOT NULL,standard INTEGER NOT NULL,premium INTEGER NOT NULL,
 estimates TEXT NOT NULL CHECK(json_valid(estimates)),instructions TEXT NOT NULL, premium_divisor INTEGER NOT NULL DEFAULT 1 CHECK(premium_divisor IN (1,3)), plus INTEGER NOT NULL DEFAULT 75 CHECK(plus BETWEEN 1 AND 100));
CREATE TABLE point_packages(id TEXT PRIMARY KEY,name TEXT NOT NULL,fen INTEGER NOT NULL,points INTEGER NOT NULL,active INTEGER NOT NULL,version INTEGER NOT NULL);
CREATE TABLE point_orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),package_id TEXT NOT NULL REFERENCES point_packages(id),
 name TEXT NOT NULL,fen INTEGER NOT NULL,points INTEGER NOT NULL,state TEXT NOT NULL CHECK(state IN ('open','paid','cancelled')),
 created_at INTEGER NOT NULL,paid_at INTEGER,operator TEXT,reference TEXT UNIQUE);
CREATE TABLE platform_release(id INTEGER PRIMARY KEY,enabled INTEGER NOT NULL,owner TEXT,created_at INTEGER NOT NULL);
CREATE TABLE platform_routes(id INTEGER PRIMARY KEY,release_id INTEGER NOT NULL REFERENCES platform_release(id),
 owner TEXT NOT NULL,credential_id TEXT NOT NULL,original_version INTEGER NOT NULL,provider TEXT NOT NULL,
 choices TEXT NOT NULL CHECK(json_valid(choices)),UNIQUE(release_id,credential_id));
CREATE TABLE operating_entries(
 id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('income','expense')),
 fen INTEGER NOT NULL CHECK(fen>0),booked_at INTEGER NOT NULL,description TEXT NOT NULL,
 reference TEXT UNIQUE NOT NULL,actor TEXT NOT NULL,created_at INTEGER NOT NULL,
 voided_by TEXT,voided_at INTEGER
);
CREATE TABLE commerce_storage (
  id INTEGER PRIMARY KEY CHECK(id=1),
  instance TEXT NOT NULL,
  imported_at INTEGER,
  imported_rows INTEGER
);
CREATE TABLE commerce_projects (id TEXT PRIMARY KEY,owner TEXT NOT NULL,doc TEXT,updated INTEGER);
CREATE TABLE commerce_catalog (id TEXT PRIMARY KEY,owner TEXT NOT NULL,doc TEXT);
CREATE TABLE commerce_assets (file TEXT PRIMARY KEY,owner TEXT NOT NULL);
CREATE TABLE commerce_runs (id TEXT PRIMARY KEY,owner TEXT NOT NULL,project TEXT,revision INTEGER,doc TEXT, UNIQUE(project,revision));
CREATE TABLE commerce_snapshots (id TEXT PRIMARY KEY,owner TEXT NOT NULL,doc TEXT);
CREATE TABLE commerce_brands(id TEXT PRIMARY KEY,owner TEXT NOT NULL,doc TEXT);
CREATE TABLE commerce_boards(id TEXT PRIMARY KEY,owner TEXT NOT NULL,doc TEXT,updated INTEGER);
CREATE TABLE commerce_edits(key TEXT PRIMARY KEY,owner TEXT NOT NULL,model TEXT,status TEXT,file TEXT,request TEXT,usage TEXT,created INTEGER);
CREATE TABLE commerce_outputs(board TEXT,target TEXT,spec TEXT,job TEXT,PRIMARY KEY(board,target,spec));
CREATE TABLE commerce_replies(job TEXT PRIMARY KEY,text TEXT,profile TEXT);
CREATE TABLE commerce_pipelines(board TEXT PRIMARY KEY,owner TEXT NOT NULL,status TEXT,progress INTEGER,total INTEGER,detail TEXT);
CREATE TABLE commerce_playbooks(id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT, title TEXT, category TEXT, body TEXT, cover TEXT, shared INTEGER, created INTEGER, uses INTEGER);
CREATE TABLE commerce_curation(item TEXT PRIMARY KEY,featured INTEGER,audience TEXT);
CREATE TABLE commerce_lineage(item TEXT PRIMARY KEY,source TEXT);
CREATE TABLE commerce_bookmarks(owner TEXT NOT NULL, item TEXT, PRIMARY KEY(owner,item));
CREATE TABLE commerce_cloud_steps ( owner TEXT NOT NULL, project TEXT, action TEXT, cache_key TEXT PRIMARY KEY, model TEXT, original_run TEXT, status TEXT, provider_id TEXT, usage_json TEXT, created INTEGER, updated INTEGER, issue TEXT );
CREATE TABLE commerce_cloud_profiles (project TEXT PRIMARY KEY, profile TEXT NOT NULL);
CREATE TABLE commerce_video_steps( key TEXT PRIMARY KEY,owner TEXT NOT NULL,project TEXT,run TEXT,shot INTEGER,model TEXT,seconds INTEGER, status TEXT,task TEXT,profile TEXT,created INTEGER,amount REAL,currency TEXT);
CREATE TABLE commerce_scripts(key TEXT PRIMARY KEY,owner TEXT NOT NULL,project TEXT,model TEXT,status TEXT,created INTEGER,result TEXT,request TEXT,usage TEXT);
CREATE TABLE commerce_recipes(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT,category TEXT,steps TEXT,cover TEXT,shared INTEGER,created INTEGER,uses INTEGER);
CREATE TABLE commerce_likes(owner TEXT NOT NULL,item TEXT,PRIMARY KEY(owner,item));
CREATE TABLE commerce_batches (owner TEXT NOT NULL, token TEXT, digest TEXT, doc TEXT, PRIMARY KEY(owner,token));
CREATE TABLE studio_jobs (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('capture','images','full-note','single','copywriting','variants','live','wash','vision','commerce')),
 task_id TEXT, request_key TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
 result_id TEXT, state TEXT NOT NULL DEFAULT 'queued',
 label TEXT NOT NULL DEFAULT '等待调度', error TEXT,
 total INTEGER NOT NULL DEFAULT 1, done INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
 claim TEXT, lease_until INTEGER NOT NULL DEFAULT 0, dispatch_at INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 stop_requested INTEGER NOT NULL DEFAULT 0,
 dispatch_ref TEXT, response_json TEXT, prompt_pins TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(prompt_pins)), copy_snapshot TEXT,
 UNIQUE(user_id,request_key)
);
CREATE TABLE studio_job_notes (
 job_id TEXT NOT NULL REFERENCES studio_jobs(id) ON DELETE CASCADE,
 ordinal INTEGER NOT NULL, url TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting',
 name TEXT, post_id TEXT, next_image INTEGER NOT NULL DEFAULT 0, error TEXT,
 charged INTEGER NOT NULL DEFAULT 0, cached INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(job_id,ordinal)
);
CREATE TABLE supplier_log (
 binding TEXT NOT NULL, revision INTEGER NOT NULL, external TEXT NOT NULL,
 event TEXT NOT NULL, data TEXT NOT NULL, recorded_at INTEGER NOT NULL,
 PRIMARY KEY(binding,revision,external,event)
);
CREATE TABLE supplier_sync (
 binding TEXT NOT NULL, revision INTEGER NOT NULL, lease INTEGER NOT NULL DEFAULT 0,
 page INTEGER NOT NULL DEFAULT 1, mode TEXT, checked INTEGER, sampled INTEGER,
 issue TEXT, PRIMARY KEY(binding,revision)
);
CREATE TABLE supplier_samples (
 binding TEXT NOT NULL, revision INTEGER NOT NULL, provider TEXT NOT NULL, sampled INTEGER NOT NULL,
 balance INTEGER, used INTEGER, source TEXT NOT NULL, PRIMARY KEY(binding,revision,sampled)
);
CREATE TABLE billing_triage (
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 reason TEXT NOT NULL, admin TEXT NOT NULL, reviewed INTEGER NOT NULL, note TEXT NOT NULL
);
CREATE TABLE billing_evidence (
 run_id TEXT PRIMARY KEY, provider TEXT NOT NULL, external TEXT NOT NULL,
 booked_at INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))
);
CREATE TABLE model_call_attempts (
  run_id TEXT NOT NULL REFERENCES provider_runs(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL CHECK(attempt > 0),
  operation TEXT NOT NULL,
  reason TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  estimate_micros INTEGER,
  requested_images INTEGER,
  returned_images INTEGER,
  requested_size TEXT,
  returned_size TEXT,
  quality TEXT,
  started_at INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('dispatching','aborted','network','timeout','http')),
  http_status INTEGER,
  responded_at INTEGER, text_mode TEXT, first_text_at INTEGER, last_data_at INTEGER, text_end_at INTEGER, transport_issue TEXT,
  PRIMARY KEY(run_id,attempt)
);
CREATE TABLE image_guard_policy(
 id INTEGER PRIMARY KEY CHECK(id=1),
 revision INTEGER NOT NULL,
 warn INTEGER NOT NULL CHECK(warn BETWEEN 1 AND 100),
 stop INTEGER NOT NULL CHECK(stop=0 OR stop BETWEEN warn AND 100)
);
CREATE TABLE image_guard_state(
 provider TEXT NOT NULL,model TEXT NOT NULL,streak INTEGER NOT NULL,
 paused INTEGER NOT NULL, last_run TEXT NOT NULL, updated INTEGER NOT NULL,
 PRIMARY KEY(provider,model)
);
CREATE TABLE display_previews (
 object_key TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('asset','template')),
 state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','running','ready','skipped','failed')),
 attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 original_bytes INTEGER NOT NULL DEFAULT 0, display_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE resource_warnings (
 kind TEXT NOT NULL, slot INTEGER NOT NULL, observed REAL NOT NULL, threshold REAL NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(slot,kind)
);
CREATE TABLE image_run_trace(
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 plan_response TEXT,
 filtered_source INTEGER NOT NULL DEFAULT 0,
 filtered_duplicate INTEGER NOT NULL DEFAULT 0,
 metadata TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata))
);
CREATE TABLE image_return_alerts(
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL
);
CREATE TABLE image_alert_seen(
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 seen_at INTEGER NOT NULL
);
CREATE TABLE voucher_batches (
 id TEXT PRIMARY KEY, admin_id TEXT NOT NULL REFERENCES users(id), request_key TEXT NOT NULL,
 name TEXT NOT NULL, note TEXT NOT NULL, lines_json TEXT NOT NULL CHECK(json_valid(lines_json)),
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 1000),
 expires_at INTEGER, created_at INTEGER NOT NULL, purpose TEXT NOT NULL DEFAULT 'legacy'
 CHECK(purpose IN ('legacy','shop','offline','gift','welcome','compensation','test')), channel TEXT NOT NULL DEFAULT '', sale_mode TEXT NOT NULL DEFAULT 'manual'
 CHECK(sale_mode IN ('auto','manual','none')), reward_enabled INTEGER NOT NULL DEFAULT 1 CHECK(reward_enabled IN (0,1)), issued_env TEXT CHECK(issued_env IN ('local','staging','production')), UNIQUE(admin_id,request_key)
);
CREATE TABLE vouchers (
 id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES voucher_batches(id), ordinal INTEGER NOT NULL,
 label TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount BETWEEN 0 AND 1000000),
 tier TEXT CHECK(tier IN ('standard','premium')), days INTEGER NOT NULL CHECK(days BETWEEN 0 AND 3650),
 code_hash TEXT NOT NULL UNIQUE, last4 TEXT NOT NULL, revoked_at INTEGER,
 redeemed_by TEXT REFERENCES users(id), redeemed_at INTEGER, claim TEXT UNIQUE, member_until INTEGER, sale_fen INTEGER NOT NULL DEFAULT 0 CHECK(sale_fen BETWEEN 0 AND 100000000), is_plus INTEGER NOT NULL DEFAULT 0 CHECK(is_plus IN (0,1)), reward_allowed INTEGER NOT NULL DEFAULT 1 CHECK(reward_allowed IN(0,1)),
 CHECK((tier IS NULL)=(days=0) AND amount+days>0),
 CHECK((redeemed_by IS NULL)=(redeemed_at IS NULL) AND (redeemed_by IS NULL)=(claim IS NULL)),
 CHECK(revoked_at IS NULL OR redeemed_by IS NULL), UNIQUE(batch_id,ordinal)
);
CREATE TABLE member_profiles(
 user_id TEXT PRIMARY KEY REFERENCES users(id),
 uid INTEGER UNIQUE NOT NULL DEFAULT (100000000000+abs(random()%900000000000)),
 code TEXT NOT NULL UNIQUE DEFAULT ('LG'||upper(hex(randomblob(6)))),
 nickname TEXT NOT NULL DEFAULT '',avatar TEXT NOT NULL DEFAULT '',
 preferences TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE referral_links(
 buyer TEXT PRIMARY KEY REFERENCES users(id),owner TEXT NOT NULL REFERENCES users(id),
 joined INTEGER NOT NULL,CHECK(owner<>buyer)
);
CREATE TABLE campaign_rules(
 version INTEGER PRIMARY KEY,config TEXT NOT NULL CHECK(json_valid(config)),actor TEXT,created INTEGER NOT NULL
);
CREATE TABLE campaign_sales(
 id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('order','voucher')),
 buyer TEXT NOT NULL REFERENCES users(id),owner TEXT REFERENCES users(id),
 reference TEXT UNIQUE NOT NULL,fen INTEGER NOT NULL,eligible INTEGER NOT NULL,principal INTEGER NOT NULL,
 paid INTEGER NOT NULL,actor TEXT NOT NULL,version INTEGER NOT NULL REFERENCES campaign_rules(version),
 first_pay INTEGER NOT NULL,tier TEXT NOT NULL,until_at INTEGER NOT NULL,
 channel TEXT NOT NULL,refund TEXT UNIQUE,refunded INTEGER,month TEXT NOT NULL,unit REAL NOT NULL, inferred INTEGER NOT NULL DEFAULT 0 CHECK(inferred IN (0,1)), verified_at INTEGER, auto_booked INTEGER NOT NULL DEFAULT 0 CHECK(auto_booked IN (0,1)),
 CHECK(eligible BETWEEN 0 AND fen),CHECK(buyer<>owner)
);
CREATE TABLE referral_rewards(
 sale TEXT NOT NULL REFERENCES campaign_sales(id),recipient TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('welcome','commission')),points INTEGER NOT NULL CHECK(points>0),
 rate INTEGER NOT NULL,due INTEGER NOT NULL,days INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','review','paid','void','recovery')),
 reason TEXT NOT NULL DEFAULT '',posted INTEGER,stamp TEXT,seen INTEGER,
 PRIMARY KEY(sale,kind),UNIQUE(sale,recipient)
);
CREATE TABLE voucher_terms (
 voucher TEXT PRIMARY KEY REFERENCES vouchers(id),
 buyer TEXT NOT NULL REFERENCES users(id),
 slot TEXT NOT NULL CHECK(slot IN ('base','overlay')),
 starts INTEGER NOT NULL,
 ends INTEGER NOT NULL,
 CHECK(ends>starts)
);
CREATE TABLE shop_refunds (
 sale TEXT PRIMARY KEY REFERENCES campaign_sales(id),
 recovered INTEGER NOT NULL DEFAULT 0,
 outstanding INTEGER NOT NULL DEFAULT 0,
 revoked_ms INTEGER NOT NULL DEFAULT 0,
 term_review INTEGER NOT NULL DEFAULT 0,
 resolved_at INTEGER,
 CHECK(recovered>=0 AND outstanding>=0 AND revoked_ms>=0)
);
CREATE TABLE skill_versions (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL,
 spec TEXT NOT NULL CHECK(json_valid(spec)), created_at INTEGER NOT NULL, published_at INTEGER,
 UNIQUE(name,version)
);
CREATE TABLE skill_releases (
 id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, manifest TEXT NOT NULL CHECK(json_valid(manifest)), created_at INTEGER NOT NULL
);
CREATE TABLE skill_state (
 id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, active TEXT NOT NULL REFERENCES skill_releases(id), mutation TEXT
);
CREATE TABLE note_parse_policy (
 id INTEGER PRIMARY KEY CHECK(id=1),
 standard INTEGER NOT NULL DEFAULT 1 CHECK(standard IN (0,1)),
 hd INTEGER NOT NULL DEFAULT 1 CHECK(hd IN (0,1)),
 shared INTEGER NOT NULL DEFAULT 1 CHECK(shared IN (0,1)),
 ttl_hours INTEGER NOT NULL DEFAULT 168 CHECK(ttl_hours BETWEEN 1 AND 2160),
 shared_price INTEGER CHECK(shared_price BETWEEN 0 AND 1000000),
 cooldown INTEGER NOT NULL DEFAULT 120 CHECK(cooldown BETWEEN 30 AND 3600),
 version INTEGER NOT NULL DEFAULT 1
, standard_daily INTEGER NOT NULL DEFAULT 3 CHECK(standard_daily BETWEEN 1 AND 10000));
CREATE TABLE note_link_map (
 hash TEXT PRIMARY KEY, note_id TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE note_standard_cache (
 note_id TEXT PRIMARY KEY, snapshot TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE note_hd_pool (
 token TEXT PRIMARY KEY, note_id TEXT NOT NULL, snapshot TEXT, files INTEGER NOT NULL DEFAULT 10,
 expires_at INTEGER NOT NULL
);
CREATE TABLE note_parse_metrics (
 day TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(day,event)
);
CREATE TABLE model_module_tariffs (
 version INTEGER PRIMARY KEY REFERENCES model_tariffs(version),
 config_json TEXT NOT NULL CHECK(json_valid(config_json) AND json_type(config_json)='object')
);
CREATE TABLE local_image_channels (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('openai','custom')), base TEXT NOT NULL,
 model TEXT NOT NULL, ciphertext TEXT NOT NULL, iv TEXT NOT NULL, key_version INTEGER NOT NULL,
 tail TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(owner,name)
);
CREATE TABLE local_image_trials (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), channel TEXT NOT NULL,
 name TEXT NOT NULL, kind TEXT NOT NULL, model TEXT NOT NULL, size TEXT NOT NULL, quality TEXT NOT NULL,
 input_hash TEXT NOT NULL, reference_hash TEXT NOT NULL, created INTEGER NOT NULL, deadline INTEGER NOT NULL,
 state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, response TEXT
);
CREATE TABLE local_openai_billing (
 channel TEXT PRIMARY KEY REFERENCES local_image_channels(id) ON DELETE CASCADE,
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 id TEXT NOT NULL UNIQUE,
 api_key_id TEXT NOT NULL,
 ciphertext TEXT NOT NULL, iv TEXT NOT NULL, key_version INTEGER NOT NULL,
 tail TEXT NOT NULL, created INTEGER NOT NULL,
 lease_until INTEGER NOT NULL DEFAULT 0,
 next_at INTEGER NOT NULL DEFAULT 0,
 error TEXT, failed_day TEXT,
 UNIQUE(owner,api_key_id)
);
CREATE TABLE local_openai_days (
 binding TEXT NOT NULL REFERENCES local_openai_billing(id) ON DELETE CASCADE ON UPDATE CASCADE,
 day TEXT NOT NULL, checked INTEGER NOT NULL,
 summary TEXT NOT NULL CHECK(json_valid(summary)),
 PRIMARY KEY(binding,day)
);
CREATE TABLE "provider_credentials" (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider TEXT NOT NULL DEFAULT 'openai' CHECK(provider='openai' OR (provider='retired' AND status='deleted' AND ciphertext IS NULL AND is_default=0)),ciphertext TEXT,iv TEXT,key_version INTEGER,key_last4 TEXT,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','connected','failed','deleted')),
 last_mutation_id TEXT NOT NULL,models_refresh_id TEXT,last_tested_at INTEGER,models_updated_at INTEGER,last_error_code TEXT,
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,name TEXT NOT NULL DEFAULT '默认 Key',is_default INTEGER NOT NULL DEFAULT 1 CHECK(is_default IN (0,1)),
 creation_request_hash TEXT,creation_fingerprint TEXT,UNIQUE(user_id,version),UNIQUE(user_id,creation_request_hash)
);
CREATE TABLE "model_receipts" (
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider TEXT NOT NULL,
 external_id TEXT NOT NULL, currency TEXT NOT NULL CHECK(currency IN ('USD','CNY')),
 micros INTEGER NOT NULL CHECK(micros>=0 AND typeof(micros)='integer'),
 quota INTEGER, unit INTEGER, tariff_version INTEGER NOT NULL REFERENCES model_tariffs(version),
 points INTEGER, state TEXT NOT NULL CHECK(state IN ('record','pending','charged','review','exempt')),
 created_at INTEGER NOT NULL, UNIQUE(provider,external_id)
);
CREATE TABLE official_key_links(
 owner TEXT NOT NULL, credential TEXT NOT NULL, revision INTEGER NOT NULL,
 channel TEXT NOT NULL REFERENCES local_image_channels(id), PRIMARY KEY(owner,credential,revision)
);
CREATE TABLE official_image_usage(
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 usage TEXT NOT NULL CHECK(json_valid(usage))
);
CREATE TABLE delivery_recovery(
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 source TEXT NOT NULL CHECK(source IN ('stream','inline','links','task')),
 state TEXT NOT NULL CHECK(state IN ('watch','waiting','reading','done','manual','expired')),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 lease TEXT,
 reason TEXT,
 updated_at INTEGER NOT NULL,
 cleaned INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE analytics_flags (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 test INTEGER NOT NULL CHECK(test IN (0,1)), version INTEGER NOT NULL,
 changed INTEGER NOT NULL, actor TEXT NOT NULL REFERENCES users(id)
);
CREATE TABLE analytics_activity (
 day INTEGER NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 uses INTEGER NOT NULL,PRIMARY KEY(day,user_id)
) WITHOUT ROWID;
CREATE TABLE analytics_cursor(id INTEGER PRIMARY KEY CHECK(id=1),seq INTEGER NOT NULL);
CREATE TABLE studio_help(id TEXT PRIMARY KEY,content TEXT NOT NULL CHECK(json_valid(content)),position INTEGER NOT NULL,published INTEGER NOT NULL CHECK(published IN(0,1)),version INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL);
CREATE TABLE gallery_order (id INTEGER PRIMARY KEY CHECK(id=1), seed INTEGER NOT NULL CHECK(seed BETWEEN 1 AND 999999));
CREATE TABLE note_text_versions(
 post_id TEXT NOT NULL REFERENCES inspiration_posts(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL, version INTEGER NOT NULL, rule INTEGER NOT NULL,
 origin TEXT NOT NULL, original TEXT, previous TEXT, result TEXT NOT NULL,
 created_at INTEGER NOT NULL, PRIMARY KEY(post_id,version)
);
CREATE TABLE "alert_mail_policy" (
 id INTEGER PRIMARY KEY CHECK(id=1),
 channel TEXT NOT NULL CHECK(channel IN ('off','simulation','cloudflare','resend','tencent')),
 login_since INTEGER, usage_since INTEGER, cost_since INTEGER, version INTEGER NOT NULL
);
CREATE TABLE image_intake (
 run_id TEXT PRIMARY KEY,
 started INTEGER NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL,
 info TEXT NOT NULL, parts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE image_dispatch_gate (
 id INTEGER PRIMARY KEY CHECK(id=1), token TEXT, available INTEGER NOT NULL
);
CREATE TABLE image_dispatch_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 run_id TEXT NOT NULL REFERENCES provider_runs(id) ON DELETE CASCADE,
 at INTEGER NOT NULL, phase TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE TABLE image_preparation (
 item_id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, user_id TEXT NOT NULL,
 token TEXT NOT NULL, started INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE image_personal_send(user_id TEXT PRIMARY KEY,available INTEGER NOT NULL);
CREATE TABLE image_item_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,item_id TEXT NOT NULL,batch_id TEXT NOT NULL,
 at INTEGER NOT NULL,phase TEXT NOT NULL,detail TEXT NOT NULL
);
CREATE TABLE platform_withdrawals(
 route_id INTEGER NOT NULL REFERENCES platform_routes(id),
 purpose TEXT NOT NULL, model_id TEXT NOT NULL, withdrawn_at INTEGER NOT NULL,
 PRIMARY KEY(route_id,purpose,model_id)
);
CREATE TABLE voucher_tiers (id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,amount INTEGER NOT NULL CHECK(amount BETWEEN 0 AND 1000000),
 tier TEXT CHECK(tier IN ('plus','standard','premium')),days INTEGER NOT NULL CHECK(days BETWEEN 0 AND 3650),
 version INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL,CHECK((tier IS NULL)=(days=0) AND amount+days>0));
CREATE TABLE member_grants(
 source TEXT PRIMARY KEY,buyer TEXT NOT NULL REFERENCES users(id),rank INTEGER NOT NULL CHECK(rank BETWEEN 1 AND 3),
 starts INTEGER NOT NULL,ends INTEGER NOT NULL CHECK(ends>=starts AND ends<=253402300799999));
CREATE TABLE member_review(user_id TEXT PRIMARY KEY REFERENCES users(id), reason TEXT NOT NULL);
CREATE TABLE member_legacy_snapshot(
  id TEXT,
  membership_tier TEXT,
  membership_expires_at INT,
  card_premium_until INT
);
CREATE TABLE point_rules(tier TEXT PRIMARY KEY CHECK(tier IN ('basic','plus','standard','premium')),
 cadence TEXT NOT NULL CHECK(cadence IN ('daily','monthly','member')),amount INTEGER NOT NULL CHECK(amount BETWEEN 0 AND 1000000),version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE member_gift_awards(
 source TEXT NOT NULL REFERENCES campaign_sales(id),period INTEGER NOT NULL CHECK(period>=0 AND typeof(period)='integer'),buyer TEXT NOT NULL REFERENCES users(id),
 target INTEGER NOT NULL,points INTEGER NOT NULL CHECK(points>=0 AND points<=target),
 issued INTEGER NOT NULL,expires INTEGER NOT NULL,batch TEXT NOT NULL,
 PRIMARY KEY(source,period)
);
CREATE TABLE "refund_risk"(
 sale TEXT NOT NULL REFERENCES campaign_sales(id),
 subject TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('principal','welcome','commission','member')),
 original INTEGER NOT NULL CHECK(original>0),
 remaining INTEGER NOT NULL CHECK(remaining BETWEEN 0 AND original),
 opened INTEGER NOT NULL, closed INTEGER, resolution TEXT,
 PRIMARY KEY(sale,kind)
);
CREATE TABLE "refund_offsets"(
 voucher TEXT NOT NULL REFERENCES vouchers(id),
 sale TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
 confirmed INTEGER NOT NULL, PRIMARY KEY(voucher,sale,kind),
 FOREIGN KEY(sale,kind) REFERENCES "refund_risk"(sale,kind)
);
CREATE TABLE site_revisions (
 slug TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
 editor TEXT NOT NULL REFERENCES users(id), created INTEGER NOT NULL,
 PRIMARY KEY(slug,revision)
) WITHOUT ROWID;
CREATE TABLE site_counts(day INTEGER NOT NULL,slug TEXT NOT NULL,views INTEGER NOT NULL DEFAULT 0,clicks INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(day,slug)) WITHOUT ROWID;
CREATE TABLE site_signup(buyer TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,slug TEXT NOT NULL,joined INTEGER NOT NULL);
CREATE TABLE standard_note_usage (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day TEXT NOT NULL,
 note_id TEXT NOT NULL,
 PRIMARY KEY(user_id,day,note_id)
);
CREATE TABLE gallery_templates (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
 cover TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0 CHECK(price BETWEEN 0 AND 1000000),
 status TEXT NOT NULL CHECK(status IN ('draft','live','hidden','archived')),
 featured INTEGER NOT NULL DEFAULT 0, rank INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL,
 doc TEXT NOT NULL CHECK(json_valid(doc)), updated INTEGER NOT NULL, editor TEXT NOT NULL
);
CREATE TABLE gallery_versions(template TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT NOT NULL, editor TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(template,revision));
CREATE TABLE gallery_access(owner TEXT NOT NULL REFERENCES users(id), template TEXT NOT NULL REFERENCES gallery_templates(id), price INTEGER NOT NULL, created INTEGER NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(owner,template));
CREATE TABLE gallery_likes(owner TEXT NOT NULL REFERENCES users(id),template TEXT NOT NULL REFERENCES gallery_templates(id),PRIMARY KEY(owner,template));
CREATE TABLE gallery_copies(board TEXT PRIMARY KEY,owner TEXT NOT NULL,template TEXT NOT NULL,revision INTEGER NOT NULL, mapping TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE gallery_files(file TEXT PRIMARY KEY, bytes INTEGER NOT NULL, kind TEXT NOT NULL);
CREATE TABLE gallery_refs(template TEXT NOT NULL,file TEXT NOT NULL REFERENCES gallery_files(file), PRIMARY KEY(template,file));
CREATE TABLE gallery_inputs(file TEXT PRIMARY KEY,owner TEXT NOT NULL,original TEXT NOT NULL);
CREATE TABLE skill_access(
 owner TEXT NOT NULL REFERENCES users(id), skill TEXT NOT NULL,
 price INTEGER NOT NULL CHECK(price>=0), created INTEGER NOT NULL, revision INTEGER NOT NULL,
 PRIMARY KEY(owner,skill)
);
CREATE TABLE canvas_skill_versions (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL,
 spec TEXT NOT NULL CHECK(json_valid(spec) AND json_extract(spec,'$.modules') IS '["commerce"]'),
 created_at INTEGER NOT NULL, published_at INTEGER, UNIQUE(name,version)
);
CREATE TABLE canvas_skill_releases (
 id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, manifest TEXT NOT NULL CHECK(json_valid(manifest)), created_at INTEGER NOT NULL
);
CREATE TABLE canvas_skill_state (
 id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, active TEXT NOT NULL REFERENCES canvas_skill_releases(id), mutation TEXT
);
CREATE TABLE gallery_previews(
 file TEXT PRIMARY KEY REFERENCES gallery_files(file) ON DELETE CASCADE,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','ready','failed')),
 attempts INTEGER NOT NULL DEFAULT 0,
 due INTEGER NOT NULL DEFAULT 0,
 updated INTEGER NOT NULL DEFAULT 0,
 error TEXT NOT NULL DEFAULT '',
 variants TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(variants))
);
CREATE TABLE site_applications(
 id TEXT PRIMARY KEY,
 receipt_hash TEXT NOT NULL UNIQUE,
 email TEXT NOT NULL,
 purpose TEXT NOT NULL,
 referral TEXT NOT NULL,
 slug TEXT NOT NULL,
 submitted INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined')),
 decided INTEGER,
 reviewer TEXT REFERENCES users(id),
 invitation TEXT UNIQUE REFERENCES invite_codes(id),
 CHECK ((status='approved')=(invitation IS NOT NULL))
);
CREATE TABLE work_delivery (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision>0),
  work_version INTEGER NOT NULL,
  review_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(review_json)),
  finalized INTEGER NOT NULL DEFAULT 0 CHECK(finalized IN (0,1)),
  plan_day TEXT,
  published_day TEXT,
  link TEXT NOT NULL DEFAULT '',
  metrics_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metrics_json)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,work_id)
);
CREATE TABLE product_brands(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,details TEXT NOT NULL CHECK(json_valid(details)),version INTEGER NOT NULL DEFAULT 1,
 updated INTEGER NOT NULL, UNIQUE(user_id,name)
);
CREATE TABLE content_plans(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 product_id TEXT NOT NULL,product_version INTEGER NOT NULL,product TEXT NOT NULL,
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),period INTEGER NOT NULL CHECK(period IN(1,7,30)),
 budget INTEGER NOT NULL CHECK(budget BETWEEN 1 AND 1000000),
 request_key TEXT NOT NULL, fingerprint TEXT NOT NULL,created INTEGER NOT NULL,
 UNIQUE(user_id,request_key)
);
CREATE TABLE content_plan_entries(
 id TEXT PRIMARY KEY,plan_id TEXT NOT NULL REFERENCES content_plans(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day TEXT NOT NULL,title TEXT NOT NULL,outline TEXT NOT NULL,shots TEXT NOT NULL CHECK(json_valid(shots)),
 task_id TEXT UNIQUE,batch_id TEXT UNIQUE,
 copy_cap INTEGER NOT NULL DEFAULT 0,image_cap INTEGER NOT NULL DEFAULT 0,
 confirmed INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,
 UNIQUE(plan_id,day)
);
CREATE TABLE studio_support(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,job_id TEXT NOT NULL,category TEXT NOT NULL,
 message TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',reply TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL,
 UNIQUE(user_id,job_id)
);
CREATE INDEX idx_sessions_user_expiry ON sessions(user_id,expires_at);
CREATE INDEX idx_email_codes_lookup ON email_codes(email_normalized,purpose,created_at);
CREATE INDEX idx_products_user_updated ON products(user_id,deleted_at,updated_at DESC,id DESC);
CREATE INDEX idx_works_user_updated ON works(user_id,deleted_at,updated_at DESC,id DESC);
CREATE INDEX idx_inspiration_posts_user_updated ON inspiration_posts(user_id,deleted_at,updated_at DESC,id DESC);
CREATE INDEX idx_activities_user_updated ON activities(user_id,deleted_at,updated_at DESC,id DESC);
CREATE INDEX idx_topics_user_updated ON topics(user_id,deleted_at,updated_at DESC,id DESC);
CREATE INDEX idx_tasks_user_updated ON tasks(user_id,deleted_at,updated_at DESC,id DESC);
CREATE INDEX idx_asset_groups_expiry ON asset_groups(status,expires_at);
CREATE INDEX idx_assets_owner_created ON assets(user_id,created_at DESC,id DESC);
CREATE INDEX idx_assets_expiry ON assets(status,expires_at);
CREATE INDEX idx_prompt_versions_template ON prompt_versions(template_id,version_number DESC);
CREATE INDEX idx_provider_runs_owner ON provider_runs(user_id,created_at DESC,id DESC);
CREATE INDEX idx_provider_runs_active ON provider_runs(user_id,status,deadline_at);
CREATE INDEX idx_creation_runs_owner_task ON provider_runs(user_id,creation_task_id,created_at DESC,id DESC);
CREATE INDEX idx_creation_runs_kind ON provider_runs(user_id,creation_kind,created_at DESC,id DESC);
CREATE INDEX idx_image_batches_owner_time ON image_batches(user_id,created_at DESC);
CREATE INDEX idx_image_batch_items_owner ON image_batch_items(user_id,batch_id,ordinal);
CREATE UNIQUE INDEX idx_work_batch_once ON works(generation_batch_id) WHERE generation_batch_id IS NOT NULL;
CREATE INDEX idx_download_links_owner ON download_links(user_id,created_at DESC,id DESC);
CREATE INDEX idx_download_links_expiry ON download_links(expires_at);
CREATE INDEX idx_video_jobs_owner ON video_jobs(user_id,created_at DESC,id DESC);
CREATE INDEX idx_video_jobs_queue ON video_jobs(status,next_poll_at,lease_until);
CREATE INDEX idx_media_jobs_recovery ON media_jobs(status,next_attempt_at,lease_until);
CREATE INDEX idx_motion_jobs_recovery ON motion_jobs(status,next_attempt_at,lease_until);
CREATE INDEX idx_provider_models_owner ON provider_models(user_id,credential_version,available);
CREATE INDEX idx_storage_bulk_preview_owner ON storage_bulk_previews(admin_user_id,created_at DESC,id DESC);
CREATE INDEX idx_assets_group_owner ON assets(asset_group_id,user_id);
CREATE INDEX idx_media_jobs_group_owner ON media_jobs(group_id,user_id);
CREATE INDEX idx_motion_jobs_group_owner ON motion_jobs(group_id,user_id);
CREATE INDEX idx_request_logs_time ON request_logs(created_at DESC,id DESC);
CREATE INDEX idx_request_logs_expiry ON request_logs(expires_at);
CREATE UNIQUE INDEX idx_video_jobs_active ON video_jobs(user_id) WHERE status IN ('submitting','polling','saving');
CREATE INDEX idx_video_jobs_batch ON video_jobs(user_id,batch_id,output_index);
CREATE UNIQUE INDEX idx_media_jobs_export_number ON media_jobs(user_id,export_number) WHERE export_number IS NOT NULL;
CREATE INDEX xhs_rank_date_category ON xhs_rank_snapshots(rank_date, category);
CREATE INDEX xhs_rank_note ON xhs_rank_snapshots(note_id,rank_date);
CREATE INDEX xhs_candidates_owner ON xhs_product_candidates(user_id,updated_at);
CREATE INDEX xhs_usage_business_date ON xhs_api_usage(business_date,interface_type);
CREATE INDEX xhs_raw_expiry ON xhs_raw_responses(expires_at);
CREATE INDEX xhs_outbox_delivery ON xhs_sync_outbox(state,lease_until);
CREATE UNIQUE INDEX xhs_comment_provider_task ON xhs_comment_jobs(provider_task_id) WHERE provider_task_id IS NOT NULL AND sample=0;
CREATE INDEX xhs_comment_due ON xhs_comment_jobs(sample,status,next_poll_at);
CREATE INDEX xhs_comment_business_day ON xhs_comment_jobs(business_date,sample);
CREATE INDEX xhs_comment_outbox_pending ON xhs_comment_outbox(state,lease_until);
CREATE UNIQUE INDEX xhs_comment_work_once ON xhs_comment_jobs(lower(opus_id))
WHERE sample=0 AND opus_id IS NOT NULL AND (submit_attempts>0 OR status!='expired');
CREATE INDEX photo_wash_user ON photo_wash_batches(user_id,created_at DESC);
CREATE INDEX image_provenance_user ON image_provenance_reports(user_id,created_at DESC);
CREATE INDEX notifications_owner_time ON notifications(user_id,occurred_at DESC,seq DESC);
CREATE INDEX notifications_owner_unread ON notifications(user_id,read_at,expires_at);
CREATE INDEX idx_full_note_edits_owner_time ON full_note_edits(user_id,created_at DESC);
CREATE INDEX idx_inspiration_catalog ON inspiration_templates(status,featured,sort_order,created_at DESC);
CREATE INDEX idx_inspiration_user_recent ON inspiration_user_state(user_id,viewed_at DESC);
CREATE INDEX idx_inspiration_media_cleanup ON inspiration_template_media(status,updated_at);
CREATE INDEX xhs_hotspot_subject_heat ON xhs_hotspot_entries(day,subject,heat DESC,hot_id);
CREATE INDEX xhs_hotspot_subject_updated ON xhs_hotspot_entries(day,subject,updated DESC,hot_id);
CREATE INDEX xhs_hotspot_work_receipt_expiry ON xhs_hotspot_work_receipts(expires_at);
CREATE INDEX idx_invite_redemptions_history ON invite_redemptions(invite_id, redeemed_at DESC, user_id);
CREATE INDEX users_membership_expiry ON users(membership_tier,membership_expires_at);
CREATE INDEX point_ledger_user ON point_ledger(user_id,id DESC);
CREATE INDEX point_ledger_grant ON point_ledger(user_id,grant_until) WHERE kind='gift';
CREATE INDEX idx_inspiration_import_owner ON inspiration_imports(user_id,post_id);
CREATE INDEX idx_inspiration_import_note ON inspiration_imports(note_id,user_id);
CREATE INDEX idx_inspiration_votes ON inspiration_user_state(template_id,user_id,favorite_at) WHERE origin='personal' AND favorite=1;
CREATE INDEX provider_models_classification ON provider_models(model_id,available);
CREATE INDEX devices_user ON login_devices(user_id,created_at DESC);
CREATE INDEX devices_ttl ON login_devices(expires_at);
CREATE INDEX alerts_inbox ON account_alerts(user_id,created_at DESC);
CREATE INDEX changes_time ON admin_changes(created_at DESC);
CREATE INDEX account_alerts_delivery ON account_alerts(mail_status,created_at,topic);
CREATE INDEX account_alerts_mail_history ON account_alerts(mail_at DESC) WHERE mail_at IS NOT NULL;
CREATE INDEX note_hd_recovery ON note_hd_receipts(state,updated_at);
CREATE INDEX daily_safety_day ON daily_safety_usage(day,metric,subject);
CREATE INDEX hot_titles_category ON hot_titles(category_id,published,created_at DESC);
CREATE INDEX hot_title_signals ON hot_title_favorites(title_id,created_at DESC);
CREATE INDEX login_email_expiry ON login_email_challenges(expires_at);
CREATE INDEX title_variant_owned ON title_variant_favorites(user_id,created_at DESC);
CREATE INDEX studio_announcements_feed ON studio_announcements(pinned DESC,published_at DESC,id) WHERE published_at IS NOT NULL;
CREATE INDEX model_billing_due ON provider_runs(provider,billing_after,created_at);
CREATE INDEX model_holds_due ON model_holds(state,created_at);
CREATE INDEX model_holds_owner ON model_holds(user_id,state);
CREATE UNIQUE INDEX open_point_order ON point_orders(user_id,package_id) WHERE state='open';
CREATE INDEX point_order_period ON point_orders(state,paid_at);
CREATE INDEX operating_period ON operating_entries(booked_at);
CREATE INDEX commerce_projects_owner ON commerce_projects(owner,updated DESC);
CREATE INDEX commerce_catalog_owner ON commerce_catalog(owner);
CREATE INDEX commerce_assets_owner ON commerce_assets(owner);
CREATE INDEX commerce_runs_owner ON commerce_runs(owner);
CREATE INDEX commerce_snapshots_owner ON commerce_snapshots(owner);
CREATE INDEX commerce_brands_owner ON commerce_brands(owner);
CREATE INDEX commerce_boards_owner ON commerce_boards(owner,updated DESC);
CREATE INDEX commerce_edits_owner ON commerce_edits(owner,created DESC);
CREATE INDEX commerce_pipelines_owner ON commerce_pipelines(owner);
CREATE INDEX commerce_playbooks_owner ON commerce_playbooks(owner,created DESC);
CREATE INDEX commerce_cloud_steps_owner ON commerce_cloud_steps(owner,updated DESC);
CREATE INDEX commerce_video_steps_owner ON commerce_video_steps(owner,created DESC);
CREATE INDEX commerce_scripts_owner ON commerce_scripts(owner,created DESC);
CREATE INDEX commerce_recipes_owner ON commerce_recipes(owner,created DESC);
CREATE INDEX studio_jobs_head ON studio_jobs(user_id,seq) WHERE state IN ('queued','running');
CREATE INDEX studio_jobs_recover ON studio_jobs(dispatch_at,lease_until) WHERE state IN ('queued','running');
CREATE INDEX studio_jobs_recent ON studio_jobs(user_id,updated_at DESC);
CREATE INDEX studio_jobs_result ON studio_jobs(user_id,kind,result_id);
CREATE INDEX supplier_log_date ON supplier_log(recorded_at);
CREATE INDEX model_call_attempts_time ON model_call_attempts(started_at);
CREATE INDEX image_guard_run ON image_guard_state(last_run);
CREATE UNIQUE INDEX studio_one_video ON studio_jobs(user_id) WHERE state='running' AND kind='live';
CREATE UNIQUE INDEX studio_one_other ON studio_jobs(user_id) WHERE state='running' AND kind NOT IN ('capture','live','images','full-note','single');
CREATE INDEX studio_ready_images ON image_batch_items(user_id,batch_id,stage,status);
CREATE INDEX idx_display_due ON display_previews(state,due);
CREATE INDEX idx_display_updated ON display_previews(updated_at);
CREATE INDEX image_return_alerts_time ON image_return_alerts(created_at);
CREATE INDEX home_popups ON studio_announcements(pinned DESC,published_at DESC,id) WHERE published_at IS NOT NULL AND placement IN ('both','only');
CREATE INDEX voucher_owner ON vouchers(redeemed_by,redeemed_at);
CREATE INDEX referral_owner ON referral_links(owner,joined DESC);
CREATE INDEX campaign_customer ON campaign_sales(buyer,paid);
CREATE INDEX campaign_month ON campaign_sales(month,owner);
CREATE INDEX rewards_due ON referral_rewards(state,due);
CREATE INDEX rewards_recipient ON referral_rewards(recipient,state,due);
CREATE INDEX campaign_refs ON point_orders(user_id,state);
CREATE UNIQUE INDEX idx_work_generation_copy ON works(generation_run_id,copy_index) WHERE generation_run_id IS NOT NULL;
CREATE INDEX voucher_term_chain ON voucher_terms(buyer,slot,ends);
CREATE UNIQUE INDEX model_hold_recovery ON model_holds(recovery_id) WHERE recovery_id IS NOT NULL;
CREATE INDEX photo_stage_reuse ON provider_runs(user_id,feature,json_extract(creation_input_json,'$.photoCacheKey'),completed_at)
 WHERE status='succeeded' AND capability='text' AND json_valid(creation_input_json);
CREATE INDEX note_hd_by_note ON note_hd_receipts(note_id,state);
CREATE INDEX note_link_expiry ON note_link_map(expires_at);
CREATE INDEX note_standard_expiry ON note_standard_cache(expires_at);
CREATE INDEX note_hd_pool_lookup ON note_hd_pool(note_id,expires_at);
CREATE INDEX note_hd_pool_expiry ON note_hd_pool(expires_at);
CREATE INDEX local_image_recent ON local_image_trials(owner,created DESC);
CREATE INDEX local_image_job ON local_image_trials(owner,channel,input_hash,created DESC);
CREATE INDEX local_openai_trials ON local_image_trials(owner,channel,created) WHERE kind='openai' AND attempts=1;
CREATE UNIQUE INDEX idx_provider_default_key ON provider_credentials(user_id) WHERE is_default=1;
CREATE INDEX idx_provider_keys_owner ON provider_credentials(user_id,status,created_at);
CREATE INDEX model_receipts_owner ON model_receipts(user_id,created_at);
CREATE INDEX model_receipts_due ON model_receipts(state,created_at);
CREATE INDEX model_settlement_due ON model_holds(settlement_basis, state, closed_at);
CREATE INDEX delivery_due ON delivery_recovery(state,next_at);
CREATE INDEX delivery_ttl ON delivery_recovery(cleaned,expires_at);
CREATE INDEX usage_jobs_day ON studio_jobs(created_at,user_id,kind,state);
CREATE INDEX usage_login_day ON auth_events(created_at,user_id) WHERE event='login';
CREATE INDEX usage_templates_day ON inspiration_template_uses(created_at,user_id);
CREATE INDEX usage_products_day ON products(created_at,user_id);
CREATE INDEX usage_users_created ON users(created_at);
CREATE INDEX analytics_runs_time ON provider_runs(created_at,user_id);
CREATE INDEX analytics_sales_time ON campaign_sales(paid,buyer);
CREATE INDEX analytics_sales_refund ON campaign_sales(refunded,buyer) WHERE refunded IS NOT NULL;
CREATE INDEX analytics_orders_time ON point_orders(paid_at,user_id) WHERE state='paid';
CREATE INDEX analytics_referrer ON campaign_sales(owner,paid);
CREATE INDEX analytics_device_time ON login_devices(created_at,user_id);
CREATE INDEX analytics_issues_time ON account_alerts(created_at,user_id);
CREATE INDEX analytics_download_time ON download_links(created_at,user_id);
CREATE INDEX analytics_rewards_time ON referral_rewards(posted,recipient);
CREATE INDEX analytics_ledger_time ON point_ledger(created_at,user_id);
CREATE INDEX analytics_holds_time ON model_holds(created_at,user_id);
CREATE INDEX analytics_voucher_time ON vouchers(redeemed_at,redeemed_by);
CREATE INDEX analytics_invites_time ON referral_links(joined,owner);
CREATE INDEX analytics_activity_member ON analytics_activity(user_id,day);
CREATE INDEX analytics_verified_range ON campaign_sales(verified_at,buyer);
CREATE INDEX analytics_favorites_range ON inspiration_user_state(favorite_at,user_id) WHERE favorite=1;
CREATE INDEX analytics_image_alerts_range ON image_return_alerts(created_at);
CREATE INDEX analytics_multiple_returns ON model_call_attempts(started_at,run_id)
 WHERE returned_images>coalesce(requested_images,1);
CREATE INDEX analytics_credit_usage ON point_consumptions(credit_id,debit_id,amount);
CREATE INDEX analytics_reserved_token ON point_requests(token) WHERE status='reserved';
CREATE INDEX hd_due ON note_hd_receipts(transfer_due) WHERE state='retry_files' AND transfer_due IS NOT NULL;
CREATE INDEX hd_expire ON note_hd_receipts(created_at) WHERE state='retry_files';
CREATE INDEX hd_history ON note_hd_receipts(updated_at DESC) WHERE transfer_trace IS NOT NULL OR state='retry_files';
CREATE INDEX note_text_owner ON note_text_versions(user_id,post_id,version);
CREATE INDEX image_intake_expiry ON image_intake(expires) WHERE parts>0;
CREATE INDEX image_intake_time ON image_intake(started DESC);
CREATE INDEX dispatch_run ON image_dispatch_events(run_id,seq);
CREATE INDEX dispatch_time ON image_dispatch_events(at);
CREATE INDEX prep_personal ON image_preparation(user_id,started);
CREATE INDEX prep_global ON image_preparation(started);
CREATE INDEX prep_active ON image_preparation(expires);
CREATE INDEX item_history ON image_item_events(item_id,seq);
CREATE INDEX item_expiry ON image_item_events(at);
CREATE INDEX provider_run_item_lookup ON provider_runs(creation_item_id) WHERE creation_item_id IS NOT NULL;
CREATE INDEX image_item_batch_lookup ON image_item_events(batch_id,item_id,seq);
CREATE INDEX member_grant_schedule ON member_grants(buyer,ends,rank);
CREATE INDEX member_awards_account ON member_gift_awards(buyer,expires);
CREATE INDEX member_awards_batch ON member_gift_awards(batch);
CREATE INDEX refund_risk_subject ON refund_risk(subject,opened,sale,kind) WHERE remaining>0;
CREATE INDEX refund_risk_recent ON refund_risk(opened DESC,sale,kind);
CREATE INDEX refund_offsets_source ON refund_offsets(sale,kind);
CREATE INDEX site_signup_window ON site_signup(joined,slug,buyer);
CREATE INDEX standard_note_days ON standard_note_usage(day);
CREATE INDEX copy_recent_cost ON provider_runs(provider,model_id,created_at DESC)
 WHERE status='succeeded' AND billing_module IN ('copy','fullCopy') AND creation_kind='copywriting';
CREATE INDEX gallery_usage ON gallery_copies(template,owner);
CREATE INDEX gallery_preview_work ON gallery_previews(state,due);
CREATE INDEX site_application_email ON site_applications(email,submitted DESC);
CREATE INDEX site_application_review ON site_applications(status,submitted DESC,id DESC);
CREATE INDEX site_application_dates ON site_applications(submitted,slug,status);
CREATE INDEX site_jobs_delivered ON studio_jobs(user_id,created_at) WHERE state='done';
CREATE INDEX idx_work_delivery_calendar ON work_delivery(user_id,coalesce(published_day,plan_day),work_id);
CREATE INDEX idx_work_delivery_updated ON work_delivery(updated_at,user_id);
CREATE INDEX idx_work_delivery_work ON work_delivery(work_id);
CREATE INDEX brands_owner_time ON product_brands(user_id,updated DESC);
CREATE INDEX content_plans_time ON content_plans(user_id,created DESC);
CREATE INDEX plan_entries_calendar ON content_plan_entries(user_id,day);
CREATE INDEX plan_entries_owner ON content_plan_entries(user_id,plan_id);
CREATE INDEX plan_recent ON content_plans(created DESC);
CREATE INDEX studio_support_time ON studio_support(updated DESC,id);
CREATE INDEX support_status ON studio_support(status,updated DESC,id);
CREATE INDEX studio_support_owner ON studio_support(user_id,updated DESC);
CREATE VIEW inspiration_candidates AS
 WITH votes AS (
 SELECT i.note_id,p.user_id,p.id,p.version,p.data_json,s.favorite_at,
 CASE WHEN json_array_length(p.data_json,'$.assetIds')>0
 AND json_array_length(p.data_json,'$.assetIds')=json_array_length(p.data_json,'$.imageUrls')
 AND NOT EXISTS (
   SELECT 1 FROM json_each(p.data_json,'$.assetIds') ref
   WHERE ref.value NOT LIKE 'source-%' OR NOT EXISTS (
    SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
    WHERE a.user_id=p.user_id AND a.id=ref.value AND a.status='active' AND g.status='active'
    AND min(a.expires_at,g.expires_at)>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)
   )
 ) THEN 1 ELSE 0 END AS available
 FROM inspiration_user_state s
 JOIN inspiration_imports i ON i.post_id=s.template_id AND i.user_id=s.user_id
 JOIN inspiration_posts p ON p.id=i.post_id AND p.user_id=i.user_id
 WHERE s.origin='personal' AND s.favorite=1 AND s.favorite_at IS NOT NULL AND i.note_id IS NOT NULL
 AND p.deleted_at IS NULL AND p.kind='xiaohongshu'
 ), ranked AS (
 SELECT *,row_number() OVER (PARTITION BY note_id ORDER BY available DESC,favorite_at DESC,id) AS rn FROM votes
 ), totals AS (
 SELECT note_id,count(DISTINCT user_id) AS favorites,max(favorite_at) AS latest FROM votes GROUP BY note_id
 )
 SELECT v.note_id,v.user_id,v.id,v.version,v.data_json,v.available,t.favorites,t.latest,
 coalesce(r.decision,'pending') AS decision,coalesce(m.status='published',0) AS is_public
 FROM ranked v JOIN totals t USING(note_id)
 LEFT JOIN inspiration_reviews r ON r.note_id=v.note_id
 LEFT JOIN inspiration_templates m ON m.id=r.template_id
 WHERE v.rn=1;
CREATE VIEW provider_model_directory AS
 SELECT r.model_id AS id,COALESCE(c.display_name,r.display_name) AS name,r.discovered_at AS discoveredAt,
 r.override_json AS manual,
 CASE WHEN c.enabled=1 OR MAX(m.available)=1 THEN 'active'
      WHEN MAX(m.available)=0 OR c.enabled=0 THEN 'offline' ELSE 'inactive' END AS state,
 MAX(CASE WHEN m.available=1 AND json_extract(m.capabilities_json,'$.videoProtocol')='openai-video' THEN 1 ELSE 0 END) AS videoHint,
 MAX(CASE WHEN m.available=1 AND json_extract(m.capabilities_json,'$.text.status')='verified' THEN 1 ELSE 0 END) AS text,
 MAX(CASE WHEN m.available=1 AND json_extract(m.capabilities_json,'$.vision.status')='verified' THEN 1 ELSE 0 END) AS vision,
 MAX(CASE WHEN m.available=1 AND json_extract(m.capabilities_json,'$.image_generation.status')='verified' THEN 1 ELSE 0 END) AS image_generation,
 MAX(CASE WHEN m.available=1 AND json_extract(m.capabilities_json,'$.image_edit.status')='verified' THEN 1 ELSE 0 END) AS image_edit,
 MAX(CASE WHEN m.available=1 AND json_extract(m.capabilities_json,'$.video.status')='verified' THEN 1 ELSE 0 END) AS video
 FROM provider_model_registry r LEFT JOIN provider_models m ON m.model_id=r.model_id
 LEFT JOIN provider_model_catalog c ON c.model_id=r.model_id GROUP BY r.model_id;
CREATE VIEW active_platform AS SELECT * FROM platform_release WHERE id=(SELECT MAX(id) FROM platform_release) AND enabled=1;
CREATE TABLE IF NOT EXISTS community_endpoints (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, config TEXT NOT NULL CHECK(json_valid(config)),
 PRIMARY KEY(user_id,version)
);
CREATE TABLE IF NOT EXISTS community_image_tasks (
 run_id TEXT PRIMARY KEY REFERENCES provider_runs(id) ON DELETE CASCADE,
 task_id TEXT NOT NULL, options TEXT NOT NULL CHECK(json_valid(options)), created_at INTEGER NOT NULL
);
CREATE VIEW generation_keys AS
 SELECT c.user_id,c.version,c.provider,c.id,c.name,c.key_last4,c.status,c.is_default,c.created_at,c.ciphertext IS NOT NULL AS ready
 FROM provider_credentials c JOIN users a ON a.id=c.user_id WHERE c.provider='openai' AND a.status='active';
CREATE VIEW billing_bindings AS
 SELECT p.id AS run_id,c.id AS binding,p.credential_version AS revision,p.user_id AS owner
 FROM provider_runs p LEFT JOIN provider_credentials c ON c.user_id=p.user_id AND c.version=p.credential_version AND c.provider=p.provider;
CREATE VIEW receipt_evidence AS SELECT r.run_id,r.provider,r.external_id,r.created_at,
 json_object('provider',r.provider,'request',r.external_id,'model',p.model_id,'capability',p.capability,
 'basis',COALESCE(p.charge_basis,'receipt'),'currency',r.currency,'micros',r.micros,'quota',r.quota,
 'unit',r.unit,'input_tokens',p.input_tokens,'output_tokens',p.output_tokens,'finished_at',p.provider_finished_at) data
 FROM model_receipts r JOIN provider_runs p ON p.id=r.run_id AND p.user_id=r.user_id;
CREATE VIEW official_image_activity AS
 SELECT owner,channel,created,kind,model,state,attempts,response FROM local_image_trials WHERE kind='openai'
 UNION ALL
 SELECT b.owner,l.channel,a.started_at,p.provider,p.model_id,
 CASE WHEN p.status='submitted' THEN 'running' WHEN p.status='succeeded' THEN 'done' ELSE p.status END,1,
 json_object('returned',a.returned_images,'http',a.http_status,'images',json(CASE WHEN p.status='succeeded' THEN '[{}]' ELSE '[]' END),'usage',json(u.usage))
 FROM provider_runs p JOIN model_call_attempts a ON p.id=a.run_id JOIN billing_bindings b ON p.id=b.run_id
 JOIN official_key_links l ON l.owner=b.owner AND l.credential=b.binding AND l.revision=b.revision
 LEFT JOIN official_image_usage u ON u.run_id=p.id
 WHERE p.provider='openai' AND p.capability IN ('image_generation','image_edit');
CREATE VIEW detached_choices AS
 SELECT r.id AS route_id,r.owner,json_extract(j.value,'$.purpose') AS purpose,
 json_extract(j.value,'$.modelId') AS model_id
 FROM platform_routes r JOIN active_platform a ON a.id=r.release_id JOIN json_each(r.choices) j
 WHERE NOT EXISTS(SELECT 1 FROM provider_model_mappings m WHERE m.user_id=r.owner
 AND m.credential_version=r.original_version AND m.purpose=json_extract(j.value,'$.purpose')
 AND m.model_id=json_extract(j.value,'$.modelId'));
CREATE VIEW effective_routes AS
 SELECT r.id,r.release_id,r.owner,r.credential_id,r.original_version,r.provider,
 (SELECT json_group_array(json(j.value)) FROM json_each(r.choices) j
 WHERE NOT EXISTS(SELECT 1 FROM platform_withdrawals w WHERE w.route_id=r.id
 AND w.purpose=json_extract(j.value,'$.purpose') AND w.model_id=json_extract(j.value,'$.modelId'))
 AND EXISTS(SELECT 1 FROM provider_model_mappings m WHERE m.user_id=r.owner
 AND m.credential_version=r.original_version AND m.purpose=json_extract(j.value,'$.purpose')
 AND m.model_id=json_extract(j.value,'$.modelId'))) AS choices
 FROM platform_routes r;
CREATE VIEW shared_routes AS
 SELECT r.*,1000000000+r.id AS route_version FROM effective_routes r
 JOIN provider_credentials c ON c.user_id=r.owner AND c.id=r.credential_id AND c.provider=r.provider AND c.version=r.original_version AND c.status='connected' AND c.ciphertext IS NOT NULL
 JOIN users a ON a.id=r.owner AND a.role='admin' AND a.status='active';
CREATE VIEW generation_mappings AS
 SELECT x.user_id,x.purpose,x.model_id,x.credential_version,x.version,x.direct_use,x.priority
 FROM provider_model_mappings x JOIN generation_keys c ON c.user_id=x.user_id AND c.version=x.credential_version;
CREATE VIEW generation_models AS
 SELECT m.user_id,m.model_id,m.display_name,m.credential_version,m.source,m.capabilities_json,m.available FROM provider_models m WHERE m.provider='openai';
CREATE VIEW voucher_inventory
 AS
 SELECT v.id,v.batch_id,v.ordinal,v.label,v.amount,CASE WHEN v.is_plus=1 THEN 'plus' ELSE v.tier END tier,v.days,v.last4,v.revoked_at,v.redeemed_by,v.redeemed_at,
 b.admin_id,b.name,b.note,b.created_at,b.expires_at,0 AS legacy
 FROM vouchers v JOIN voucher_batches b ON b.id=v.batch_id
 UNION ALL
 SELECT c.id,c.batch_id,c.ordinal,'积分卡',b.amount,NULL,0,c.last4,c.revoked_at,l.user_id,l.created_at,
 b.admin_id,'历史积分卡','',b.created_at,b.expires_at,1
 FROM point_cards c JOIN point_card_batches b ON b.id=c.batch_id LEFT JOIN point_ledger l ON l.card_id=c.id;
CREATE VIEW member_access AS SELECT id,email,role,status,created_at,last_login_at,email_verified_at,
 coalesce((SELECT CASE g.rank WHEN 3 THEN 'premium' WHEN 2 THEN 'standard' ELSE 'plus' END FROM member_grants g
 WHERE g.buyer=u.id AND g.ends>(unixepoch()*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)) ORDER BY rank DESC LIMIT 1),
 CASE WHEN membership_expires_at<=(unixepoch()*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)) THEN 'basic' ELSE coalesce(member_plan,membership_tier) END) membership_tier,
 coalesce((SELECT max(ends) FROM member_grants g WHERE g.buyer=u.id AND g.ends>(unixepoch()*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)) AND g.rank=(
 SELECT max(rank) FROM member_grants WHERE buyer=u.id AND ends>(unixepoch()*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)))),CASE WHEN coalesce(member_plan,membership_tier)!='basic' AND membership_expires_at>unixepoch()*1000 THEN membership_expires_at END) membership_expires_at FROM users u;
CREATE VIEW member_gift_sources AS
 SELECT g.source,g.buyer,g.starts,g.ends,g.rank,g.ends-v.days*86400000 anchor,
 max(1,v.days/30) periods,CASE WHEN v.days<30 THEN r.amount*v.days/30 ELSE r.amount END target
 FROM member_grants g JOIN vouchers v ON v.id=g.source AND v.redeemed_by=g.buyer
 JOIN campaign_sales a ON a.id=g.source AND a.buyer=g.buyer AND a.kind='voucher' AND a.refunded IS NULL AND a.fen>0
 JOIN voucher_batches b ON b.id=v.batch_id AND b.purpose IN ('shop','offline')
 JOIN point_rules r ON r.tier=CASE g.rank WHEN 3 THEN 'premium' WHEN 2 THEN 'standard' ELSE 'plus' END
 WHERE r.cadence='member' AND r.amount>0 AND v.days>0;
CREATE TABLE community_installation (version INTEGER PRIMARY KEY,installed_at INTEGER NOT NULL);
