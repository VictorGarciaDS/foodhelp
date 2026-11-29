UPDATE foodhelp.prescription_items AS pi
SET equivalents = 1
WHERE pi.meal_time = 'Colacion'
  AND pi.food_group IN ('Frutas', 'Grasas')
  AND pi.prescription_id IN (
    SELECT pr.id FROM foodhelp.prescriptions pr
    JOIN foodhelp.people p ON p.id = pr.person_id
    WHERE p.name = 'Patricia Sánchez Hernández'
  );
