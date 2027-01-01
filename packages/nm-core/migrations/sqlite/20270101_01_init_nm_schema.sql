-- Nexmux core schema (logical id: 20270101_01_init_nm_schema)
-- SQLite dialect: local dev / single-process quick-start only.
-- All business tables are platform-global (no tenant/workspace/project columns).

CREATE TABLE nm_provider (
  provider_id VARCHAR(32) NOT NULL PRIMARY KEY,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  icon VARCHAR(128) NULL,
  category VARCHAR(32) NULL,
  description VARCHAR(512) NULL,
  protocol VARCHAR(64) NOT NULL,
  base_url VARCHAR(512) NOT NULL,
  status VARCHAR(16) NOT NULL,
  key_status VARCHAR(16) NOT NULL,
  available INTEGER NOT NULL DEFAULT 0,
  health_status VARCHAR(16) NOT NULL,
  health_checked_at DATETIME NULL,
  models_synced_at DATETIME NULL,
  source_template VARCHAR(64) NULL,
  advanced_json TEXT NULL,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_provider_code UNIQUE (code)
);
CREATE INDEX idx_provider_status ON nm_provider (status);
CREATE INDEX idx_provider_category ON nm_provider (category);

CREATE TABLE nm_provider_credential (
  credential_id VARCHAR(32) NOT NULL PRIMARY KEY,
  provider_id VARCHAR(32) NOT NULL,
  name VARCHAR(128) NULL,
  secret_cipher TEXT NOT NULL,
  secret_hint VARCHAR(16) NULL,
  key_version INTEGER NOT NULL,
  weight INTEGER NOT NULL,
  priority INTEGER NULL,
  status VARCHAR(16) NOT NULL,
  expires_at DATETIME NULL,
  last_used_at DATETIME NULL,
  last_verified_at DATETIME NULL,
  extra_json TEXT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);
CREATE INDEX idx_pcred_provider_status ON nm_provider_credential (provider_id, status);

CREATE TABLE nm_provider_model (
  provider_model_id VARCHAR(32) NOT NULL PRIMARY KEY,
  provider_id VARCHAR(32) NOT NULL,
  upstream_model_id VARCHAR(256) NOT NULL,
  model_family VARCHAR(256) NOT NULL,
  display_name VARCHAR(256) NULL,
  series VARCHAR(64) NULL,
  context_window INTEGER NULL,
  max_output INTEGER NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_custom INTEGER NOT NULL DEFAULT 0,
  synced_at DATETIME NULL,
  config_json TEXT NULL,
  cost_price_book_code VARCHAR(64) NULL,
  cost_rate DECIMAL(12, 4) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_pmodel_provider_upstream UNIQUE (provider_id, upstream_model_id)
);
CREATE INDEX idx_pmodel_provider_enabled ON nm_provider_model (provider_id, enabled);
CREATE INDEX idx_pmodel_family_enabled ON nm_provider_model (model_family, enabled);
CREATE INDEX idx_pmodel_cost_book ON nm_provider_model (cost_price_book_code);

CREATE TABLE nm_price_book (
  price_book_id VARCHAR(32) NOT NULL PRIMARY KEY,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NULL,
  price_domain VARCHAR(32) NOT NULL,
  purpose VARCHAR(16) NOT NULL,
  version INTEGER NOT NULL,
  status VARCHAR(16) NOT NULL,
  currency VARCHAR(16) NOT NULL,
  effective_at DATETIME NULL,
  tiers_json TEXT NOT NULL,
  time_rules_json TEXT NULL,
  note VARCHAR(512) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_pbook_code_version UNIQUE (code, version)
);
CREATE INDEX idx_pbook_domain_purpose_status ON nm_price_book (price_domain, purpose, status, effective_at);

CREATE TABLE nm_route (
  route_id VARCHAR(32) NOT NULL PRIMARY KEY,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  alias VARCHAR(128) NOT NULL,
  remark VARCHAR(1024) NULL,
  type VARCHAR(16) NOT NULL,
  path VARCHAR(256) NULL,
  protocol VARCHAR(64) NULL,
  operation VARCHAR(64) NULL,
  strategy VARCHAR(32) NULL,
  status VARCHAR(16) NOT NULL,
  config_json TEXT NULL,
  current_route_version_id VARCHAR(32) NULL,
  published_at DATETIME NULL,
  published_by VARCHAR(64) NULL,
  has_unpublished_changes INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_route_code UNIQUE (code),
  CONSTRAINT uk_route_alias UNIQUE (alias)
);
CREATE INDEX idx_route_status ON nm_route (status);

