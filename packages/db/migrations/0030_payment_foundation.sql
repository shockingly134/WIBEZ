-- P2P intents are instructions, never ledger entries. Only settlements affect balances.
CREATE TABLE peer_payment_intents (
 id uuid PRIMARY KEY, group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
 from_user_id uuid NOT NULL REFERENCES users(id), to_user_id uuid NOT NULL REFERENCES users(id),
 amount_cents integer NOT NULL CHECK(amount_cents>0), reference varchar(25) NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 CHECK(from_user_id<>to_user_id)
);
CREATE INDEX peer_payment_intents_lookup ON peer_payment_intents(group_id,from_user_id,to_user_id,amount_cents);
ALTER TABLE settlements ADD COLUMN intent_id uuid UNIQUE REFERENCES peer_payment_intents(id);
CREATE TABLE payment_customers (
 user_id uuid PRIMARY KEY REFERENCES users(id), stripe_customer_id text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TYPE payment_rail ADD VALUE IF NOT EXISTS 'card';
ALTER TABLE payments ADD COLUMN collection_mode text NOT NULL DEFAULT 'single' CHECK(collection_mode IN('single','per_member'));
UPDATE payments p SET collection_mode='per_member' WHERE EXISTS(SELECT 1 FROM expense_shares es WHERE es.payment_id=p.id);
CREATE TABLE merchant_checkouts (
 id uuid PRIMARY KEY, payment_id uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id), quote_id uuid NOT NULL REFERENCES quotes(id),
 idempotency_key varchar(100) NOT NULL, stripe_session_id text UNIQUE, url text,
 status text NOT NULL DEFAULT 'creating' CHECK(status IN('creating','open','paid','expired','failed')),
 amount_cents integer NOT NULL CHECK(amount_cents>0), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,idempotency_key)
);
CREATE UNIQUE INDEX merchant_checkout_active_payment ON merchant_checkouts(payment_id) WHERE status IN('creating','open');
