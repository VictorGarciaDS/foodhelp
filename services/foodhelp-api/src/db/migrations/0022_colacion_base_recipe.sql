INSERT INTO foodhelp.recipes
  (person_id, name, meal_time, source_text, review_notes, instructions, ingredients, verified_at)
SELECT NULL, 'Colación de manzana y cacahuates', 'Colacion',
  'Colación base: 1 fruta y 1 grasa, según la prescripción de Colación.',
  ARRAY['Falta definir la preparación y verificar la receta base.']::text[],
  '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object('foodId', fruit.id, 'quantity', '1', 'unit', 'piezas', 'group', 'Frutas', 'isFreeConsumption', false),
    jsonb_build_object('foodId', fat.id, 'quantity', '7', 'unit', 'piezas', 'group', 'Grasas', 'isFreeConsumption', false)
  ),
  NULL
FROM foodhelp.foods fruit CROSS JOIN foodhelp.foods fat
WHERE fruit.name = 'Manzana' AND fat.name = 'Cacahuates naturales'
  AND NOT EXISTS (
    SELECT 1 FROM foodhelp.recipes
    WHERE person_id IS NULL AND name = 'Colación de manzana y cacahuates' AND meal_time = 'Colacion'
  );
