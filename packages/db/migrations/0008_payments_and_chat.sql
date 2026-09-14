-- 0008_payments_and_chat.sql

-- ── Payments ────────────────────────────────────────────────────────────────
-- PayNow is push-based: the payer's bank moves the money and tells nobody here.
-- Until a bank feed exists, an admin confirms receipt against their statement,
-- so every payment records who said it arrived and when. `reference` is what
-- they match against, and it is unique so two groups can never collide.
ALTER TABLE payments
  ADD COLUMN reference VARCHAR(25),
  ADD COLUMN qr_payload TEXT,
  ADD COLUMN confirmed_by UUID REFERENCES users(id),
  ADD COLUMN confirmed_at TIMESTAMPTZ,
  ADD COLUMN payer_note TEXT;--> statement-breakpoint

CREATE UNIQUE INDEX payments_reference_key ON payments (reference)
  WHERE reference IS NOT NULL;--> statement-breakpoint

-- ── Chat ────────────────────────────────────────────────────────────────────
-- Replies, edits, deletes and pins. Still the development store; Firestore
-- takes all of this over, which is why the columns mirror what a Firestore
-- document would hold rather than inventing a relational shape for it.
ALTER TABLE dev_messages
  ADD COLUMN reply_to UUID REFERENCES dev_messages(id) ON DELETE SET NULL,
  ADD COLUMN edited_at TIMESTAMPTZ,
  ADD COLUMN deleted_at TIMESTAMPTZ,
  ADD COLUMN pinned_at TIMESTAMPTZ,
  ADD COLUMN pinned_by UUID REFERENCES users(id),
  ADD COLUMN attachment_url TEXT,
  ADD COLUMN mentions UUID[] NOT NULL DEFAULT '{}';--> statement-breakpoint

CREATE INDEX dev_messages_pinned_idx ON dev_messages (thread_id, pinned_at)
  WHERE pinned_at IS NOT NULL;--> statement-breakpoint

-- Typing is ephemeral by nature: a row with a timestamp, read with a short
-- window, never cleaned up on a schedule because a stale row is simply old.
CREATE TABLE dev_typing (
  thread_id  UUID        NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (thread_id, user_id)
);
