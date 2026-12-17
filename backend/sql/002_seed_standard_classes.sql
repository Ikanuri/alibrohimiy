-- Seed standard class sequence for both genders; existing names are left untouched.
INSERT INTO class_levels (id, gender, name, sort_order, is_active)
VALUES
  (UUID(), 'male', 'Isti''dad', 1, 1),
  (UUID(), 'male', 'Shorof', 2, 1),
  (UUID(), 'male', 'Emrithi', 3, 1),
  (UUID(), 'male', 'Alfiyah 1', 4, 1),
  (UUID(), 'male', 'Alfiyah 2', 5, 1),
  (UUID(), 'male', 'Alfiyah 3', 6, 1),
  (UUID(), 'male', 'Alfiyah 4', 7, 1),
  (UUID(), 'male', 'Ulya', 8, 1),
  (UUID(), 'female', 'Isti''dad', 1, 1),
  (UUID(), 'female', 'Shorof', 2, 1),
  (UUID(), 'female', 'Emrithi', 3, 1),
  (UUID(), 'female', 'Alfiyah 1', 4, 1),
  (UUID(), 'female', 'Alfiyah 2', 5, 1),
  (UUID(), 'female', 'Alfiyah 3', 6, 1),
  (UUID(), 'female', 'Alfiyah 4', 7, 1),
  (UUID(), 'female', 'Ulya', 8, 1)
ON DUPLICATE KEY UPDATE id = id;
