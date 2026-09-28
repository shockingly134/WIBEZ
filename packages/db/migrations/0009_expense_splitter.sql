-- 0009_expense_splitter.sql
--
-- The money splitter: group expenses, per-member shares, and member-to-member
-- settlements.
--
-- Postgres owns the allocation invariant the same way it owns the queue state
-- machine (0001_queue_guard.sql, CLAUDE.md rule 5):
--
--   * the shares of an expense sum to the expense total, exactly, always
--   * an expense with no shares at all does not exist
--   * an expense is immutable in every field that affects money
--
-- Error codes, mapped to API errors by apps/api/src/services/expenses.ts:
--   P0010 shares do not sum      P0011 expense is immutable

-- ── ENUMS ────────────────────────────────────────────────────────────────────
-- All six split modes now: a new enum value cannot be used in the transaction
-- that adds it, so declaring them later would cost a migration each.
CREATE TYPE expense_split_mode AS ENUM
  ('equal', 'exact', 'percent', 'shares', 'adjustment', 'itemised');
--> statement-breakpoint

-- 'member' — one member paid, the others owe them; WIBEZ holds nothing.
-- 'wibez'  — each member paid WIBEZ directly; no member-to-member debt exists.
CREATE TYPE expense_collector AS ENUM ('member', 'wibez');
--> statement-breakpoint

CREATE TYPE settlement_status AS ENUM ('claimed', 'confirmed', 'disputed', 'cancelled');
--> statement-breakpoint

CREATE TYPE payout_proxy_kind AS ENUM ('mobile', 'uen');
--> statement-breakpoint

-- ── EXPENSES ─────────────────────────────────────────────────────────────────
CREATE TABLE expenses (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  request_id      UUID REFERENCES activity_requests(id) ON DELETE SET NULL,
  collected_by    expense_collector NOT NULL DEFAULT 'member',
  paid_by         UUID REFERENCES users(id),
  created_by      UUID NOT NULL REFERENCES users(id),
  description     VARCHAR(140) NOT NULL,
  total_cents     INTEGER NOT NULL,
  split_mode      expense_split_mode NOT NULL,
  split_input     JSONB NOT NULL DEFAULT '{}'::jsonb,
  rounding_offset INTEGER NOT NULL DEFAULT 0,
  spent_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  supersedes      UUID REFERENCES expenses(id) ON DELETE SET NULL,
  voided_at       TIMESTAMPTZ,
  voided_by       UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- A refund is its own expense with the direction reversed, never a negative
  -- one: a negative total makes "no share may be negative" unsatisfiable.
  CONSTRAINT expenses_total_positive CHECK (total_cents > 0),

  -- Somebody is out of pocket if and only if a member paid. When WIBEZ
  -- collected, no member is owed anything and there is nobody to name.
  CONSTRAINT expenses_payer_matches_collector CHECK (
    (collected_by = 'member' AND paid_by IS NOT NULL) OR
    (collected_by = 'wibez'  AND paid_by IS NULL)
  )
);
--> statement-breakpoint

CREATE INDEX expenses_group_idx   ON expenses (group_id, spent_at);--> statement-breakpoint
CREATE INDEX expenses_request_idx ON expenses (request_id);--> statement-breakpoint
CREATE INDEX expenses_paid_by_idx ON expenses (paid_by);--> statement-breakpoint
CREATE INDEX expenses_live_idx    ON expenses (group_id, spent_at)
  WHERE voided_at IS NULL;--> statement-breakpoint

CREATE TABLE expense_shares (
  expense_id   UUID NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  input_value  INTEGER,
  payment_id   UUID REFERENCES payments(id) ON DELETE SET NULL,
  PRIMARY KEY (expense_id, user_id),
  CONSTRAINT expense_shares_non_negative CHECK (amount_cents >= 0)
);
--> statement-breakpoint

CREATE INDEX expense_shares_user_idx ON expense_shares (user_id);--> statement-breakpoint

-- ── THE ALLOCATION INVARIANT ────────────────────────────────────────────────
-- A CHECK cannot span rows, so this is a trigger. It has to be DEFERRABLE
-- INITIALLY DEFERRED and nothing else works:
--
--   * a per-row AFTER trigger raises after the first of six share rows, when
--     the sum is legitimately short
--   * an AFTER STATEMENT trigger passes one multi-row INSERT but fails six
--     separate inserts in one transaction — it constrains the shape of the
--     call rather than the data
--   * a stored shares_total column just creates a second number that can
--     disagree with the first
--
-- Deferred, it fires once per row at COMMIT, by which point the whole expense
-- is present however the caller chose to write it.
CREATE OR REPLACE FUNCTION check_expense_shares_sum()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_expense_id UUID := COALESCE(NEW.expense_id, OLD.expense_id);
  v_total      INTEGER;
  v_shares     INTEGER;
