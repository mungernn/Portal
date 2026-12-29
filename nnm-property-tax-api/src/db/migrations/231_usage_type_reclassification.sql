-- Usage type revision (Dec 2026, as per the notified table of factors).
-- 1. The type "shops(250 sq ft and above), showroom, shopping mall, cinema, multiplex, dispensary, lab, restaurant, guest
--    house" (factor 1.2) is renamed "shops above 500 sq ft, showroom, mall, cinema, multiplex, restaurant, guest house,
--    godown(1000 to 3000 sq ft)". The factor is unchanged. As in migration 204, every text column holding exactly the
--    old name, and every JSON value with it, is moved over.
-- 2. Floors whose type may have to change under the revised types (by built-up area) are flagged for review: the Tax
--    Daroga approves the change (or another type, or no change), the City Manager gives the final approval, and only
--    then is the floor's type changed and the holding's tax recalculated.

DO $$
DECLARE
  old_name text := 'shops(250 sq ft and above), showroom, shopping mall, cinema, multiplex, dispensary, lab, restaurant, guest house';
  new_name text := 'shops above 500 sq ft, showroom, mall, cinema, multiplex, restaurant, guest house, godown(1000 to 3000 sq ft)';
  c record;
BEGIN
  FOR c IN
    SELECT col.table_name, col.column_name, col.data_type
      FROM information_schema.columns col
      JOIN information_schema.tables t ON t.table_schema = col.table_schema AND t.table_name = col.table_name AND t.table_type = 'BASE TABLE'
     WHERE col.table_schema = current_schema()
       AND (col.data_type IN ('json', 'jsonb')
            OR (col.data_type IN ('text', 'character varying') AND COALESCE(col.character_maximum_length, 1000) >= length(new_name)))
  LOOP
    IF c.data_type IN ('json', 'jsonb') THEN
      EXECUTE format('UPDATE %I SET %I = replace(%I::text, %L, %L)::%s WHERE %I::text LIKE %L',
                     c.table_name, c.column_name, c.column_name, to_json(old_name)::text, to_json(new_name)::text, c.data_type,
                     c.column_name, '%' || to_json(old_name)::text || '%');
    ELSE
      EXECUTE format('UPDATE %I SET %I = %L WHERE %I = %L', c.table_name, c.column_name, new_name, c.column_name, old_name);
    END IF;
  END LOOP;
END $$;

-- One review of one floor's usage type. Floors get new ids when a holding is saved again, so the floor is identified by
-- holding + floor label + type + area as well; a review whose floor has changed meanwhile is closed as 'stale'.
CREATE TABLE IF NOT EXISTS usage_reclass_reviews (
  id                BIGSERIAL PRIMARY KEY,
  holding_no        VARCHAR(32) NOT NULL REFERENCES properties(holding_no) ON UPDATE CASCADE ON DELETE CASCADE,
  floor_id          BIGINT NOT NULL,
  floor_label       VARCHAR(64) NOT NULL,
  area_sqft         NUMERIC(12,2) NOT NULL,
  from_usage        VARCHAR(255) NOT NULL,
  suggested_usage   VARCHAR(255) NOT NULL,
  rule_note         TEXT NOT NULL,
  status            VARCHAR(12) NOT NULL DEFAULT 'pending_td'
                    CHECK (status IN ('pending_td', 'pending_cm', 'approved', 'no_change', 'stale')),
  to_usage          VARCHAR(255),          -- the type the Tax Daroga approved (the suggestion or another)
  flagged_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  td_by_username    VARCHAR(100),
  td_by_name        VARCHAR(255),
  td_at             TIMESTAMPTZ,
  td_remarks        TEXT,
  cm_by_username    VARCHAR(100),
  cm_by_name        VARCHAR(255),
  cm_at             TIMESTAMPTZ,
  cm_remarks        TEXT,                  -- also the reason when the City Manager sends a review back
  tax_before        NUMERIC(14,2),         -- the holding's annual tax before / after (when applied)
  tax_after         NUMERIC(14,2),
  applied_at        TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_usage_reclass_open ON usage_reclass_reviews (floor_id)
  WHERE status IN ('pending_td', 'pending_cm');
CREATE INDEX IF NOT EXISTS idx_usage_reclass_status ON usage_reclass_reviews (status, holding_no);
CREATE INDEX IF NOT EXISTS idx_usage_reclass_floor ON usage_reclass_reviews (holding_no, floor_label, from_usage);

CREATE OR REPLACE FUNCTION usage_reclass_reviews_permanent() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM properties WHERE holding_no = OLD.holding_no) THEN
    RAISE EXCEPTION 'A usage type review is permanent - it cannot be deleted.';
  END IF;
  -- Once decided, only a holding renumbering may touch it - and, once, the tax figures recorded when it was applied.
  IF TG_OP = 'UPDATE' AND OLD.status IN ('approved', 'no_change', 'stale')
     AND ((to_jsonb(NEW) - 'holding_no' - 'tax_before' - 'tax_after' - 'applied_at')
            IS DISTINCT FROM (to_jsonb(OLD) - 'holding_no' - 'tax_before' - 'tax_after' - 'applied_at')
          OR (OLD.applied_at IS NOT NULL AND (NEW.applied_at, NEW.tax_before, NEW.tax_after) IS DISTINCT FROM (OLD.applied_at, OLD.tax_before, OLD.tax_after))) THEN
    RAISE EXCEPTION 'A decided usage type review cannot be changed.';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS usage_reclass_reviews_permanent ON usage_reclass_reviews;
CREATE TRIGGER usage_reclass_reviews_permanent BEFORE UPDATE OR DELETE ON usage_reclass_reviews
  FOR EACH ROW EXECUTE FUNCTION usage_reclass_reviews_permanent();