CREATE TABLE nm_route_version (
  route_version_id VARCHAR(32) NOT NULL PRIMARY KEY,
  route_id VARCHAR(32) NOT NULL,
  version INTEGER NOT NULL,
  status VARCHAR(16) NOT NULL,
  snapshot_json TEXT NOT NULL,
  change_summary VARCHAR(512) NULL,
  based_on_version INTEGER NULL,
  created_by VARCHAR(64) NOT NULL,
  published_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_rver_route_version UNIQUE (route_id, version)
);
CREATE INDEX idx_rver_route_status ON nm_route_version (route_id, status);

CREATE TABLE nm_client (
  client_id VARCHAR(32) NOT NULL PRIMARY KEY,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NOT NULL,
  customer_name VARCHAR(128) NULL,
  gateway_type VARCHAR(32) NULL,
  gateway_type_label VARCHAR(64) NULL,
  description VARCHAR(512) NULL,
  external_protocols_json TEXT NULL,
  external_path VARCHAR(256) NULL,
  allow_model_list INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NULL,
  status VARCHAR(16) NOT NULL,
  expires_at DATETIME NULL,
  client_template_id VARCHAR(32) NULL,
  last_used_at DATETIME NULL,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_client_code UNIQUE (code)
);
CREATE INDEX idx_client_status ON nm_client (status);

CREATE TABLE nm_client_app_key (
  app_key_id VARCHAR(32) NOT NULL PRIMARY KEY,
  client_id VARCHAR(32) NOT NULL,
  name VARCHAR(128) NULL,
  secret_hash VARCHAR(256) NOT NULL,
  secret_hint VARCHAR(16) NULL,
  secret_version INTEGER NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL,
  expires_at DATETIME NULL,
  last_used_at DATETIME NULL,
  last_used_ip VARCHAR(64) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  rotated_at DATETIME NULL,
  revoked_at DATETIME NULL,
  updated_at DATETIME NOT NULL
);
CREATE INDEX idx_cak_client_status ON nm_client_app_key (client_id, status);

CREATE TABLE nm_client_template (
  client_template_id VARCHAR(32) NOT NULL PRIMARY KEY,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NULL,
  description VARCHAR(512) NULL,
  snapshot_json TEXT NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_ctemplate_code UNIQUE (code)
);

CREATE TABLE nm_request_log (
  request_log_id VARCHAR(32) NOT NULL PRIMARY KEY,
  request_id VARCHAR(64) NOT NULL,
  trace_id VARCHAR(64) NULL,
  source VARCHAR(16) NOT NULL,
  client_id VARCHAR(32) NULL,
  app_key_id VARCHAR(32) NULL,
  route_id VARCHAR(32) NULL,
  route_code VARCHAR(64) NULL,
  provider_model_id VARCHAR(32) NULL,
  model_family VARCHAR(256) NULL,
  provider_id VARCHAR(32) NULL,
  protocol_in VARCHAR(64) NULL,
  protocol_out VARCHAR(64) NULL,
  operation VARCHAR(64) NULL,
  stream INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL,
  http_status INTEGER NULL,
  error_code VARCHAR(64) NULL,
  error_type VARCHAR(64) NULL,
  latency_ms INTEGER NULL,
  ttft_ms INTEGER NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  failover INTEGER NOT NULL DEFAULT 0,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  total_tokens BIGINT NOT NULL DEFAULT 0,
  cost DECIMAL(20, 8) NULL,
  billed DECIMAL(20, 8) NULL,
  currency VARCHAR(16) NULL,
  priced INTEGER NOT NULL DEFAULT 0,
  requested_at DATETIME NOT NULL,
  completed_at DATETIME NULL,
  session_id VARCHAR(128) NULL,
  agent VARCHAR(128) NULL,
  project VARCHAR(128) NULL,
  subject_json TEXT NULL,
  usage_json TEXT NULL,
  cost_json TEXT NULL,
  trace_json TEXT NULL,
  meta_json TEXT NULL,
  detail_ref_json TEXT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_rlog_request_id UNIQUE (request_id)
);
CREATE INDEX idx_rlog_time ON nm_request_log (requested_at);
CREATE INDEX idx_rlog_client_time ON nm_request_log (client_id, requested_at);
CREATE INDEX idx_rlog_route_time ON nm_request_log (route_code, requested_at);
CREATE INDEX idx_rlog_family_time ON nm_request_log (model_family, requested_at);
CREATE INDEX idx_rlog_provider_model_time ON nm_request_log (provider_model_id, requested_at);
CREATE INDEX idx_rlog_provider_time ON nm_request_log (provider_id, requested_at);
CREATE INDEX idx_rlog_status_time ON nm_request_log (status, requested_at);
CREATE INDEX idx_rlog_trace ON nm_request_log (trace_id);
CREATE INDEX idx_rlog_session ON nm_request_log (session_id, requested_at);

