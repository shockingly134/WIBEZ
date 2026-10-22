CREATE TABLE assistant_settings (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 memory_enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE assistant_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title varchar(100) NOT NULL DEFAULT 'New conversation', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_conversations_owner_idx ON assistant_conversations(user_id, updated_at DESC);
CREATE TABLE assistant_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
 role varchar(12) NOT NULL CHECK(role IN ('user','assistant')), content text NOT NULL CHECK(length(content) <= 16000),
 refs jsonb NOT NULL DEFAULT '[]', client_nonce uuid, response_to uuid UNIQUE REFERENCES assistant_messages(id) ON DELETE CASCADE,
 generation_status varchar(12) NOT NULL DEFAULT 'complete' CHECK(generation_status IN ('pending','complete','failed')),
 generation_error varchar(300), generation_attempt integer NOT NULL DEFAULT 1, context_groups jsonb NOT NULL DEFAULT '[]',
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(conversation_id,client_nonce)
);
CREATE INDEX assistant_messages_thread_idx ON assistant_messages(conversation_id, created_at);
CREATE TABLE assistant_memory (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 content varchar(1000) NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_memory_owner_idx ON assistant_memory(user_id);
CREATE TABLE assistant_actions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 conversation_id uuid REFERENCES assistant_conversations(id) ON DELETE CASCADE,
 kind varchar(24) NOT NULL CHECK(kind IN ('group_message','plan_create','plan_update','calendar_sync','expense_draft')),
 payload jsonb NOT NULL, status varchar(16) NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','processing','applied','rejected')),
 revision integer NOT NULL DEFAULT 1, result jsonb, error text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_actions_owner_idx ON assistant_actions(user_id,created_at DESC);
CREATE TABLE calendar_oauth_states (
 state_hash varchar(64) PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 verifier_cipher text NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE calendar_connections (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, refresh_token_cipher text NOT NULL,
 scopes text NOT NULL, connected_at timestamptz NOT NULL DEFAULT now(), last_error varchar(100), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE calendar_managed_events (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL REFERENCES activity_requests(id) ON DELETE CASCADE,
 google_event_id varchar(100) NOT NULL, synced_plan_updated_at timestamptz,
 sync_status varchar(16) NOT NULL DEFAULT 'pending' CHECK(sync_status IN ('pending','synced','error','removed')),
 last_error varchar(100), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,request_id), UNIQUE(user_id,google_event_id)
);
