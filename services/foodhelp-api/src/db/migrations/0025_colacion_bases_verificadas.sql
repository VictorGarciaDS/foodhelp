UPDATE foodhelp.recipes
SET review_notes = ARRAY[]::text[],
    instructions = '["Lava la manzana, sécala, quita el corazón y córtala en gajos.", "Sirve los gajos de manzana junto con 7 cacahuates naturales."]'::jsonb,
    verified_at = COALESCE(verified_at, now()),
    image_url = '/images/foods/manzana-9824c4d2.jpg'
WHERE person_id IS NULL
  AND name = 'Colación de manzana y cacahuates'
  AND meal_time = 'Colacion';

INSERT INTO foodhelp.recipes
  (person_id, name, meal_time, source_text, review_notes, instructions, ingredients, verified_at, image_url)
SELECT NULL, 'Colación de fresas y cacahuates', 'Colacion',
  'Colación base: 1 fruta y 1 grasa, según la prescripción de Colación.',
  ARRAY[]::text[],
  '["Lava las fresas, quita el cáliz y córtalas por la mitad.", "Sirve las fresas junto con 7 cacahuates naturales."]'::jsonb,
  jsonb_build_array(
    jsonb_build_object('foodId', fruit.id, 'quantity', '1', 'unit', 'tazas', 'group', 'Frutas', 'isFreeConsumption', false),
    jsonb_build_object('foodId', fat.id, 'quantity', '7', 'unit', 'piezas', 'group', 'Grasas', 'isFreeConsumption', false)
  ),
  now(),
  '/images/foods/fresa-2d2122e9.jpg'
FROM foodhelp.foods fruit CROSS JOIN foodhelp.foods fat
WHERE fruit.name = 'Fresa' AND fat.name = 'Cacahuates naturales'
  AND NOT EXISTS (
    SELECT 1 FROM foodhelp.recipes
    WHERE person_id IS NULL AND name = 'Colación de fresas y cacahuates' AND meal_time = 'Colacion'
  );