CREATE TABLE nm_metric_aggregate (
  metric_aggregate_id VARCHAR(32) NOT NULL PRIMARY KEY,
  bucket VARCHAR(8) NOT NULL,
  bucket_start DATETIME NOT NULL,
  dimension_type VARCHAR(16) NOT NULL,
  dimension_key VARCHAR(128) NOT NULL,
  metrics_json TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_magg_bucket_type_key UNIQUE (bucket, bucket_start, dimension_type, dimension_key)
);

CREATE TABLE nm_limit_counter (
  counter_id VARCHAR(32) NOT NULL PRIMARY KEY,
  counter_key VARCHAR(256) NOT NULL,
  used DECIMAL(20, 8) NOT NULL,
  window_start DATETIME NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_limit_counter_key UNIQUE (counter_key)
);
CREATE INDEX idx_limit_counter_expires ON nm_limit_counter (expires_at);

CREATE TABLE nm_alert_rule (
  alert_rule_id VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  metric VARCHAR(64) NOT NULL,
  operator VARCHAR(16) NOT NULL,
  threshold DECIMAL(20, 8) NOT NULL,
  window_seconds INTEGER NOT NULL,
  dimension_json TEXT NULL,
  severity VARCHAR(16) NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  notify_channels_json TEXT NULL,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);

CREATE TABLE nm_alert_event (
  alert_event_id VARCHAR(32) NOT NULL PRIMARY KEY,
  alert_rule_id VARCHAR(32) NOT NULL,
  fingerprint VARCHAR(128) NOT NULL,
  status VARCHAR(16) NOT NULL,
  value DECIMAL(20, 8) NOT NULL,
  threshold DECIMAL(20, 8) NOT NULL,
  dimension_json TEXT NULL,
  started_at DATETIME NOT NULL,
  resolved_at DATETIME NULL,
  last_evaluated_at DATETIME NULL,
  summary VARCHAR(512) NULL,
  notify_state_json TEXT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);
CREATE INDEX idx_alert_event_rule_status ON nm_alert_event (alert_rule_id, status);
CREATE INDEX idx_alert_event_started ON nm_alert_event (started_at);

CREATE TABLE nm_plugin_instance (
  plugin_instance_id VARCHAR(32) NOT NULL PRIMARY KEY,
  plugin_id VARCHAR(128) NOT NULL,
  plugin_version VARCHAR(32) NULL,
  artifact_digest VARCHAR(128) NULL,
  instance_key VARCHAR(64) NOT NULL,
  display_name VARCHAR(128) NULL,
  status VARCHAR(16) NOT NULL,
  config_json TEXT NULL,
  secret_refs_json TEXT NULL,
  secret_cipher_json TEXT NULL,
  auth_json TEXT NULL,
  last_error VARCHAR(512) NULL,
  installed_at DATETIME NULL,
  configured_at DATETIME NULL,
  authorized_at DATETIME NULL,
  updated_by VARCHAR(64) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT uk_plugin_instance UNIQUE (plugin_id, instance_key)
);
CREATE INDEX idx_plugin_instance_status ON nm_plugin_instance (status);
CREATE INDEX idx_plugin_instance_version ON nm_plugin_instance (plugin_id, plugin_version);
