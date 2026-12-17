-- Face-verified attendance for drivers and their assistants too (Dec 2026), not only Safai field staff.
-- face_enrolments / face_challenges / face_punches get a person_type ('staff' | 'driver' | 'assistant'); staff_id is the
-- id in that person's own table (field_staff / field_drivers / field_assistants). The foreign keys to field_staff go -
-- the person is checked in code (faceAttendance.service.ts loadPerson).
ALTER TABLE face_enrolments DROP CONSTRAINT IF EXISTS face_enrolments_staff_id_fkey;
ALTER TABLE face_enrolments DROP CONSTRAINT IF EXISTS face_enrolments_duplicate_of_staff_id_fkey;
ALTER TABLE face_challenges DROP CONSTRAINT IF EXISTS face_challenges_staff_id_fkey;
ALTER TABLE face_punches DROP CONSTRAINT IF EXISTS face_punches_staff_id_fkey;

ALTER TABLE face_enrolments ADD COLUMN IF NOT EXISTS person_type VARCHAR(10) NOT NULL DEFAULT 'staff';
ALTER TABLE face_enrolments ADD COLUMN IF NOT EXISTS duplicate_of_person_type VARCHAR(10);
ALTER TABLE face_challenges ADD COLUMN IF NOT EXISTS person_type VARCHAR(10) NOT NULL DEFAULT 'staff';
ALTER TABLE face_punches ADD COLUMN IF NOT EXISTS person_type VARCHAR(10) NOT NULL DEFAULT 'staff';
UPDATE face_enrolments SET duplicate_of_person_type = 'staff' WHERE duplicate_of_staff_id IS NOT NULL AND duplicate_of_person_type IS NULL;

ALTER TABLE face_enrolments DROP CONSTRAINT IF EXISTS face_enrolments_person_type_check;
ALTER TABLE face_enrolments ADD CONSTRAINT face_enrolments_person_type_check CHECK (person_type IN ('staff', 'driver', 'assistant'));
ALTER TABLE face_challenges DROP CONSTRAINT IF EXISTS face_challenges_person_type_check;
ALTER TABLE face_challenges ADD CONSTRAINT face_challenges_person_type_check CHECK (person_type IN ('staff', 'driver', 'assistant'));
ALTER TABLE face_punches DROP CONSTRAINT IF EXISTS face_punches_person_type_check;
ALTER TABLE face_punches ADD CONSTRAINT face_punches_person_type_check CHECK (person_type IN ('staff', 'driver', 'assistant'));

DROP INDEX IF EXISTS uq_face_enrolment_active;
CREATE UNIQUE INDEX IF NOT EXISTS uq_face_enrolment_active ON face_enrolments (person_type, staff_id) WHERE active;
DROP INDEX IF EXISTS idx_face_punches_staff;
CREATE INDEX IF NOT EXISTS idx_face_punches_person ON face_punches (person_type, staff_id, attendance_date);

-- Everyone face attendance covers, in one list: name, ward and whether still on the roster.
CREATE OR REPLACE VIEW face_people AS
  SELECT 'staff'::varchar(10) AS person_type, id, name, name_hi, ward_id, active FROM field_staff
  UNION ALL
  SELECT 'driver'::varchar(10), id, name, name_hi, ward_id, active FROM field_drivers
  UNION ALL
  SELECT 'assistant'::varchar(10), id, name, name_hi, ward_id, active FROM field_assistants;
