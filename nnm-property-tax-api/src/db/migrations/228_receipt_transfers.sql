-- Receipt transfer to the correct holding (Dec 2026). A payment taken against a wrong holding number (e.g. 480 typed
-- for 408, with 408's details entered under 480) is moved - the SAME receipt number - to the correct holding, settling
-- a demand notice generated for it whose amount equals the receipt exactly. The wrongly credited holding is restored to
-- unpaid (paid-till years back, its notice from the wrong entry cancelled) so a fresh notice can be raised for it.
-- Entered by the Tax Daroga with a reason, approved by the Municipal Commissioner. Kept for ever.
CREATE TABLE IF NOT EXISTS receipt_transfers (
  id                    BIGSERIAL PRIMARY KEY,
  receipt_no            TEXT NOT NULL,
  from_holding_no       VARCHAR(32) NOT NULL,
  from_demand_no        TEXT,
  to_holding_no         VARCHAR(32) NOT NULL,
  to_demand_no          TEXT NOT NULL,
  amount                NUMERIC(14,2) NOT NULL,
  reason                TEXT NOT NULL,
  status                VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  entered_by_username   VARCHAR(64) NOT NULL,
  entered_by_name       VARCHAR(255) NOT NULL,
  entered_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by_username   VARCHAR(64),
  decided_by_name       VARCHAR(255),
  decided_at            TIMESTAMPTZ,
  decision_remarks      TEXT,
  -- What the transfer undid on the wrong holding (for the record).
  from_paid_till_before VARCHAR(9),
  from_paid_till_after  VARCHAR(9),
  CONSTRAINT receipt_transfer_reject_reason CHECK (status <> 'rejected' OR decision_remarks IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipt_transfer_pending ON receipt_transfers (receipt_no) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_receipt_transfers_status ON receipt_transfers (status, entered_at);

CREATE OR REPLACE FUNCTION receipt_transfers_permanent() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A receipt transfer record is permanent - it cannot be deleted.'; END IF;
  -- Once decided, only the approval's own record of what it undid (written once, right after) may be filled in.
  IF OLD.status <> 'pending' AND (
       (to_jsonb(NEW) - 'from_paid_till_before' - 'from_paid_till_after') IS DISTINCT FROM (to_jsonb(OLD) - 'from_paid_till_before' - 'from_paid_till_after')
       OR (OLD.from_paid_till_after IS NOT NULL AND NEW.from_paid_till_after IS DISTINCT FROM OLD.from_paid_till_after)
       OR (OLD.from_paid_till_before IS NOT NULL AND NEW.from_paid_till_before IS DISTINCT FROM OLD.from_paid_till_before)) THEN
    RAISE EXCEPTION 'A decided receipt transfer cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_receipt_transfers_permanent ON receipt_transfers;
CREATE TRIGGER trg_receipt_transfers_permanent BEFORE UPDATE OR DELETE ON receipt_transfers
  FOR EACH ROW EXECUTE FUNCTION receipt_transfers_permanent();

-- The receipt remembers where it was first credited.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS transferred_from_holding_no VARCHAR(32);
