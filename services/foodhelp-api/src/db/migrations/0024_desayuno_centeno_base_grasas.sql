UPDATE foodhelp.recipes r
SET ingredients = (
  SELECT jsonb_agg(
    CASE
      WHEN ing.value->>'foodId' IN (SELECT f.id::text FROM foodhelp.foods f WHERE f.name = 'Crema de cacahuate')
        AND ing.value->>'quantity' = '2'
      THEN jsonb_set(ing.value, '{quantity}', '"1"')
      ELSE ing.value
    END
    ORDER BY ing.ord
  )
  FROM jsonb_array_elements(r.ingredients) WITH ORDINALITY AS ing(value, ord)
)
WHERE r.person_id IS NULL
  AND r.meal_time = 'Desayuno'
  AND r.name = 'Pan de centeno con crema de cacahuate y mermelada'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.ingredients) AS e(value)
    WHERE e.value->>'quantity' = '2'
      AND e.value->>'foodId' IN (SELECT f.id::text FROM foodhelp.foods f WHERE f.name = 'Crema de cacahuate')
  );
