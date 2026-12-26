-- New holding requests (Dec 2026): the Tax Surveyor's field report records the holding as found on site - ward, address,
-- plot area, road type, year of construction and every floor. The holding is made from these (the Tax Daroga may still
-- correct them), not from the applicant's entry: verified (Tax Daroga) -> surveyed (Tax Surveyor) -> applicant.
ALTER TABLE new_holding_requests ADD COLUMN IF NOT EXISTS surveyed_details JSONB;
