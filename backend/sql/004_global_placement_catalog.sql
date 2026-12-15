-- Placement catalogs are institutional policy: they are not tied to an academic year.
CREATE TEMP TABLE placement_rooms_stage ON COMMIT DROP AS
SELECT DISTINCT r.name, g.gender
FROM rooms r
CROSS JOIN (VALUES ('male'::student_gender), ('female'::student_gender)) g(gender)
WHERE r.gender IS NULL AND r.is_active = true
UNION
SELECT DISTINCT name, gender FROM rooms WHERE gender IS NOT NULL AND is_active = true;

CREATE TEMP TABLE placement_classes_stage ON COMMIT DROP AS
SELECT gender, name, MIN(sort_order) AS sort_order, BOOL_OR(is_active) AS is_active
FROM class_levels
GROUP BY gender, name;

TRUNCATE TABLE rooms;
ALTER TABLE rooms DROP CONSTRAINT rooms_academic_year_gender_name_key;
ALTER TABLE rooms DROP COLUMN academic_year;
ALTER TABLE rooms ALTER COLUMN gender SET NOT NULL;
ALTER TABLE rooms ADD CONSTRAINT rooms_gender_name_key UNIQUE (gender, name);
INSERT INTO rooms (gender, name)
SELECT gender, name FROM placement_rooms_stage;

TRUNCATE TABLE class_levels;
DROP INDEX class_levels_year_gender_idx;
ALTER TABLE class_levels DROP CONSTRAINT class_levels_academic_year_gender_name_key;
ALTER TABLE class_levels DROP COLUMN academic_year;
ALTER TABLE class_levels ADD CONSTRAINT class_levels_gender_name_key UNIQUE (gender, name);
CREATE INDEX class_levels_gender_order_idx ON class_levels(gender, sort_order, name);
INSERT INTO class_levels (gender, name, sort_order, is_active)
SELECT gender, name, sort_order, is_active FROM placement_classes_stage;
