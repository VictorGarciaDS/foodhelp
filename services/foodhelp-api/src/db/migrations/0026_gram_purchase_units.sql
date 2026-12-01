DELETE FROM foodhelp.food_purchase_units
WHERE unit_name = 'tazas crudas'
  AND food_id IN (SELECT id FROM foodhelp.foods WHERE name IN (
    'Arroz blanco', 'Arroz integral o salvaje', 'Pasta cocida',
    'Frijoles de la olla', 'Lentejas cocidas', 'Garbanzos cocidos'
  ));

INSERT INTO foodhelp.food_purchase_units
  (food_id, unit_name, quantity, ingredient_unit, purchase_quantity, purchase_unit, is_confirmed, is_approximate, round_up)
SELECT f.id, 'gramos crudos por 3 tazas cocidas', '3', 'tazas', yields.grams, 'g crudos', true, true, false
FROM foodhelp.foods f JOIN (VALUES
  ('Arroz blanco', '185'), ('Arroz integral o salvaje', '190')
) AS yields(name, grams) ON f.name = yields.name
ON CONFLICT (food_id, unit_name) DO UPDATE SET
  quantity = EXCLUDED.quantity, purchase_quantity = EXCLUDED.purchase_quantity,
  purchase_unit = EXCLUDED.purchase_unit, is_confirmed = true, is_approximate = true, round_up = false;

INSERT INTO foodhelp.food_purchase_units
  (food_id, unit_name, quantity, ingredient_unit, purchase_quantity, purchase_unit, is_confirmed, is_approximate, round_up)
SELECT f.id, 'gramos secos por taza cocida', '1', 'tazas', yields.grams, 'g secos', true, true, false
FROM foodhelp.foods f JOIN (VALUES
  ('Frijoles de la olla', '65'), ('Garbanzos cocidos', '65'), ('Lentejas cocidas', '75'), ('Pasta cocida', '45')
) AS yields(name, grams) ON f.name = yields.name
ON CONFLICT (food_id, unit_name) DO UPDATE SET
  quantity = EXCLUDED.quantity, purchase_quantity = EXCLUDED.purchase_quantity,
  purchase_unit = EXCLUDED.purchase_unit, is_confirmed = true, is_approximate = true, round_up = false;
