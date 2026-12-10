-- Bulk change of solid waste user types (Dec 2026): the Municipal Commissioner maps every holding of an old / unknown
-- user type to one of the new categories in one go (solidWasteBulk.service.ts), instead of one request per holding.
-- Every holding changed is logged here.
CREATE TABLE IF NOT EXISTS solid_waste_bulk_changes (
  id          BIGSERIAL PRIMARY KEY,
  batch_id    UUID NOT NULL,
  holding_no  VARCHAR(64) NOT NULL,
  old_type    TEXT,
  new_type    TEXT NOT NULL,
  old_annual  NUMERIC(12, 2),
  new_annual  NUMERIC(12, 2) NOT NULL,
  changed_by  VARCHAR(128) NOT NULL,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sw_bulk_changes_batch ON solid_waste_bulk_changes (batch_id);
CREATE INDEX IF NOT EXISTS idx_sw_bulk_changes_holding ON solid_waste_bulk_changes (holding_no);

-- Open demand notices printed at the old user charge are re-issued at the new rates by the demand refresh job, as a
-- run of its own ('user_charge'; not counted as a reminder).
ALTER TABLE demand_refresh_runs ALTER COLUMN trigger TYPE VARCHAR(12);
ALTER TABLE demand_refresh_runs DROP CONSTRAINT IF EXISTS demand_refresh_runs_trigger_check;
ALTER TABLE demand_refresh_runs ADD CONSTRAINT demand_refresh_runs_trigger_check CHECK (trigger IN ('schedule', 'manual', 'user_charge'));
