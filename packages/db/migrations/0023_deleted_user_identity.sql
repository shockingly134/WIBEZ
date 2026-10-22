-- A tombstone must retain the user's ID for ledger/attendance history, but
-- does not need a login identity. Active accounts still require one.
ALTER TABLE users DROP CONSTRAINT users_has_an_identity;
ALTER TABLE users ADD CONSTRAINT users_has_an_identity
 CHECK(deleted_at IS NOT NULL OR firebase_uid IS NOT NULL OR email IS NOT NULL);
