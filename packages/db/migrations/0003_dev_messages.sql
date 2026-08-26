-- 0003_dev_messages.sql
--
-- DEVELOPMENT SCAFFOLDING. Firestore owns chat messages (ARCHITECTURE §1) — this
-- table is not that, and must never become that.
--
-- It exists so the chat UI can be built and used before a Firebase project is
-- available. The API routes that touch it are gated on the same flag as the dev
-- account switcher, so they cannot exist in a production deployment, and the
-- name is deliberately unmistakable.
--
-- Deleted in Sprint 1 once Firestore is wired.
CREATE TABLE dev_messages (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id  UUID        NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author_id  UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT        NOT NULL,
  kind       VARCHAR(20) NOT NULL DEFAULT 'text'
             CHECK (kind IN ('text', 'host', 'system')),
  meta       JSONB       NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);--> statement-breakpoint

CREATE INDEX dev_messages_thread_idx ON dev_messages (thread_id, created_at DESC);
