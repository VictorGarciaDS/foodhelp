WITH victor AS (
  SELECT id FROM foodhelp.people WHERE name = 'Víctor Miguel García Sánchez'
),
manzana AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '1', 'unit', 'piezas', 'group', 'Frutas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Manzana' AND food_group = 'Frutas'
),
wp100 AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '3', 'unit', 'cucharadas', 'group', 'Proteinas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Proteína Evolution WP100' AND food_group = 'Proteinas'
)
UPDATE foodhelp.recipes r
SET ingredients = r.ingredients || jsonb_build_array((SELECT ingredient FROM wp100), (SELECT ingredient FROM manzana)),
    instructions = '["Cocinar Avena cruda con Leche Ades sin azúcar a fuego bajo, moviendo hasta que los copos esten suaves; agregar agua si hace falta, sin aumentar la leche indicada.", "Retirar del fuego e incorporar Proteína Evolution WP100 (3 cucharadas), Crema de cacahuate y Nueces; servir con la Manzana picada en cubos como fruta del desayuno."]'::jsonb,
    review_notes = ARRAY[]::text[],
    verified_at = COALESCE(r.verified_at, now())
FROM victor v
WHERE r.person_id = v.id AND r.meal_time = 'Desayuno' AND r.name = 'Avena con Ades, nueces y crema de cacahuate';

WITH victor AS (
  SELECT id FROM foodhelp.people WHERE name = 'Víctor Miguel García Sánchez'
),
manzana AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '1', 'unit', 'piezas', 'group', 'Frutas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Manzana' AND food_group = 'Frutas'
),
huevo AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '3', 'unit', 'piezas', 'group', 'Proteinas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Huevo entero' AND food_group = 'Proteinas'
)
UPDATE foodhelp.recipes r
SET ingredients = r.ingredients || jsonb_build_array((SELECT ingredient FROM huevo), (SELECT ingredient FROM manzana)),
    instructions = '["Tostar o calentar Pan de centeno Oroweat sin agregar grasa; untar Crema de cacahuate.", "Cocer o revolver 3 Huevo entero sin agregar grasa y servirlos junto al pan.", "Servir la Manzana en gajos como fruta del desayuno.", "Servir Leche Ades sin azúcar como bebida aparte.", "La mermelada del nombre no figura en los ingredientes verificados; no agregarla ni sustituir otro alimento por ella."]'::jsonb,
    review_notes = ARRAY[]::text[],
    verified_at = COALESCE(r.verified_at, now())
FROM victor v
WHERE r.person_id = v.id AND r.meal_time = 'Desayuno' AND r.name = 'Pan de centeno con crema de cacahuate y mermelada';

WITH victor AS (
  SELECT id FROM foodhelp.people WHERE name = 'Víctor Miguel García Sánchez'
),
manzana AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '1', 'unit', 'piezas', 'group', 'Frutas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Manzana' AND food_group = 'Frutas'
),
huevo AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '3', 'unit', 'piezas', 'group', 'Proteinas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Huevo entero' AND food_group = 'Proteinas'
)
UPDATE foodhelp.recipes r
SET ingredients = r.ingredients || jsonb_build_array((SELECT ingredient FROM huevo), (SELECT ingredient FROM manzana)),
    instructions = '["Medir el Aceite de oliva registrado y repartirlo entre los pasos de coccion; no usar la cantidad completa de nuevo en cada paso.", "Tostar o calentar Pan dominó de salvado con el Aceite de oliva medido; porcionar de acuerdo con la cantidad indicada.", "Cocer o revolver 3 Huevo entero sin agregar grasa adicional y servirlos junto al pan.", "Servir la Manzana en gajos como fruta del desayuno.", "Servir Leche Ades sin azúcar como bebida aparte."]'::jsonb,
    review_notes = ARRAY[]::text[],
    verified_at = COALESCE(r.verified_at, now())
FROM victor v
WHERE r.person_id = v.id AND r.meal_time = 'Desayuno' AND r.name = 'Pan dominó de salvado con Ades (desayuno)';

WITH victor AS (
  SELECT id FROM foodhelp.people WHERE name = 'Víctor Miguel García Sánchez'
),
manzana AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '1', 'unit', 'piezas', 'group', 'Frutas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Manzana' AND food_group = 'Frutas'
),
huevo AS (
  SELECT jsonb_build_object('foodId', id, 'quantity', '3', 'unit', 'piezas', 'group', 'Proteinas', 'isFreeConsumption', false) AS ingredient
  FROM foodhelp.foods WHERE name = 'Huevo entero' AND food_group = 'Proteinas'
)
UPDATE foodhelp.recipes r
SET ingredients = r.ingredients || jsonb_build_array((SELECT ingredient FROM huevo), (SELECT ingredient FROM manzana)),
    instructions = '["Tostar o calentar Pan de caja chico sin agregar grasa; untar Crema de cacahuate.", "Cocer o revolver 3 Huevo entero sin agregar grasa y servirlos junto al pan.", "Servir la Manzana en gajos como fruta del desayuno.", "Servir Leche Ades sin azúcar como bebida aparte."]'::jsonb,
    review_notes = ARRAY[]::text[],
    verified_at = COALESCE(r.verified_at, now())
FROM victor v
WHERE r.person_id = v.id AND r.meal_time = 'Desayuno' AND r.name = 'Pan tostado con crema de cacahuate y Ades';
