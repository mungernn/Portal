-- 1. Uploaded holdings (bulk holding upload, Dec 2026): the City Manager and DMC are no longer in the chain. The Tax
--    Daroga's resolution of a held-back holding goes straight to the Municipal Commissioner, who also integrates the
--    reviewed holdings (importResolution.service.ts, admin.routes.ts). Resolutions now with the City Manager or DMC move
--    to the Commissioner.
ALTER TABLE import_resolution_cases ALTER COLUMN stage SET DEFAULT 'commissioner';
UPDATE import_resolution_cases
   SET stage = 'commissioner',
       events = events || jsonb_build_array(jsonb_build_object('stage', stage, 'action', 'moved to the Municipal Commissioner (City Manager / DMC no longer in the chain)',
                                                               'by', 'System', 'role', 'system', 'at', now(), 'comment', NULL)),
       updated_at = now()
 WHERE status = 'open' AND stage IN ('city_manager', 'deputy_commissioner');

-- 2. "Already registered" (surveyAlreadyRegistered.service.ts): during the MIG survey or an uploaded-holding survey the
--    field staff find the property is already a registered holding. They report it with that holding number; the Tax
--    Daroga approves or rejects. On approval the old (MIG) record is closed as already registered, and a duplicate
--    holding already made from it (MUNG-MIG- / uploaded) is blocked like a disputed holding and marked as a duplicate.
CREATE TABLE IF NOT EXISTS survey_already_registered (
  id                   BIGSERIAL PRIMARY KEY,
  source               VARCHAR(20) NOT NULL CHECK (source IN ('mig_record', 'migrated_survey')),
  mig_record_id        BIGINT REFERENCES mig_records(id),
  survey_holding_no    VARCHAR(64),
  ward                 VARCHAR(20),
  record_label         TEXT NOT NULL,
  existing_holding_no  VARCHAR(64) NOT NULL,
  remarks              TEXT,
  reported_by          VARCHAR(128) NOT NULL,
  reported_by_username VARCHAR(64) NOT NULL,
  reported_by_role     VARCHAR(40) NOT NULL,
  reported_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  status               VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by           VARCHAR(128),
  decided_at           TIMESTAMPTZ,
  decision_note        TEXT,
  CHECK ((source = 'mig_record' AND mig_record_id IS NOT NULL) OR (source = 'migrated_survey' AND survey_holding_no IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sar_pending_mig ON survey_already_registered (mig_record_id) WHERE status = 'pending' AND mig_record_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sar_pending_holding ON survey_already_registered (survey_holding_no) WHERE status = 'pending' AND survey_holding_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sar_status ON survey_already_registered (status, reported_at DESC);

ALTER TABLE mig_records ADD COLUMN IF NOT EXISTS existing_holding_no VARCHAR(64);
ALTER TABLE properties ADD COLUMN IF NOT EXISTS duplicate_of_holding_no VARCHAR(64);

ALTER TABLE migrated_holding_surveys DROP CONSTRAINT IF EXISTS migrated_holding_surveys_status_check;
ALTER TABLE migrated_holding_surveys ADD CONSTRAINT migrated_holding_surveys_status_check CHECK (status IN (
  'pending_assignment', 'assigned_to_surveyor', 'assigned_to_tax_surveyor', 'forwarded_to_operator', 'pending_verification',
  'verified_by_tax_daroga', 'finalized', 'already_registered'));
