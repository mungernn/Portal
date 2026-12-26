-- Pre-2011 ARV correction (Dec 2026). A holding whose pre-2011 ARV on record is wrong: the Tax Daroga enters the corrected
-- ARV for the period(s), the basis, and the office order (number, date) with two proofs - the office order and a photo
-- of the demand register; the Municipal Commissioner approves (or rejects). Approval adds override tax-history rows for
-- those periods (they win over the figures on record; the old rows stay for the record).
-- The proofs are kept for ever: a proof cannot be changed or deleted, and neither can a correction (its decision is the
-- only thing that is ever written to it).
CREATE TABLE IF NOT EXISTS pre2011_arv_corrections (
  id                   BIGSERIAL PRIMARY KEY,
  holding_no           VARCHAR(32) NOT NULL REFERENCES properties(holding_no),
  -- [{ period, oldArv, oldAnnualTax, newArv, newRatePercent, newAnnualTax, startYear, closingYear, years, oldTotal, newTotal,
  --    pendingYears, pendingChange }]
  lines                JSONB NOT NULL,
  basis                TEXT NOT NULL,
  office_order_no      VARCHAR(100) NOT NULL,
  office_order_date    DATE NOT NULL,
  status               VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  entered_by_username  VARCHAR(64) NOT NULL,
  entered_by_name      VARCHAR(255) NOT NULL,
  entered_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by_username  VARCHAR(64),
  decided_by_name      VARCHAR(255),
  decided_at           TIMESTAMPTZ,
  decision_remarks     TEXT,
  stage_ids            BIGINT[],
  CONSTRAINT pre2011_arv_correction_reject_reason CHECK (status <> 'rejected' OR decision_remarks IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pre2011_arv_correction_pending ON pre2011_arv_corrections (holding_no) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_pre2011_arv_corrections_status ON pre2011_arv_corrections (status, entered_at);

CREATE TABLE IF NOT EXISTS pre2011_arv_correction_proofs (
  id             BIGSERIAL PRIMARY KEY,
  correction_id  BIGINT NOT NULL REFERENCES pre2011_arv_corrections(id),
  kind           VARCHAR(20) NOT NULL CHECK (kind IN ('office_order', 'demand_register')),
  file_name      VARCHAR(255) NOT NULL,
  mime_type      VARCHAR(64) NOT NULL,
  file_size      INTEGER NOT NULL,
  file_data      BYTEA NOT NULL,
  uploaded_by    VARCHAR(255) NOT NULL,
  uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (correction_id, kind)
);

-- Kept for ever.
CREATE OR REPLACE FUNCTION pre2011_arv_correction_proofs_permanent() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A pre-2011 ARV correction proof is permanent - it cannot be changed or deleted.';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_pre2011_arv_correction_proofs_permanent ON pre2011_arv_correction_proofs;
CREATE TRIGGER trg_pre2011_arv_correction_proofs_permanent
  BEFORE UPDATE OR DELETE ON pre2011_arv_correction_proofs
  FOR EACH ROW EXECUTE FUNCTION pre2011_arv_correction_proofs_permanent();

-- A correction is never deleted; once decided, only a holding renumbering may touch it (holding_no), apart from the
-- approval recording the tax-history rows it added.
CREATE OR REPLACE FUNCTION pre2011_arv_corrections_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A pre-2011 ARV correction is permanent - it cannot be deleted.';
  END IF;
  -- Approval records the tax-history rows it added (stage_ids) once, right after the decision.
  IF OLD.status <> 'pending' AND (to_jsonb(NEW) - 'holding_no' - 'stage_ids') IS DISTINCT FROM (to_jsonb(OLD) - 'holding_no' - 'stage_ids') THEN
    RAISE EXCEPTION 'A decided pre-2011 ARV correction cannot be changed.';
  END IF;
  IF OLD.status <> 'pending' AND OLD.stage_ids IS NOT NULL AND NEW.stage_ids IS DISTINCT FROM OLD.stage_ids THEN
    RAISE EXCEPTION 'A decided pre-2011 ARV correction cannot be changed.';
  END IF;
  IF OLD.status = 'pending' AND (NEW.lines IS DISTINCT FROM OLD.lines OR NEW.basis IS DISTINCT FROM OLD.basis
       OR NEW.office_order_no IS DISTINCT FROM OLD.office_order_no OR NEW.office_order_date IS DISTINCT FROM OLD.office_order_date
       OR NEW.entered_by_username IS DISTINCT FROM OLD.entered_by_username OR NEW.entered_at IS DISTINCT FROM OLD.entered_at) THEN
    RAISE EXCEPTION 'A pre-2011 ARV correction cannot be edited - reject it and enter a new one.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_pre2011_arv_corrections_guard ON pre2011_arv_corrections;
CREATE TRIGGER trg_pre2011_arv_corrections_guard
  BEFORE UPDATE OR DELETE ON pre2011_arv_corrections
  FOR EACH ROW EXECUTE FUNCTION pre2011_arv_corrections_guard();
