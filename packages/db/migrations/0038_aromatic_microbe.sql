CREATE TABLE IF NOT EXISTS "provider_monthly_usage" (
	"key_hash" text NOT NULL,
	"month" text NOT NULL,
	"reserved_credits" integer DEFAULT 0 NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "provider_monthly_usage_key_hash_month_pk" PRIMARY KEY("key_hash","month")
);
