-- Survey capture by the surveyor, entry by the counter operator, and holding notes (Dec 2026).
--
-- 1. A Tax Surveyor / MIG Surveyor who has surveyed a Property Survey Worklist holding or an old MIG holding may, instead
--    of entering every detail himself, record just the GPS location and a photo of the holding and forward it to the
--    counter operator (survey_captures). The operator enters the full details as for any holding, with the PDF of the
--    survey form filled by the surveyor; that entry (property_discrepancy_requests, purpose 'operator_survey') goes
--    Tax Daroga -> City Manager -> DMC. Surveys the surveyor enters himself keep their present chains.
-- 2. The counter operator and the agency operator may attach a PDF with comments to any holding, for future reference -
--    while taking a payment or otherwise (holding_notes).

ALTER TABLE property_discrepancy_requests DROP CONSTRAINT IF EXISTS property_discrepancy_requests_purpose_chk;
ALTER TABLE property_discrepancy_requests
  ADD CONSTRAINT property_discrepancy_requests_purpose_chk CHECK (purpose IN ('discrepancy', 'survey', 'agency', 'operator_survey'));
ALTER TABLE property_discrepancy_requests ADD COLUMN IF NOT EXISTS survey_form_path TEXT;   -- the surveyor's filled form (PDF)

-- The approval log records who entered a request: also the agency operator (migration 232) and the counter operator.
ALTER TABLE property_discrepancy_approvals DROP CONSTRAINT IF EXISTS property_discrepancy_approvals_stage_check;
ALTER TABLE property_discrepancy_approvals ADD CONSTRAINT property_discrepancy_approvals_stage_check CHECK (stage IN (
  'tax_collector', 'tax_surveyor', 'mig_surveyor', 'tax_daroga', 'city_manager', 'deputy_commissioner', 'commissioner',
  'agency_operator', 'operator'));

CREATE TABLE IF NOT EXISTS survey_captures (
  id                    BIGSERIAL PRIMARY KEY,
  holding_no            VARCHAR(32) NOT NULL REFERENCES properties(holding_no) ON UPDATE CASCADE,
  kind                  VARCHAR(10) NOT NULL CHECK (kind IN ('worklist', 'mig')),
  gps_lat               DOUBLE PRECISION NOT NULL,
  gps_lng               DOUBLE PRECISION NOT NULL,
  gps_accuracy_m        DOUBLE PRECISION,
  photo_path            TEXT NOT NULL,
  remarks               TEXT,
  captured_by_username  VARCHAR(100) NOT NULL,
  captured_by_name      VARCHAR(255) NOT NULL,
  captured_by_role      VARCHAR(32) NOT NULL,
  captured_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  status                VARCHAR(14) NOT NULL DEFAULT 'with_operator' CHECK (status IN ('with_operator', 'entered')),
  request_id            BIGINT REFERENCES property_discrepancy_requests(id),
  entered_by_username   VARCHAR(100),
  entered_by_name       VARCHAR(255),
  entered_at            TIMESTAMPTZ,
  CONSTRAINT survey_capture_entered CHECK (status = 'with_operator' OR request_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_survey_capture_open ON survey_captures (holding_no) WHERE status = 'with_operator';
CREATE INDEX IF NOT EXISTS idx_survey_captures_status ON survey_captures (status, captured_at);
CREATE INDEX IF NOT EXISTS idx_survey_captures_request ON survey_captures (request_id);

CREATE OR REPLACE FUNCTION survey_captures_permanent() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A survey capture is permanent - it cannot be deleted.'; END IF;
  -- Only: with_operator -> entered (once), and a holding renumbering.
  IF (to_jsonb(NEW) - 'holding_no' - 'status' - 'request_id' - 'entered_by_username' - 'entered_by_name' - 'entered_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'holding_no' - 'status' - 'request_id' - 'entered_by_username' - 'entered_by_name' - 'entered_at')
     OR (OLD.status = 'entered' AND (NEW.status, NEW.request_id, NEW.entered_at) IS DISTINCT FROM (OLD.status, OLD.request_id, OLD.entered_at)) THEN
    RAISE EXCEPTION 'A survey capture cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS survey_captures_permanent ON survey_captures;
CREATE TRIGGER survey_captures_permanent BEFORE UPDATE OR DELETE ON survey_captures FOR EACH ROW EXECUTE FUNCTION survey_captures_permanent();

CREATE TABLE IF NOT EXISTS holding_notes (
  id                 BIGSERIAL PRIMARY KEY,
  holding_no         VARCHAR(32) NOT NULL REFERENCES properties(holding_no) ON UPDATE CASCADE,
  comments           TEXT NOT NULL CHECK (length(btrim(comments)) >= 3),
  pdf_path           TEXT,
  pdf_name           VARCHAR(255),
  receipt_no         VARCHAR(32),          -- when added while taking that payment
  added_by_username  VARCHAR(100) NOT NULL,
  added_by_name      VARCHAR(255) NOT NULL,
  added_by_role      VARCHAR(32) NOT NULL,  -- 'operator' (counter) / 'agency_operator'
  added_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_holding_notes_holding ON holding_notes (holding_no, added_at DESC);

CREATE OR REPLACE FUNCTION holding_notes_permanent() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A holding note is permanent - it cannot be deleted.'; END IF;
  IF (to_jsonb(NEW) - 'holding_no') IS DISTINCT FROM (to_jsonb(OLD) - 'holding_no') THEN
    RAISE EXCEPTION 'A holding note cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS holding_notes_permanent ON holding_notes;
CREATE TRIGGER holding_notes_permanent BEFORE UPDATE OR DELETE ON holding_notes FOR EACH ROW EXECUTE FUNCTION holding_notes_permanent();
