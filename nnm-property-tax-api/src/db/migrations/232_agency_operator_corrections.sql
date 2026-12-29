-- Holding corrections raised by an agency operator (Dec 2026): a property_discrepancy_requests row with purpose 'agency'.
-- It goes straight to the Deputy Municipal Commissioner; the DMC or the Municipal Commissioner - either one - approves
-- (applying the correction), rejects or sends it back to the operator.
ALTER TABLE property_discrepancy_requests DROP CONSTRAINT IF EXISTS property_discrepancy_requests_purpose_chk;
ALTER TABLE property_discrepancy_requests
  ADD CONSTRAINT property_discrepancy_requests_purpose_chk CHECK (purpose IN ('discrepancy', 'survey', 'agency'));
