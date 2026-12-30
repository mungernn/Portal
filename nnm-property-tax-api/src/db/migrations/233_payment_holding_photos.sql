-- Photo of the holding taken when the agency operator collects holding tax (Dec 2026): mandatory before the payment
-- is accepted (a government office building excepted), kept with the receipt for ever.
CREATE TABLE IF NOT EXISTS payment_holding_photos (
  receipt_no            VARCHAR(32) PRIMARY KEY REFERENCES transactions(receipt_no) ON UPDATE CASCADE,
  holding_no            VARCHAR(32) NOT NULL,
  photo_path            TEXT NOT NULL,
  taken_by_username     VARCHAR(100) NOT NULL,
  taken_by_name         VARCHAR(255) NOT NULL,
  taken_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_holding_photos_holding ON payment_holding_photos (holding_no);

CREATE OR REPLACE FUNCTION payment_holding_photos_permanent() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A collection photo is permanent - it cannot be deleted.'; END IF;
  IF (to_jsonb(NEW) - 'receipt_no' - 'holding_no') IS DISTINCT FROM (to_jsonb(OLD) - 'receipt_no' - 'holding_no') THEN
    RAISE EXCEPTION 'A collection photo cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS payment_holding_photos_permanent ON payment_holding_photos;
CREATE TRIGGER payment_holding_photos_permanent BEFORE UPDATE OR DELETE ON payment_holding_photos
  FOR EACH ROW EXECUTE FUNCTION payment_holding_photos_permanent();
