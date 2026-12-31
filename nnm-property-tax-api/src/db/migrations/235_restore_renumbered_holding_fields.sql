-- An old MUNG-MIG- holding renumbered to MNN- on final approval was copied without its Aadhaar number, khesra,
-- survey sheet and khata numbers (propertyRenumber.service PROPERTY_COLUMNS, now fixed). Put them back from the
-- holding's own history: the latest saved snapshot that had the value. Only fills empty fields.
WITH latest AS (
  SELECT DISTINCT ON (h.holding_no, k.key) h.holding_no, k.key, NULLIF(trim(h.snapshot -> 'property' ->> k.key), '') AS val
    FROM property_history h
    CROSS JOIN (VALUES ('aadhaarNumber'), ('khesraNo'), ('surveySheetNo'), ('khataNo')) AS k(key)
   WHERE h.holding_no LIKE 'MNN-%'
     AND NULLIF(trim(h.snapshot -> 'property' ->> k.key), '') IS NOT NULL
   ORDER BY h.holding_no, k.key, h.version DESC
),
pivot AS (
  SELECT holding_no,
         max(val) FILTER (WHERE key = 'aadhaarNumber') AS aadhaar,
         max(val) FILTER (WHERE key = 'khesraNo') AS khesra,
         max(val) FILTER (WHERE key = 'surveySheetNo') AS sheet,
         max(val) FILTER (WHERE key = 'khataNo') AS khata
    FROM latest GROUP BY holding_no
)
UPDATE properties p
   SET aadhaar_number = COALESCE(p.aadhaar_number, CASE WHEN v.aadhaar ~ '^[0-9]{12}$' THEN v.aadhaar END),
       khesra_no = COALESCE(p.khesra_no, v.khesra),
       survey_sheet_no = COALESCE(p.survey_sheet_no, v.sheet),
       khata_no = COALESCE(p.khata_no, v.khata)
  FROM pivot v
 WHERE v.holding_no = p.holding_no
   AND (p.aadhaar_number IS NULL OR p.khesra_no IS NULL OR p.survey_sheet_no IS NULL OR p.khata_no IS NULL);
