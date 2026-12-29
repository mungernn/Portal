-- Receipt transfer with a backdated demand notice (Dec 2026).
-- When the correct holding had no notice at the time of the wrongly entered payment (its first notice came later), the
-- Tax Daroga asks for a notice backdated to a chosen month instead of naming an existing notice. Its amount is worked
-- out as of that month (rebate / late fee / arrears penalty) and must equal the receipt. The notice is made only when
-- the Municipal Commissioner approves, inside the same transaction that settles it with the receipt - so it never stands
-- as an open, payable demand, and nothing is left behind when a transfer is rejected.

ALTER TABLE receipt_transfers ALTER COLUMN to_demand_no DROP NOT NULL;
ALTER TABLE receipt_transfers ADD COLUMN IF NOT EXISTS backdate_month DATE;   -- first day of the month the notice is dated in
DO $$ BEGIN
  ALTER TABLE receipt_transfers ADD CONSTRAINT receipt_transfer_notice_or_backdate CHECK (to_demand_no IS NOT NULL OR backdate_month IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A backdated notice: notice_date is the date it is worked out as of; these record why and when it was really made.
ALTER TABLE demand_notices ADD COLUMN IF NOT EXISTS backdated_for_receipt VARCHAR(40);
ALTER TABLE demand_notices ADD COLUMN IF NOT EXISTS backdated_created_at TIMESTAMPTZ;

-- Once decided, a transfer may still have filled in, once each: what the approval undid (from_paid_till_*) and the
-- number of the backdated notice made at approval (to_demand_no).
CREATE OR REPLACE FUNCTION receipt_transfers_permanent() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A receipt transfer record is permanent - it cannot be deleted.'; END IF;
  IF OLD.status <> 'pending' AND (
       (to_jsonb(NEW) - 'from_paid_till_before' - 'from_paid_till_after' - 'to_demand_no')
         IS DISTINCT FROM (to_jsonb(OLD) - 'from_paid_till_before' - 'from_paid_till_after' - 'to_demand_no')
       OR (OLD.from_paid_till_after IS NOT NULL AND NEW.from_paid_till_after IS DISTINCT FROM OLD.from_paid_till_after)
       OR (OLD.from_paid_till_before IS NOT NULL AND NEW.from_paid_till_before IS DISTINCT FROM OLD.from_paid_till_before)
       OR (OLD.to_demand_no IS NOT NULL AND NEW.to_demand_no IS DISTINCT FROM OLD.to_demand_no)) THEN
    RAISE EXCEPTION 'A decided receipt transfer cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
