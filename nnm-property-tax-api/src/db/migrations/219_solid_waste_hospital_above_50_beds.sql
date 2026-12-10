-- Hospital above 50 beds has its own user charge rate: ₹500 a month (Munger Municipal Corporation, Dec 2026).
-- Migration 210 had moved "Hospital( above 50 beds)" into "Private nursing home, Hospital" (₹180). Those holdings are
-- found from their last recorded type (property history, the last demand notice, or a bulk category change) and moved
-- to "Hospital (above 50 beds)", with the annual charge on record reset (Bulk Waste Generators pay none).
-- Holdings still carrying the old name are moved too.

WITH last_type AS (
  SELECT DISTINCT ON (holding_no) holding_no, trim(snapshot->'property'->>'solid_waste_charge_type') AS t
    FROM property_history
   WHERE snapshot->'property' ? 'solid_waste_charge_type'
   ORDER BY holding_no, version DESC, id DESC
), last_notice AS (
  SELECT DISTINCT ON (holding_no) holding_no, trim(snapshot->'property'->>'solid_waste_charge_type') AS t
    FROM demand_notices
   WHERE snapshot->'property' ? 'solid_waste_charge_type'
   ORDER BY holding_no, notice_date DESC, demand_no DESC
), bulk AS (
  SELECT DISTINCT holding_no FROM solid_waste_bulk_changes
   WHERE trim(old_type) = 'Hospital( above 50 beds)' AND new_type = 'Private nursing home, Hospital'
)
UPDATE properties p
   SET solid_waste_charge_type = 'Hospital (above 50 beds)',
       solid_waste_charge = CASE WHEN p.is_bwg THEN 0 ELSE 6000 END
 WHERE trim(p.solid_waste_charge_type) = 'Hospital( above 50 beds)'
    OR (trim(p.solid_waste_charge_type) = 'Private nursing home, Hospital'
        AND (EXISTS (SELECT 1 FROM last_type h WHERE h.holding_no = p.holding_no AND h.t = 'Hospital( above 50 beds)')
             OR EXISTS (SELECT 1 FROM last_notice n WHERE n.holding_no = p.holding_no AND n.t = 'Hospital( above 50 beds)')
             OR EXISTS (SELECT 1 FROM bulk b WHERE b.holding_no = p.holding_no)));
