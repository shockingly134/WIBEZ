-- Saved conversion provenance belongs to the payment, not a mutable rate cache.
ALTER TABLE settlements ADD COLUMN foreign_payment jsonb;
--> statement-breakpoint
ALTER TABLE settlements ADD CONSTRAINT settlement_foreign_shape CHECK (
  foreign_payment IS NULL OR coalesce((
    method IN ('cash', 'other') AND jsonb_typeof(foreign_payment) = 'object'
    AND foreign_payment ?& ARRAY['currency','amount_minor','rate_id','payment_date','rate_date','numerator','denominator','minor_digits','source']
    AND (foreign_payment->>'currency') ~ '^[A-Z]{3}$' AND (foreign_payment->>'currency') <> 'SGD'
    AND (foreign_payment->>'amount_minor') ~ '^[1-9][0-9]*$'
    AND (foreign_payment->>'amount_minor')::numeric <= 2147483647
    AND (foreign_payment->>'minor_digits') IN ('0','1','2','3')
    AND (foreign_payment->>'numerator') ~ '^[1-9][0-9]*$'
    AND (foreign_payment->>'denominator') ~ '^[1-9][0-9]*$'
    AND amount_cents = floor(
      ((foreign_payment->>'amount_minor')::numeric * (foreign_payment->>'numerator')::numeric * 100)
      / ((foreign_payment->>'denominator')::numeric * power(10::numeric,(foreign_payment->>'minor_digits')::int)) + 0.5
    )
  ), false)
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_settlement_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('confirmed', 'cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Confirmed and cancelled settlements are terminal' USING ERRCODE = 'P0012';
  END IF;
  IF (NEW.group_id, NEW.from_user_id, NEW.to_user_id, NEW.amount_cents, NEW.method, NEW.idempotency_key, NEW.foreign_payment)
      IS DISTINCT FROM
     (OLD.group_id, OLD.from_user_id, OLD.to_user_id, OLD.amount_cents, OLD.method, OLD.idempotency_key, OLD.foreign_payment) THEN
    RAISE EXCEPTION 'Settlement monetary details are immutable' USING ERRCODE = 'P0012';
  END IF;
  RETURN NEW;
END $$;