BEGIN
  SELECT total_cents INTO v_total FROM expenses WHERE id = v_expense_id;
  -- Cascade-deleted inside this transaction. There is nothing left to constrain.
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT COALESCE(SUM(amount_cents), 0) INTO v_shares
    FROM expense_shares WHERE expense_id = v_expense_id;

  IF v_shares <> v_total THEN
    RAISE EXCEPTION
      'Shares for expense % sum to % cents but the expense is % cents',
      v_expense_id, v_shares, v_total
      USING ERRCODE = 'P0010';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER expense_shares_sum_guard
  AFTER INSERT OR UPDATE OR DELETE ON expense_shares
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION check_expense_shares_sum();
--> statement-breakpoint

-- The hole the trigger above leaves on its own: an INSERT INTO expenses with no
-- share rows never touches expense_shares, so nothing ever checks it. This one
-- catches the shareless expense at COMMIT.
CREATE OR REPLACE FUNCTION check_expense_has_shares()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_shares INTEGER;
BEGIN
  SELECT COALESCE(SUM(amount_cents), 0) INTO v_shares
    FROM expense_shares WHERE expense_id = NEW.id;

  IF v_shares <> NEW.total_cents THEN
    RAISE EXCEPTION
      'Shares for expense % sum to % cents but the expense is % cents',
      NEW.id, v_shares, NEW.total_cents
      USING ERRCODE = 'P0010';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER expense_has_shares_guard
  AFTER INSERT ON expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION check_expense_has_shares();
--> statement-breakpoint

-- ── IMMUTABILITY ─────────────────────────────────────────────────────────────
-- Same rule as receipts (CLAUDE.md rule 8): a correction is a new row that
-- supersedes the old one, never an edit. Editing a total after somebody has
-- settled against it silently rewrites what they agreed to pay.
CREATE OR REPLACE FUNCTION guard_expense_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.total_cents  IS DISTINCT FROM OLD.total_cents
  OR NEW.split_mode   IS DISTINCT FROM OLD.split_mode
  OR NEW.paid_by      IS DISTINCT FROM OLD.paid_by
  OR NEW.collected_by IS DISTINCT FROM OLD.collected_by
  OR NEW.group_id     IS DISTINCT FROM OLD.group_id THEN
    RAISE EXCEPTION
      'Expenses are immutable. Supersede it with a revision instead of editing it.'
      USING ERRCODE = 'P0011';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER expense_immutable_guard
  BEFORE UPDATE ON expenses
  FOR EACH ROW
  EXECUTE FUNCTION guard_expense_immutable();
--> statement-breakpoint

-- ── SETTLEMENTS ──────────────────────────────────────────────────────────────
-- No expense_id, on purpose. A settlement settles a balance, so correcting an
-- expense can never orphan one and nobody can over-settle a single bill.
CREATE TABLE settlements (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  from_user_id    UUID NOT NULL REFERENCES users(id),
  to_user_id      UUID NOT NULL REFERENCES users(id),
  amount_cents    INTEGER NOT NULL,
  status          settlement_status NOT NULL DEFAULT 'claimed',
  method          VARCHAR(20) NOT NULL DEFAULT 'paynow',
  reference       VARCHAR(25),
  note            TEXT,
  idempotency_key VARCHAR(64),
  claimed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at    TIMESTAMPTZ,
  disputed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT settlements_positive       CHECK (amount_cents > 0),
  CONSTRAINT settlements_distinct_party CHECK (from_user_id <> to_user_id)
);
--> statement-breakpoint

CREATE INDEX settlements_group_idx ON settlements (group_id, created_at);--> statement-breakpoint
CREATE INDEX settlements_pair_idx  ON settlements (from_user_id, to_user_id);--> statement-breakpoint

-- Two taps on "I sent it" are one settlement.
CREATE UNIQUE INDEX settlements_idempotency_key
  ON settlements (group_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
--> statement-breakpoint

-- ── PAYOUT PROXIES ───────────────────────────────────────────────────────────
-- Not users.phone. That number is nullable, unverified outside matchmaking,
-- nulled on account deletion, and documented as never shown to other users;
-- inheriting it would send real money to a mistyped number. This one is entered
-- deliberately, and shared_at is the revocable consent to show it to the group.
CREATE TABLE payout_proxies (
  user_id      UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  kind         payout_proxy_kind NOT NULL,
  value        VARCHAR(32) NOT NULL,
  display_name VARCHAR(60),
  shared_at    TIMESTAMPTZ,
  verified_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
--> statement-breakpoint

-- ── GROUP SETTING ────────────────────────────────────────────────────────────
-- Off by default: simplification invents debts between people who never
-- transacted, which is the group's call to make and not ours.
ALTER TABLE groups
  ADD COLUMN simplify_debts BOOLEAN NOT NULL DEFAULT FALSE;
