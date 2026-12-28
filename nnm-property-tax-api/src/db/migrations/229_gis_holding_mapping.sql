-- GIS base map polygons mapped to holdings (Dec 2026).
-- The city GIS base map (shapefile set, UTM 45N) is uploaded on the portal: its Parcel layer (plots) and Buildings
-- layer (footprints) are stored here as lat/lng polygons. The ATPS of a ward maps each polygon to a holding number;
-- the Assistant Architect approves. A parcel holding several holdings (flats, floors of one building) is handled by
-- making a COPY of the polygon with the floor written on it, one copy per holding; and one holding may be tagged to
-- several polygons. Every mapping / unmapping request is kept for ever.

-- One upload run of one layer (the browser sends the features in batches).
CREATE TABLE IF NOT EXISTS gis_imports (
  id                BIGSERIAL PRIMARY KEY,
  layer             VARCHAR(10) NOT NULL CHECK (layer IN ('parcel', 'building')),
  file_name         VARCHAR(255) NOT NULL,
  total_features    INTEGER NOT NULL CHECK (total_features >= 0),
  received          INTEGER NOT NULL DEFAULT 0,
  added             INTEGER NOT NULL DEFAULT 0,
  updated           INTEGER NOT NULL DEFAULT 0,
  status            VARCHAR(12) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'complete', 'stopped')),  -- stopped: browser closed midway, superseded by a later upload
  started_by        VARCHAR(100) NOT NULL,
  started_by_name   VARCHAR(255) NOT NULL,
  started_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at       TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS gis_polygons (
  id            BIGSERIAL PRIMARY KEY,
  layer         VARCHAR(10) NOT NULL CHECK (layer IN ('parcel', 'building')),
  source_id     VARCHAR(40) NOT NULL,          -- PCL_ID (parcel) / BLD_ID (building) from the base map
  parcel_id     VARCHAR(40),                   -- PCL_ID: the parcel itself, or the parcel a building stands on
  copy_of       BIGINT REFERENCES gis_polygons(id),
  floor_label   VARCHAR(60),                   -- written on floor copies (and optionally on the original)
  ward          VARCHAR(16),
  road_name     TEXT,
  locality      TEXT,
  land_use      TEXT,
  label         TEXT,
  plate_no      VARCHAR(40),                   -- house number plate of the 2015 survey (NOPLATE)
  area_sqft     NUMERIC(14,2),
  attrs         JSONB NOT NULL DEFAULT '{}'::jsonb,   -- every attribute of the base map, as uploaded
  rings         JSONB NOT NULL,                       -- [[[lat,lng],...], ...] outer ring(s) and holes
  min_lat       DOUBLE PRECISION NOT NULL,
  min_lng       DOUBLE PRECISION NOT NULL,
  max_lat       DOUBLE PRECISION NOT NULL,
  max_lng       DOUBLE PRECISION NOT NULL,
  import_id     BIGINT REFERENCES gis_imports(id),
  created_by    VARCHAR(100) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ,
  CONSTRAINT gis_copy_has_floor CHECK (copy_of IS NULL OR floor_label IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gis_polygon_source ON gis_polygons (layer, source_id) WHERE copy_of IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gis_polygon_floor_copy ON gis_polygons (copy_of, lower(floor_label)) WHERE copy_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gis_polygons_ward ON gis_polygons (ward, layer);
CREATE INDEX IF NOT EXISTS idx_gis_polygons_parcel ON gis_polygons (parcel_id);
CREATE INDEX IF NOT EXISTS idx_gis_polygons_plate ON gis_polygons (upper(plate_no));
DROP TRIGGER IF EXISTS gis_polygons_normalize_ward ON gis_polygons;
CREATE TRIGGER gis_polygons_normalize_ward BEFORE INSERT OR UPDATE OF ward ON gis_polygons FOR EACH ROW EXECUTE FUNCTION trg_normalize_ward();

-- Wards of each ATPS (Assistant Town Planning Supervisor), given by the Municipal Commissioner. One ATPS per ward.
CREATE TABLE IF NOT EXISTS atps_wards (
  ward            VARCHAR(16) PRIMARY KEY,
  atps_username   VARCHAR(100) NOT NULL REFERENCES admins(username) ON UPDATE CASCADE ON DELETE CASCADE,
  assigned_by     VARCHAR(150),
  assigned_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_atps_wards_user ON atps_wards (atps_username);
DROP TRIGGER IF EXISTS atps_wards_normalize_ward ON atps_wards;
CREATE TRIGGER atps_wards_normalize_ward BEFORE INSERT OR UPDATE OF ward ON atps_wards FOR EACH ROW EXECUTE FUNCTION trg_normalize_ward();

-- Every map / unmap request: ATPS requests, Assistant Architect approves or rejects. Never deleted.
CREATE TABLE IF NOT EXISTS gis_holding_map_requests (
  id                    BIGSERIAL PRIMARY KEY,
  polygon_id            BIGINT NOT NULL REFERENCES gis_polygons(id),
  holding_no            VARCHAR(32) NOT NULL REFERENCES properties(holding_no) ON UPDATE CASCADE,
  action                VARCHAR(6) NOT NULL CHECK (action IN ('map', 'unmap')),
  ward                  VARCHAR(16),
  remarks               TEXT,
  status                VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  requested_by_username VARCHAR(100) NOT NULL,
  requested_by_name     VARCHAR(255) NOT NULL,
  requested_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by_username   VARCHAR(100),
  decided_by_name       VARCHAR(255),
  decided_at            TIMESTAMPTZ,
  decision_remarks      TEXT,
  CONSTRAINT gis_map_reject_reason CHECK (status <> 'rejected' OR decision_remarks IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gis_map_request_pending ON gis_holding_map_requests (polygon_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_gis_map_requests_status ON gis_holding_map_requests (status, ward, requested_at);
CREATE INDEX IF NOT EXISTS idx_gis_map_requests_holding ON gis_holding_map_requests (holding_no);
DROP TRIGGER IF EXISTS gis_map_requests_normalize_ward ON gis_holding_map_requests;
CREATE TRIGGER gis_map_requests_normalize_ward BEFORE INSERT OR UPDATE OF ward ON gis_holding_map_requests FOR EACH ROW EXECUTE FUNCTION trg_normalize_ward();

CREATE OR REPLACE FUNCTION gis_map_requests_permanent() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A polygon mapping request cannot be deleted';
  END IF;
  IF NEW.polygon_id <> OLD.polygon_id OR NEW.action <> OLD.action OR NEW.requested_by_username <> OLD.requested_by_username
     OR NEW.requested_at <> OLD.requested_at THEN
    RAISE EXCEPTION 'A polygon mapping request cannot be rewritten';
  END IF;
  -- A holding renumbered (ON UPDATE CASCADE) carries its requests along; nothing else may change once decided.
  IF OLD.status <> 'pending' AND (NEW.status <> OLD.status OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
     OR NEW.decision_remarks IS DISTINCT FROM OLD.decision_remarks OR NEW.remarks IS DISTINCT FROM OLD.remarks
     OR NEW.ward IS DISTINCT FROM OLD.ward OR NEW.decided_by_username IS DISTINCT FROM OLD.decided_by_username) THEN
    RAISE EXCEPTION 'A decided polygon mapping request cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS gis_map_requests_permanent ON gis_holding_map_requests;
CREATE TRIGGER gis_map_requests_permanent BEFORE UPDATE OR DELETE ON gis_holding_map_requests FOR EACH ROW EXECUTE FUNCTION gis_map_requests_permanent();

-- The approved mapping now in force: one holding per polygon (floor copies for more); a holding may have many polygons.
CREATE TABLE IF NOT EXISTS gis_polygon_holdings (
  polygon_id      BIGINT PRIMARY KEY REFERENCES gis_polygons(id),
  holding_no      VARCHAR(32) NOT NULL REFERENCES properties(holding_no) ON UPDATE CASCADE,
  request_id      BIGINT NOT NULL REFERENCES gis_holding_map_requests(id),
  approved_by     VARCHAR(255) NOT NULL,
  approved_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gis_polygon_holdings_holding ON gis_polygon_holdings (holding_no);
