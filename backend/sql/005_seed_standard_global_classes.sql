-- Preserve the currently established class sequence for both genders.
-- ON CONFLICT leaves any existing customized name/order untouched.
INSERT INTO class_levels (gender, name, sort_order, is_active)
SELECT genders.gender, levels.name, levels.sort_order, true
FROM (VALUES ('male'::student_gender), ('female'::student_gender)) AS genders(gender)
CROSS JOIN (VALUES
  ('Isti''dad', 1),
  ('Shorof', 2),
  ('Emrithi', 3),
  ('Alfiyah 1', 4),
  ('Alfiyah 2', 5),
  ('Alfiyah 3', 6),
  ('Alfiyah 4', 7),
  ('Ulya', 8)
) AS levels(name, sort_order)
ON CONFLICT (gender, name) DO NOTHING;
