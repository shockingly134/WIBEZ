-- Legacy and seeded accounts must prove control of email before linking Google.
-- New registrations and verified recovery mark this in their existing transaction.
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
