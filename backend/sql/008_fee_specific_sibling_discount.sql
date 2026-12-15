ALTER TABLE fee_types
  ADD COLUMN sibling_discount_percent smallint NOT NULL DEFAULT 50
    CHECK (sibling_discount_percent BETWEEN 0 AND 100);

UPDATE fee_types AS fee
SET sibling_discount_percent = CASE
  WHEN fee.sibling_discount_eligible THEN policy.sibling_discount_percent
  ELSE 0
END
FROM finance_policies AS policy
WHERE policy.academic_year = fee.academic_year;

UPDATE fee_types
SET sibling_discount_percent = 0
WHERE sibling_discount_eligible = false;
