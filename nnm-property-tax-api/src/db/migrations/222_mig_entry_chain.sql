-- Old (MUNG-MIG-) holdings' details entries (Dec 2026): the Tax Daroga checks, the City Manager gives the final approval
-- (and the MNN- number); no Tax Surveyor first check, no DMC / Commissioner stage (admin.types.ts OLD_HOLDING_ENTRY_STAGE_ORDER).
-- Entries already in the chain move to the matching desk: at the Tax Surveyor -> Tax Daroga; at the DMC / Commissioner
-- (already past the City Manager) -> City Manager, for the final approval.
UPDATE property_discrepancy_requests SET current_stage = 'tax_daroga'
 WHERE holding_no LIKE 'MUNG-MIG-%' AND status IN ('pending', 'reverted') AND current_stage = 'tax_surveyor';
UPDATE property_discrepancy_requests SET current_stage = 'city_manager'
 WHERE holding_no LIKE 'MUNG-MIG-%' AND status IN ('pending', 'reverted') AND current_stage IN ('deputy_commissioner', 'commissioner');
