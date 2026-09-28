-- 0004_dev_reactions.sql
--
-- DEVELOPMENT SCAFFOLDING, like `dev_messages` before it. Reactions live with
-- the message, so in production they are a field on the Firestore document, not
-- a table. This exists so the behaviour can be built and used now, and goes
-- when Firestore lands.
CREATE TABLE dev_message_reactions (
  message_id UUID        NOT NULL REFERENCES dev_messages(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- One reaction per person per message. Tapping a different emoji replaces the
  -- old one rather than stacking, which is what every chat app does.
  PRIMARY KEY (message_id, user_id)
);--> statement-breakpoint

CREATE INDEX dev_message_reactions_message_idx ON dev_message_reactions (message_id);
