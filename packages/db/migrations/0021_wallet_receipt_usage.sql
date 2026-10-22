-- A deletion must never reset the daily OCR quota. Serialize uploads per user
-- and retain the usage separately from removable private image bytes.
CREATE TABLE wallet_receipt_usage (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day date NOT NULL, uploads integer NOT NULL DEFAULT 0 CHECK(uploads BETWEEN 0 AND 20),
 PRIMARY KEY(user_id,day)
);
INSERT INTO wallet_receipt_usage(user_id,day,uploads)
 SELECT user_id,(created_at AT TIME ZONE 'Asia/Singapore')::date,least(count(*),20)::int
 FROM wallet_receipts GROUP BY user_id,(created_at AT TIME ZONE 'Asia/Singapore')::date;
