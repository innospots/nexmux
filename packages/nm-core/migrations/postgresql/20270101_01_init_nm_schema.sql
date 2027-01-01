-- Nexmux core schema (logical id: 20270101_01_init_nm_schema)
-- PostgreSQL dialect (production / multi-instance).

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
  available BOOLEAN NOT NULL DEFAULT FALSE,
  health_status VARCHAR(16) NOT NULL,
  health_checked_at TIMESTAMPTZ(3) NULL,
  models_synced_at TIMESTAMPTZ(3) NULL,
  source_template VARCHAR(64) NULL,
  advanced_json JSONB NULL,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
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
  expires_at TIMESTAMPTZ(3) NULL,
  last_used_at TIMESTAMPTZ(3) NULL,
  last_verified_at TIMESTAMPTZ(3) NULL,
  extra_json JSONB NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL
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
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_custom BOOLEAN NOT NULL DEFAULT FALSE,
  synced_at TIMESTAMPTZ(3) NULL,
  config_json JSONB NULL,
  cost_price_book_code VARCHAR(64) NULL,
  cost_rate NUMERIC(12, 4) NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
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
  effective_at TIMESTAMPTZ(3) NULL,
  tiers_json JSONB NOT NULL,
  time_rules_json JSONB NULL,
  note VARCHAR(512) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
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
  config_json JSONB NULL,
  current_route_version_id VARCHAR(32) NULL,
  published_at TIMESTAMPTZ(3) NULL,
  published_by VARCHAR(64) NULL,
  has_unpublished_changes BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT uk_route_code UNIQUE (code),
  CONSTRAINT uk_route_alias UNIQUE (alias)
);
CREATE INDEX idx_route_status ON nm_route (status);

CREATE TABLE nm_route_version (
  route_version_id VARCHAR(32) NOT NULL PRIMARY KEY,
  route_id VARCHAR(32) NOT NULL,
  version INTEGER NOT NULL,
  status VARCHAR(16) NOT NULL,
  snapshot_json JSONB NOT NULL,
  change_summary VARCHAR(512) NULL,
  based_on_version INTEGER NULL,
  created_by VARCHAR(64) NOT NULL,
  published_at TIMESTAMPTZ(3) NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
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
  external_protocols_json JSONB NULL,
  external_path VARCHAR(256) NULL,
  allow_model_list BOOLEAN NOT NULL DEFAULT FALSE,
  config_json JSONB NULL,
  status VARCHAR(16) NOT NULL,
  expires_at TIMESTAMPTZ(3) NULL,
  client_template_id VARCHAR(32) NULL,
  last_used_at TIMESTAMPTZ(3) NULL,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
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
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(16) NOT NULL,
  expires_at TIMESTAMPTZ(3) NULL,
  last_used_at TIMESTAMPTZ(3) NULL,
  last_used_ip VARCHAR(64) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  rotated_at TIMESTAMPTZ(3) NULL,
  revoked_at TIMESTAMPTZ(3) NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX idx_cak_client_status ON nm_client_app_key (client_id, status);

CREATE TABLE nm_client_template (
  client_template_id VARCHAR(32) NOT NULL PRIMARY KEY,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(128) NULL,
  description VARCHAR(512) NULL,
  snapshot_json JSONB NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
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
  stream BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(16) NOT NULL,
  http_status INTEGER NULL,
  error_code VARCHAR(64) NULL,
  error_type VARCHAR(64) NULL,
  latency_ms INTEGER NULL,
  ttft_ms INTEGER NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  failover BOOLEAN NOT NULL DEFAULT FALSE,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  total_tokens BIGINT NOT NULL DEFAULT 0,
  cost NUMERIC(20, 8) NULL,
  billed NUMERIC(20, 8) NULL,
  currency VARCHAR(16) NULL,
  priced BOOLEAN NOT NULL DEFAULT FALSE,
  requested_at TIMESTAMPTZ(3) NOT NULL,
  completed_at TIMESTAMPTZ(3) NULL,
  session_id VARCHAR(128) NULL,
  agent VARCHAR(128) NULL,
  project VARCHAR(128) NULL,
  subject_json JSONB NULL,
  usage_json JSONB NULL,
  cost_json JSONB NULL,
  trace_json JSONB NULL,
  meta_json JSONB NULL,
  detail_ref_json JSONB NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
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
  bucket_start TIMESTAMPTZ(3) NOT NULL,
  dimension_type VARCHAR(16) NOT NULL,
  dimension_key VARCHAR(128) NOT NULL,
  metrics_json JSONB NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT uk_magg_bucket_type_key UNIQUE (bucket, bucket_start, dimension_type, dimension_key)
);

CREATE TABLE nm_limit_counter (
  counter_id VARCHAR(32) NOT NULL PRIMARY KEY,
  counter_key VARCHAR(256) NOT NULL,
  used NUMERIC(20, 8) NOT NULL,
  window_start TIMESTAMPTZ(3) NOT NULL,
  expires_at TIMESTAMPTZ(3) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT uk_limit_counter_key UNIQUE (counter_key)
);
CREATE INDEX idx_limit_counter_expires ON nm_limit_counter (expires_at);

CREATE TABLE nm_alert_rule (
  alert_rule_id VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  metric VARCHAR(64) NOT NULL,
  operator VARCHAR(16) NOT NULL,
  threshold NUMERIC(20, 8) NOT NULL,
  window_seconds INTEGER NOT NULL,
  dimension_json JSONB NULL,
  severity VARCHAR(16) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  notify_channels_json JSONB NULL,
  created_by VARCHAR(64) NOT NULL,
  updated_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL
);

CREATE TABLE nm_alert_event (
  alert_event_id VARCHAR(32) NOT NULL PRIMARY KEY,
  alert_rule_id VARCHAR(32) NOT NULL,
  fingerprint VARCHAR(128) NOT NULL,
  status VARCHAR(16) NOT NULL,
  value NUMERIC(20, 8) NOT NULL,
  threshold NUMERIC(20, 8) NOT NULL,
  dimension_json JSONB NULL,
  started_at TIMESTAMPTZ(3) NOT NULL,
  resolved_at TIMESTAMPTZ(3) NULL,
  last_evaluated_at TIMESTAMPTZ(3) NULL,
  summary VARCHAR(512) NULL,
  notify_state_json JSONB NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL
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
  config_json JSONB NULL,
  secret_refs_json JSONB NULL,
  secret_cipher_json JSONB NULL,
  auth_json JSONB NULL,
  last_error VARCHAR(512) NULL,
  installed_at TIMESTAMPTZ(3) NULL,
  configured_at TIMESTAMPTZ(3) NULL,
  authorized_at TIMESTAMPTZ(3) NULL,
  updated_by VARCHAR(64) NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT uk_plugin_instance UNIQUE (plugin_id, instance_key)
);
CREATE INDEX idx_plugin_instance_status ON nm_plugin_instance (status);
CREATE INDEX idx_plugin_instance_version ON nm_plugin_instance (plugin_id, plugin_version);
