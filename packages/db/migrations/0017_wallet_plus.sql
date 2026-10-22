-- The existing immutable SGD ledger remains authoritative. Extra features store
-- provenance and drafts alongside it; no job is allowed to create an expense.
CREATE TABLE wallet_fx_rates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), currency varchar(3) NOT NULL,
 requested_date date NOT NULL, rate_date date NOT NULL, numerator numeric(30,0) NOT NULL CHECK(numerator>0),
 denominator numeric(30,0) NOT NULL CHECK(denominator>0), minor_digits smallint NOT NULL CHECK(minor_digits BETWEEN 0 AND 3),
 source text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(currency,requested_date)
);
CREATE TABLE wallet_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 group_id uuid REFERENCES groups(id) ON DELETE CASCADE, mime_type text NOT NULL CHECK(mime_type IN ('image/png','image/jpeg')),
 image_bytes bytea NOT NULL CHECK(octet_length(image_bytes)<=5242880),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','ready','failed')),
 ocr_text text, ocr_lines jsonb NOT NULL DEFAULT '[]', error text, attempts integer NOT NULL DEFAULT 0,
 started_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_receipts_pending ON wallet_receipts(status,created_at);
CREATE TABLE wallet_expense_details (
 expense_id uuid PRIMARY KEY REFERENCES expenses(id) ON DELETE CASCADE,
 category varchar(30) NOT NULL DEFAULT 'Other', receipt_id uuid REFERENCES wallet_receipts(id) ON DELETE SET NULL,
 currency varchar(3), original_minor integer CHECK(original_minor>0), rate_id uuid REFERENCES wallet_fx_rates(id),
 correction_reason text, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((currency IS NULL AND original_minor IS NULL AND rate_id IS NULL) OR (currency IS NOT NULL AND original_minor IS NOT NULL AND rate_id IS NOT NULL))
);
CREATE TABLE wallet_expense_keys (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, key text NOT NULL, body_hash text NOT NULL,
 expense_id uuid NOT NULL REFERENCES expenses(id) ON DELETE CASCADE, PRIMARY KEY(user_id,key)
);
CREATE TABLE wallet_budgets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 group_id uuid REFERENCES groups(id) ON DELETE CASCADE, request_id uuid REFERENCES activity_requests(id) ON DELETE CASCADE,
 category varchar(30), month varchar(7) NOT NULL CHECK(month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
 label varchar(80) NOT NULL, limit_cents integer NOT NULL CHECK(limit_cents>0),
 warning_percent integer NOT NULL DEFAULT 80 CHECK(warning_percent BETWEEN 1 AND 100), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_budgets_owner ON wallet_budgets(user_id,month);
CREATE TABLE wallet_split_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE, label varchar(80) NOT NULL,
 split jsonb NOT NULL, category varchar(30) NOT NULL DEFAULT 'Other', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wallet_recurring (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 label varchar(80) NOT NULL, cadence text NOT NULL CHECK(cadence IN ('weekly','monthly')),
 next_at timestamptz NOT NULL, paused boolean NOT NULL DEFAULT false, expense jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wallet_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 recurring_id uuid REFERENCES wallet_recurring(id) ON DELETE SET NULL, occurrence_at timestamptz,
 label varchar(80) NOT NULL, expense jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(recurring_id,occurrence_at)
);
CREATE TABLE wallet_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE, participant_ids jsonb NOT NULL,
 rows jsonb NOT NULL, expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wallet_import_rows (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
 fingerprint text NOT NULL, expense_id uuid NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
 PRIMARY KEY(user_id,group_id,fingerprint)
);
CREATE TABLE wallet_correction_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), expense_id uuid NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
 actor_id uuid REFERENCES users(id), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_corrections_expense ON wallet_correction_history(expense_id);
CREATE FUNCTION record_wallet_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN
  INSERT INTO wallet_correction_history(expense_id,actor_id,reason)
  VALUES(NEW.id,NEW.voided_by,coalesce(nullif(current_setting('app.expense_correction_reason',true),''),'Expense removed or corrected'));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER wallet_expense_correction_audit AFTER UPDATE OF voided_at ON expenses
 FOR EACH ROW EXECUTE FUNCTION record_wallet_correction();
