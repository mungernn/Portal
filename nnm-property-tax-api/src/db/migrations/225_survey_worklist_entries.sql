-- Property Survey Worklist (Dec 2026): the ward's Tax Surveyor surveys a worklist holding in the system - the full
-- details with every floor - and it goes to the Tax Daroga, who can correct the overall details (plot area, road type,
-- owner, use ...) and comment, but not the floors, and finally approves it (or sends it back to the surveyor).
-- Such an entry is a property_discrepancy_requests row with purpose 'survey'; its chain is the Tax Daroga alone.
ALTER TABLE property_discrepancy_requests
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(16) NOT NULL DEFAULT 'discrepancy'
    CONSTRAINT property_discrepancy_requests_purpose_chk CHECK (purpose IN ('discrepancy', 'survey'));
CREATE INDEX IF NOT EXISTS idx_property_discrepancy_requests_survey ON property_discrepancy_requests (holding_no) WHERE purpose = 'survey';
