-- 0001_initial.down.sql
DROP TABLE IF EXISTS booking_requests CASCADE;
DROP TABLE IF EXISTS messages CASCADE;
DROP TABLE IF EXISTS group_members CASCADE;
DROP TABLE IF EXISTS groups CASCADE;
DROP TYPE  IF EXISTS booking_request_status CASCADE;
DROP FUNCTION IF EXISTS guard_booking_request_status() CASCADE;
DROP FUNCTION IF EXISTS transition_request(UUID, booking_request_status, UUID) CASCADE;
