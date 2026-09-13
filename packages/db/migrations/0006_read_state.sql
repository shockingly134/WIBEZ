-- 0006_read_state.sql
--
-- The groups list is the app's home screen, and right now it shows a name and a
-- member count — which is a directory, not a home screen. Every chat app people
-- already use shows the last thing said and whether they have seen it, because
-- that is what makes a list worth opening.
--
-- Read state is per member per thread. It lives here rather than in the message
-- store because it is exactly the kind of thing you query and join on, and it
-- outlives the development chat transport.
CREATE TABLE thread_reads (
  thread_id  UUID        NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (thread_id, user_id)
);
