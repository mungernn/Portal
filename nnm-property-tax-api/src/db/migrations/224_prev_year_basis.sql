-- Which figure a holding's previous years (before 2026-27) are charged at (Dec 2026).
-- 'imported' (default): the year's imported / entered figure where there is one, the survey figure only where there is none.
-- 'survey': the figure worked out from the holding's current surveyed floors. Chosen by the Tax Daroga, with a reason,
-- so that a previous-year arrear already put on a demand notice does not change just because the holding was edited.
-- From 2026-27 every year is charged at the survey figure, whatever this says.
ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS prev_year_basis text NOT NULL DEFAULT 'imported'
    CONSTRAINT properties_prev_year_basis_chk CHECK (prev_year_basis IN ('imported', 'survey'));

CREATE TABLE IF NOT EXISTS prev_year_basis_log (
  id bigserial PRIMARY KEY,
  holding_no text NOT NULL,
  basis text NOT NULL CHECK (basis IN ('imported', 'survey')),
  reason text NOT NULL,
  set_by text NOT NULL,
  set_by_username text,
  set_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS prev_year_basis_log_holding_idx ON prev_year_basis_log (holding_no, set_at DESC);
