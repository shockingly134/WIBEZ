CREATE TABLE durable_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind varchar(80) NOT NULL,
  idempotency_key varchar(240) NOT NULL UNIQUE, payload jsonb NOT NULL DEFAULT '{}',
  status varchar(16) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','dead','cancelled')),
  run_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  lease_until timestamptz, lease_owner uuid, last_error varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
  CHECK (octet_length(payload::text) <= 65536)
);
CREATE INDEX durable_jobs_due_idx ON durable_jobs(run_at) WHERE status IN ('queued','running');
CREATE TABLE notification_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  settings jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  installation_id uuid NOT NULL UNIQUE, token text NOT NULL UNIQUE,
  platform varchar(10) NOT NULL CHECK (platform IN ('ios','android')),
  enabled boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_user_idx ON push_devices(user_id) WHERE enabled;
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category varchar(20) NOT NULL CHECK (category IN ('plan','chat','expense','assistant')),
  title varchar(140) NOT NULL, body varchar(700) NOT NULL,
  group_id uuid REFERENCES groups(id) ON DELETE CASCADE,
  request_id uuid REFERENCES activity_requests(id) ON DELETE CASCADE,
  url varchar(300), dedupe_key varchar(240) NOT NULL,
  proactive boolean NOT NULL DEFAULT false,
  scheduled_for timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
  delivered_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,dedupe_key)
);
CREATE INDEX notifications_user_created_idx ON notifications(user_id,created_at DESC);
CREATE TABLE notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
  status varchar(20) NOT NULL CHECK (status IN ('sending','accepted','delivered','failed','unknown')),
  ticket_id text, error_code varchar(80), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(notification_id,device_id)
);
CREATE TABLE notification_daily_usage (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, day date NOT NULL,
  proactive_count integer NOT NULL DEFAULT 0, PRIMARY KEY(user_id,day)
);
CREATE TABLE plan_reminder_snapshots (
  request_id uuid PRIMARY KEY REFERENCES activity_requests(id) ON DELETE CASCADE,
  signature text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
