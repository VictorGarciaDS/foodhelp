import { Router } from 'express';
import { z } from 'zod';
import {
  calculateEquivalentSchema, canRepeatShoppingMeal, createFoodSchema, createPersonSchema, foodPurchaseUnitsSchema, generateMenuRequestSchema, recipeDiscoverySchema, recipeEditSchema, shoppingPlanSchema,
  idPathSchema, inheritRecipesSchema, pdfRequestSchema, personPathSchema, prescriptionPathSchema, prescriptionSchema, shoppingListQuerySchema,
  suggestionsRequestSchema, weekPathSchema, withZeroColacion,
} from '@foodhelp/contracts';
import type { RecipeEdit } from '@foodhelp/contracts';
import { planInheritance, prescriptionDifference, prescriptionFromIngredients, type PrescriptionRow } from '../domain/recipes/inheritance';
import { mergeRecipeIngredients } from '../domain/recipes/ingredients';
import { getPool } from '../db/pool';
import { calculateEquivalent, divideRoundUp, equivalentFraction, multiplyAmount, multiplyAmounts, rationallyEqual, sumAmounts } from '../domain/equivalents/exact';
import { getGenerationBlockReason } from '../domain/menus/generation-readiness';
import { streamPdf, streamShoppingPdf } from '../exports/pdf';
import { ApiError, parseRequest } from '../errors';
import { requestRecipeProposals } from '../integrations/completion-api';

const foodIdPathSchema = z.object({ foodId: z.string().uuid() });

function canonicalUnit(unit: string): string {
  const normalized = unit.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
  const units: Record<string, string> = {
    pieza: 'piezas', piezas: 'piezas',
    rebanada: 'rebanadas', rebanadas: 'rebanadas',
    taza: 'tazas', tazas: 'tazas',
    cucharada: 'cucharadas', cucharadas: 'cucharadas',
    cucharadita: 'cucharaditas', cucharaditas: 'cucharaditas',
    paquete: 'paquetes', paquetes: 'paquetes',
    barra: 'barras', barras: 'barras',
    bolsa: 'bolsas', bolsas: 'bolsas',
    tazon: 'tazones', tazones: 'tazones',
    porcion: 'porciones', porciones: 'porciones',
    diente: 'dientes', dientes: 'dientes',
    gramo: 'g', gramos: 'g', g: 'g',
    mililitro: 'ml', mililitros: 'ml', ml: 'ml',
  };
  return units[normalized] ?? unit.trim();
}

type RecipeDatabase = Pick<ReturnType<typeof getPool>, 'query'>;
type RecipeCatalogFood = { id: string; group: string; baseQuantity: string | null; unit: string | null; isFreeConsumption: boolean; portionPending: boolean; verifiedAt: string | Date | null };
type RecipeValidationContext = { foods: Map<string, RecipeCatalogFood>; prescription: PrescriptionRow[] };

async function validateRecipeForProfile(input: RecipeEdit, pool: RecipeDatabase = getPool(), context?: RecipeValidationContext): Promise<void> {
  if (input.personId !== null && !context) {
    const person = await pool.query('SELECT id FROM foodhelp.people WHERE id = $1', [input.personId]);
    if (!person.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Persona seleccionada no encontrada.');
  }

  const ids = input.ingredients.map((ingredient) => ingredient.foodId);
  const foodsResult = !context && ids.length ? await pool.query<RecipeCatalogFood>(
    `SELECT id, name, food_group AS "group", base_quantity AS "baseQuantity", unit,
            is_free_consumption AS "isFreeConsumption", portion_pending AS "portionPending", verified_at AS "verifiedAt"
     FROM foodhelp.foods WHERE id = ANY($1::uuid[])`, [ids],
  ) : { rows: [] };
  const foods = context?.foods ?? new Map(foodsResult.rows.map((food) => [food.id, food]));
  for (const ingredient of input.ingredients) {
    const food = foods.get(ingredient.foodId);
    if (!food || !food.verifiedAt || food.portionPending || food.group !== ingredient.group || food.isFreeConsumption !== ingredient.isFreeConsumption) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'Cada ingrediente debe corresponder a un alimento verificado del catálogo.');
    }
    if (ingredient.isFreeConsumption) {
      if (!food.isFreeConsumption || (ingredient.quantity === null) !== (ingredient.unit === null)) throw new ApiError(422, 'VALIDATION_ERROR', 'Un ingrediente libre requiere cantidad y unidad de compra juntas, o ninguna.');
    } else if (food.isFreeConsumption || !food.baseQuantity || !food.unit || food.unit !== ingredient.unit || ingredient.quantity === null) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'La cantidad debe usar exactamente la unidad porcionada del catálogo.');
    }
  }

  if (!input.verify) return;
  if (input.reviewNotes.length) throw new ApiError(422, 'VALIDATION_ERROR', 'Resuelve o elimina los pendientes antes de verificar la receta.');
  if (input.personId === null) return;
  const prescription = context ? { rows: context.prescription, rowCount: context.prescription.length } : await pool.query<PrescriptionRow>(
    `SELECT pi.food_group AS "group", pi.equivalents::text AS equivalents, pi.requirement_kind AS "requirementKind"
     FROM foodhelp.prescription_items pi JOIN foodhelp.prescriptions pr ON pr.id = pi.prescription_id
     WHERE pr.person_id = $1 AND pr.reviewed_at IS NOT NULL
       AND pr.month = (SELECT max(month) FROM foodhelp.prescriptions WHERE person_id = $1 AND reviewed_at IS NOT NULL)
       AND pi.meal_time = $2`,
    [input.personId, input.mealTime],
  );
  if (!prescription.rowCount) throw new ApiError(409, 'MENU_BLOCKED', 'Esta persona no tiene una prescripción revisada para ese tiempo de comida.');
  const missingGroups = [...new Set(prescription.rows.filter((row) => !rationallyEqual(row.equivalents, '0')).map((row) => row.group))]
    .filter((group) => !input.ingredients.some((ingredient) => ingredient.group === group));
  if (missingGroups.length) throw new ApiError(422, 'VALIDATION_ERROR', `Añade al menos un ingrediente para: ${missingGroups.join(', ')}.`);
  const expected = new Map(prescription.rows.filter((row) => row.requirementKind !== 'free_guidance').map((row) => [row.group, row.equivalents]));
  const totals = new Map<string, string[]>();
  for (const ingredient of input.ingredients) {
    if (ingredient.isFreeConsumption) continue;
    const food = foods.get(ingredient.foodId)!;
    const ratio = equivalentFraction(ingredient.quantity!, food.baseQuantity as string);
    const amount = ratio.denominator === '1' ? ratio.numerator : `${ratio.numerator}/${ratio.denominator}`;
    totals.set(ingredient.group, [...(totals.get(ingredient.group) ?? []), amount]);
  }
  const groups = new Set([...expected.keys(), ...totals.keys()]);
  const mismatches = [...groups].filter((group) => {
    const target = expected.get(group) ?? '0';
    const actual = sumAmounts(totals.get(group) ?? []);
    return !rationallyEqual(actual, target);
  });
  if (mismatches.length) throw new ApiError(422, 'VALIDATION_ERROR', `Las equivalencias no coinciden con la prescripción para: ${mismatches.join(', ')}.`);
}

async function latestPrescriptionRows(personId: string, pool: RecipeDatabase = getPool()): Promise<Map<string, PrescriptionRow[]>> {
  const result = await pool.query<PrescriptionRow & { mealTime: string }>(
    `SELECT pi.meal_time AS "mealTime", pi.food_group AS "group", pi.equivalents::text AS equivalents, pi.requirement_kind AS "requirementKind"
     FROM foodhelp.prescription_items pi JOIN foodhelp.prescriptions pr ON pr.id = pi.prescription_id
     WHERE pr.person_id = $1 AND pr.reviewed_at IS NOT NULL
       AND pr.month = (SELECT max(month) FROM foodhelp.prescriptions WHERE person_id = $1 AND reviewed_at IS NOT NULL)`,
    [personId],
  );
  const rows = new Map<string, PrescriptionRow[]>();
  for (const row of result.rows) rows.set(row.mealTime, [...(rows.get(row.mealTime) ?? []), row]);
  return rows;
}

async function synchronizeRecipes(personId: string, pool: RecipeDatabase = getPool()) {
  const people = await pool.query('SELECT id FROM foodhelp.people WHERE id = $1 FOR UPDATE', [personId]);
  if (!people.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Persona no encontrada.');
  const targetRows = await latestPrescriptionRows(personId, pool);
  const recipes = await pool.query(
    `SELECT r.id, r.name, r.meal_time AS "mealTime", r.source_text AS "sourceText", r.review_notes AS "reviewNotes",
            r.instructions, r.ingredients, r.verified_at AS "verifiedAt", r.image_url AS "imageUrl",
            r.image_attribution AS "imageAttribution", r.image_license AS "imageLicense"
     FROM foodhelp.recipes r
     WHERE r.person_id IS NULL
     ORDER BY r.meal_time, r.name`,
  );
  const summary = { identical: 0, proportional: 0, different: 0, verified: 0, drafts: 0 };
  const foodIds = [...new Set(recipes.rows.flatMap((recipe) => (recipe.ingredients as RecipeEdit['ingredients']).map((ingredient) => ingredient.foodId)))];
  const foodResult = foodIds.length ? await pool.query<RecipeCatalogFood>(
    `SELECT id, food_group AS "group", base_quantity AS "baseQuantity", unit,
      is_free_consumption AS "isFreeConsumption", portion_pending AS "portionPending", verified_at AS "verifiedAt"
     FROM foodhelp.foods WHERE id = ANY($1::uuid[])`, [foodIds],
  ) : { rows: [] };
  const baseFoods = new Map(foodResult.rows.map((food) => [food.id, food]));
  const edits: (RecipeEdit & { baseRecipeId: string })[] = [];
  for (const recipe of recipes.rows) {
    const sourceRows = prescriptionFromIngredients(recipe.ingredients as RecipeEdit['ingredients'], baseFoods);
    const plan = planInheritance(sourceRows, targetRows.get(recipe.mealTime) ?? [], recipe.ingredients as RecipeEdit['ingredients']);
    summary[plan.mode] += 1;
    const reviewNotes = [...(recipe.reviewNotes as string[]), ...plan.notes];
    const edit: RecipeEdit = {
      personId, name: recipe.name, mealTime: recipe.mealTime, sourceText: recipe.sourceText ?? recipe.name,
      reviewNotes, instructions: recipe.instructions, ingredients: plan.ingredients,
      imageUrl: recipe.imageUrl, imageAttribution: recipe.imageAttribution, imageLicense: recipe.imageLicense,
      verify: Boolean(recipe.verifiedAt) && plan.mode !== 'different' && reviewNotes.length === 0,
    };
    if (edit.verify) {
      try {
        await validateRecipeForProfile(edit, pool, { foods: baseFoods, prescription: targetRows.get(recipe.mealTime) ?? [] });
      } catch (error) {
        edit.verify = false;
        edit.reviewNotes = [...edit.reviewNotes, error instanceof Error ? error.message : 'Revisa las equivalencias heredadas.'];
      }
    }
    edits.push({ ...edit, baseRecipeId: recipe.id });
    summary[edit.verify ? 'verified' : 'drafts'] += 1;
  }
  if (edits.length) {
    await pool.query(
      `INSERT INTO foodhelp.recipes
         (person_id, name, meal_time, source_text, review_notes, instructions, ingredients, verified_at,
          image_url, image_attribution, image_license, inherited_from_recipe_id)
       SELECT $1::uuid, copy.name, copy."mealTime", copy."sourceText", copy."reviewNotes", copy.instructions,
         copy.ingredients, CASE WHEN copy.verify THEN now() ELSE NULL END, copy."imageUrl", copy."imageAttribution",
         copy."imageLicense", copy."baseRecipeId"
       FROM jsonb_to_recordset($2::jsonb) AS copy(
         name text, "mealTime" text, "sourceText" text, "reviewNotes" text[], instructions jsonb,
         ingredients jsonb, verify boolean, "imageUrl" text, "imageAttribution" text, "imageLicense" text, "baseRecipeId" uuid)
       ON CONFLICT (person_id, inherited_from_recipe_id) WHERE inherited_from_recipe_id IS NOT NULL
       DO UPDATE SET name = EXCLUDED.name, meal_time = EXCLUDED.meal_time,
         source_text = EXCLUDED.source_text, review_notes = EXCLUDED.review_notes,
         instructions = EXCLUDED.instructions, ingredients = EXCLUDED.ingredients,
         verified_at = EXCLUDED.verified_at, image_url = EXCLUDED.image_url,
         image_attribution = EXCLUDED.image_attribution, image_license = EXCLUDED.image_license`,
      [personId, JSON.stringify(edits)],
    );
  }
  return { copied: recipes.rowCount ?? 0, ...summary };
}

async function getGenerationReadiness(weekStart: string, peopleIds: string[]) {
  const result = await getPool().query<{ ready: boolean; savedRecipes: boolean; verifiedFoods: boolean }>(
    `SELECT
       EXISTS (SELECT 1 FROM foodhelp.foods WHERE verified_at IS NOT NULL AND NOT is_free_consumption) AS "verifiedFoods",
       EXISTS (SELECT 1 FROM foodhelp.recipes WHERE verified_at IS NOT NULL) AS "savedRecipes",
       cardinality($1::uuid[]) > 0
       AND NOT EXISTS (
         SELECT 1 FROM unnest($1::uuid[]) AS selected(person_id)
         LEFT JOIN foodhelp.people p ON p.id = selected.person_id
         LEFT JOIN foodhelp.prescriptions pr ON pr.person_id = p.id
           AND pr.month = date_trunc('month', $2::date)::date AND pr.reviewed_at IS NOT NULL
         WHERE p.id IS NULL OR pr.id IS NULL
           OR NOT EXISTS (SELECT 1 FROM foodhelp.prescription_items pi WHERE pi.prescription_id = pr.id)
           OR EXISTS (
             SELECT 1 FROM foodhelp.prescription_items pi
             JOIN foodhelp.foods f ON f.id = pi.preferred_food_id
             WHERE pi.prescription_id = pr.id AND (f.portion_pending OR f.verified_at IS NULL)
           )
       ) AS ready`,
    [peopleIds, weekStart],
  );
  return result.rows[0];
}

export function createApiRouter(): Router {
  const router = Router();

  router.get('/foods', async (_request, response) => {
    const result = await getPool().query(
      `SELECT f.id, f.name, f.food_group AS "group", f.base_quantity AS "baseQuantity", f.unit, f.purchase_location AS "purchaseLocation",
              f.is_free_consumption AS "isFreeConsumption", f.portion_pending AS "portionPending", f.verified_at AS "verifiedAt",
              f.image_url AS "imageUrl", f.image_attribution AS "imageAttribution", f.image_license AS "imageLicense",
              COALESCE((SELECT jsonb_agg(jsonb_build_object(
                          'unitName', pu.unit_name, 'quantity', pu.quantity, 'unit', pu.ingredient_unit,
                          'purchaseQuantity', pu.purchase_quantity, 'purchaseUnit', pu.purchase_unit,
                          'isConfirmed', pu.is_confirmed, 'isApproximate', pu.is_approximate, 'roundUp', pu.round_up
                        ) ORDER BY pu.unit_name)
                        FROM foodhelp.food_purchase_units pu WHERE pu.food_id = f.id), '[]'::jsonb) AS "purchaseUnits"
       FROM foodhelp.foods f ORDER BY f.food_group, f.name`,
    );
    response.json({ items: result.rows });
  });

  router.post('/foods', async (request, response) => {
    const input = parseRequest(createFoodSchema, request.body);
    const result = await getPool().query(
      `INSERT INTO foodhelp.foods (name, food_group, base_quantity, unit, is_free_consumption, verified_at, portion_pending)
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() ELSE NULL END, $7)
        ON CONFLICT DO NOTHING
      RETURNING id, name, food_group AS "group", base_quantity AS "baseQuantity", unit, purchase_location AS "purchaseLocation",
         is_free_consumption AS "isFreeConsumption", portion_pending AS "portionPending", verified_at AS "verifiedAt", '[]'::jsonb AS "purchaseUnits"`,
      [input.name, input.group, input.baseQuantity, input.unit, input.isFreeConsumption, input.verified, input.portionPending ?? false],
    );
    if (!result.rowCount) throw new ApiError(409, 'CONFLICT', 'Este alimento ya existe. Sus equivalencias no se sustituyen al crear ingredientes.');
    response.status(201).json({ item: result.rows[0] });
  });

  router.put('/foods/:foodId/purchase-units', async (request, response) => {
    const { foodId } = parseRequest(foodIdPathSchema, request.params);
    const input = parseRequest(foodPurchaseUnitsSchema, request.body);
    const pool = getPool();
    const food = await pool.query<{ isFreeConsumption: boolean; unit: string | null }>(
      'SELECT is_free_consumption AS "isFreeConsumption", unit FROM foodhelp.foods WHERE id = $1', [foodId],
    );
    if (!food.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Alimento no encontrado.');
    if (!food.rows[0].isFreeConsumption && input.purchaseUnits.some((purchaseUnit) => canonicalUnit(purchaseUnit.unit) !== canonicalUnit(food.rows[0].unit ?? ''))) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'La unidad del empaque debe coincidir con la unidad porcionada del alimento.');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM foodhelp.food_purchase_units WHERE food_id = $1', [foodId]);
      for (const purchaseUnit of input.purchaseUnits) {
        await client.query(
          `INSERT INTO foodhelp.food_purchase_units
             (food_id, unit_name, quantity, ingredient_unit, purchase_quantity, purchase_unit, is_confirmed, is_approximate, round_up)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [foodId, purchaseUnit.unitName, purchaseUnit.quantity, canonicalUnit(purchaseUnit.unit), purchaseUnit.purchaseQuantity, purchaseUnit.purchaseUnit, purchaseUnit.isConfirmed, purchaseUnit.isApproximate, purchaseUnit.roundUp],
        );
      }
      await client.query('COMMIT');
      response.json({ purchaseUnits: input.purchaseUnits.map((unit) => ({ ...unit, unit: canonicalUnit(unit.unit) })) });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  router.get('/people', async (_request, response) => {
    const result = await getPool().query(
      `SELECT p.id, p.name, p.base_person_id AS "basePersonId",
              EXISTS (
                SELECT 1 FROM foodhelp.prescriptions pr
                WHERE pr.person_id = p.id AND pr.reviewed_at IS NOT NULL
                  AND EXISTS (SELECT 1 FROM foodhelp.prescription_items pi WHERE pi.prescription_id = pr.id)
              ) AS "prescriptionComplete"
       FROM foodhelp.people p ORDER BY p.created_at`,
    );
    response.json({ people: result.rows });
  });

  router.post('/people', async (request, response) => {
    const input = parseRequest(createPersonSchema, request.body);
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await client.query('INSERT INTO foodhelp.people (name) VALUES ($1) RETURNING id, name', [input.name]);
      const inheritance = await synchronizeRecipes(result.rows[0].id, client);
      await client.query('COMMIT');
      response.status(201).json({ person: { ...result.rows[0], prescriptionComplete: false }, inheritance });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  router.post('/people/:personId/inherit-recipes', async (request, response) => {
    const { personId } = parseRequest(personPathSchema, request.params);
    const input = parseRequest(inheritRecipesSchema, request.body);
    if (input.basePersonId !== null) throw new ApiError(422, 'VALIDATION_ERROR', 'Las recetas se sincronizan exclusivamente desde las recetas base.');
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const inheritance = await synchronizeRecipes(personId, client);
      await client.query('COMMIT');
      response.json({ inheritance });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  router.get('/people/:personId/prescriptions', async (request, response) => {
    const { personId } = parseRequest(personPathSchema, request.params);
    const pool = getPool();
    const person = await pool.query('SELECT id FROM foodhelp.people WHERE id = $1', [personId]);
    if (!person.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Persona no encontrada.');
    const result = await pool.query(
      `SELECT pr.id, pr.person_id AS "personId", to_char(pr.month, 'YYYY-MM') AS month,
              pr.indicated_on::text AS "indicatedOn", pr.reviewed_at AS "reviewedAt",
              COALESCE(jsonb_agg(jsonb_build_object(
                'mealTime', pi.meal_time, 'group', pi.food_group, 'equivalents', pi.equivalents::text,
                'requirementKind', pi.requirement_kind, 'preferredFoodId', pi.preferred_food_id, 'notes', pi.notes
              ) ORDER BY pi.meal_time, pi.food_group) FILTER (WHERE pi.id IS NOT NULL), '[]'::jsonb) AS meals
       FROM foodhelp.prescriptions pr LEFT JOIN foodhelp.prescription_items pi ON pi.prescription_id = pr.id
       WHERE pr.person_id = $1 GROUP BY pr.id ORDER BY pr.month DESC`,
      [personId],
    );
    response.json({ prescriptions: result.rows });
  });

  router.delete('/people/:personId/prescriptions/:prescriptionId', async (request, response) => {
    const { personId, prescriptionId } = parseRequest(prescriptionPathSchema, request.params);
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM foodhelp.people WHERE id = $1 FOR UPDATE', [personId]);
      const result = await client.query('DELETE FROM foodhelp.prescriptions WHERE id = $1 AND person_id = $2 RETURNING id', [prescriptionId, personId]);
      if (!result.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Prescripción no encontrada para esta persona.');
      await client.query('UPDATE foodhelp.recipes SET verified_at = NULL WHERE person_id = $1', [personId]);
      await synchronizeRecipes(personId, client);
      await client.query('COMMIT');
      response.status(204).end();
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  router.put('/people/:personId/prescription', async (request, response) => {
    const { personId } = parseRequest(personPathSchema, request.params);
    const input = parseRequest(prescriptionSchema, request.body);
    const meals = withZeroColacion(input.meals);
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const person = await client.query<{ basePersonId: string | null }>('SELECT base_person_id AS "basePersonId" FROM foodhelp.people WHERE id = $1 FOR UPDATE', [personId]);
      if (person.rowCount === 0) throw new ApiError(404, 'NOT_FOUND', 'Persona no encontrada.');
      const preferredIds = input.meals.flatMap((meal) => meal.preferredFoodId ? [meal.preferredFoodId] : []);
      if (preferredIds.length) {
        const foods = await client.query<{ id: string; group: string }>('SELECT id, food_group AS "group" FROM foodhelp.foods WHERE id = ANY($1::uuid[])', [preferredIds]);
        if (input.meals.some((meal) => meal.preferredFoodId && !foods.rows.some((food) => food.id === meal.preferredFoodId && food.group === meal.group))) {
          throw new ApiError(422, 'VALIDATION_ERROR', 'El alimento preferido debe existir y pertenecer al grupo indicado.');
        }
      }
      const prescription = await client.query(
        `INSERT INTO foodhelp.prescriptions (person_id, month, indicated_on, reviewed_at)
         VALUES ($1, ($2 || '-01')::date, $3::date, now())
         ON CONFLICT (person_id, month) DO UPDATE SET reviewed_at = now(),
           indicated_on = CASE WHEN $4 THEN EXCLUDED.indicated_on ELSE foodhelp.prescriptions.indicated_on END
         RETURNING id`,
        [personId, input.month, input.indicatedOn ?? null, input.indicatedOn !== undefined],
      );
      const prescriptionId = prescription.rows[0].id as string;
      await client.query('DELETE FROM foodhelp.prescription_items WHERE prescription_id = $1', [prescriptionId]);
      for (const meal of meals) {
        await client.query(
          `INSERT INTO foodhelp.prescription_items (prescription_id, meal_time, food_group, equivalents, requirement_kind, preferred_food_id, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [prescriptionId, meal.mealTime, meal.group, meal.equivalents, meal.requirementKind ?? 'exact', meal.preferredFoodId ?? null, meal.notes ?? null],
        );
      }
      await client.query('UPDATE foodhelp.recipes SET verified_at = NULL WHERE person_id = $1', [personId]);
      const inheritance = await synchronizeRecipes(personId, client);
      await client.query('COMMIT');
      response.json({ prescription: { id: prescriptionId, personId, month: input.month, indicatedOn: input.indicatedOn, reviewed: true, meals }, inheritance });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  router.post('/equivalents/calculate', async (request, response) => {
    const input = parseRequest(calculateEquivalentSchema, request.body);
    const result = await getPool().query<{ baseQuantity: string | null; unit: string | null; isFreeConsumption: boolean; verifiedAt: string | null }>(
      'SELECT base_quantity AS "baseQuantity", unit, is_free_consumption AS "isFreeConsumption", verified_at AS "verifiedAt" FROM foodhelp.foods WHERE id = $1',
      [input.foodId],
    );
    const food = result.rows[0];
    if (!food) throw new ApiError(404, 'NOT_FOUND', 'Alimento no encontrado.');
    if (!food.verifiedAt) throw new ApiError(422, 'VALIDATION_ERROR', 'El cálculo requiere un alimento verificado.');
    if (food.isFreeConsumption || !food.baseQuantity || !food.unit) throw new ApiError(422, 'VALIDATION_ERROR', 'El alimento es de consumo libre y no tiene equivalencia por porción.');
    if (food.unit !== input.unit) throw new ApiError(422, 'VALIDATION_ERROR', 'La unidad debe coincidir exactamente con la unidad verificada del alimento.');
    response.json(calculateEquivalent(input.quantity, food.baseQuantity));
  });

  router.get('/recipes', async (_request, response) => {
    const result = await getPool().query(
      `SELECT r.id, r.name, r.verified_at AS "verifiedAt", r.person_id AS "personId", p.name AS "personName",
          r.meal_time AS "mealTime", r.review_notes AS "reviewNotes", r.image_url AS "imageUrl",
          r.image_attribution AS "imageAttribution", r.image_license AS "imageLicense"
       FROM foodhelp.recipes r LEFT JOIN foodhelp.people p ON p.id = r.person_id ORDER BY r.created_at DESC, r.meal_time, r.name`,
    );
    response.json({ items: result.rows });
  });

  router.post('/recipes/matches', async (request, response) => {
    const input = parseRequest(recipeDiscoverySchema, request.body);
    const pool = getPool();
    const person = await pool.query('SELECT id FROM foodhelp.people WHERE id = $1', [input.personId]);
    if (!person.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Persona seleccionada no encontrada.');
    const selectedFoods = await pool.query('SELECT id FROM foodhelp.foods WHERE id = ANY($1::uuid[]) AND verified_at IS NOT NULL AND NOT portion_pending', [input.mainFoodIds]);
    if (selectedFoods.rowCount !== input.mainFoodIds.length) throw new ApiError(422, 'VALIDATION_ERROR', 'Los ingredientes principales deben existir y estar verificados.');
    const result = await pool.query(
            `SELECT r.id, r.name, r.verified_at AS "verifiedAt", r.person_id AS "personId", p.name AS "personName",
              r.meal_time AS "mealTime", r.review_notes AS "reviewNotes", r.ingredients, r.image_url AS "imageUrl",
              r.image_attribution AS "imageAttribution", r.image_license AS "imageLicense"
       FROM foodhelp.recipes r JOIN foodhelp.people p ON p.id = r.person_id
       WHERE r.person_id = $1 AND r.meal_time = $2 ORDER BY r.verified_at DESC NULLS LAST, r.created_at DESC`,
      [input.personId, input.mealTime],
    );
    const selected = new Set(input.mainFoodIds);
    const matches = result.rows.map((recipe) => {
      const ingredients = recipe.ingredients as { foodId: string }[];
      const matchedFoodIds = [...new Set(ingredients.map((ingredient) => ingredient.foodId).filter((foodId) => selected.has(foodId)))];
      return { ...recipe, matchCount: matchedFoodIds.length, matchedFoodIds };
    }).filter((recipe) => recipe.matchCount > 0)
      .sort((left, right) => right.matchCount - left.matchCount || Number(Boolean(right.verifiedAt)) - Number(Boolean(left.verifiedAt)));
    response.json({ matches });
  });

  router.post('/recipes/generate', async (request, response) => {
    const input = parseRequest(recipeDiscoverySchema, request.body);
    const pool = getPool();
    const person = await pool.query<{ id: string; name: string }>('SELECT id, name FROM foodhelp.people WHERE id = $1', [input.personId]);
    if (!person.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Persona seleccionada no encontrada.');
    const [foods, prescription] = await Promise.all([
      pool.query(`SELECT id, name, food_group AS "group", base_quantity AS "baseQuantity", unit,
                         is_free_consumption AS "isFreeConsumption", portion_pending AS "portionPending"
                  FROM foodhelp.foods WHERE verified_at IS NOT NULL ORDER BY food_group, name`),
      pool.query<{ group: string; equivalents: string; requirementKind: string }>(
        `SELECT pi.food_group AS "group", pi.equivalents::text AS equivalents, pi.requirement_kind AS "requirementKind"
         FROM foodhelp.prescription_items pi JOIN foodhelp.prescriptions pr ON pr.id = pi.prescription_id
         WHERE pr.person_id = $1 AND pr.reviewed_at IS NOT NULL
           AND pr.month = (SELECT max(month) FROM foodhelp.prescriptions WHERE person_id = $1 AND reviewed_at IS NOT NULL)
           AND pi.meal_time = $2`,
        [input.personId, input.mealTime],
      ),
    ]);
    if (!prescription.rowCount) throw new ApiError(409, 'MENU_BLOCKED', 'No hay una prescripción revisada para esa persona y tiempo de comida.');
    const selectedFoods = foods.rows.filter((food) => input.mainFoodIds.includes(food.id as string) && !food.portionPending);
    if (selectedFoods.length !== input.mainFoodIds.length) throw new ApiError(422, 'VALIDATION_ERROR', 'Selecciona ingredientes principales del catálogo verificado.');
    const context = JSON.stringify({
      personName: person.rows[0].name,
      mealTime: input.mealTime,
      selectedMainIngredients: selectedFoods,
      prescription: prescription.rows,
      verifiedCatalog: foods.rows.filter((food) => !food.portionPending),
      rules: [
        'Devuelve exactamente tres propuestas en una propiedad suggestions.',
        'Usa todos los ingredientes principales elegidos; emplea solo alimentos y unidades del catálogo.',
        'Suma cantidades de cada grupo exactamente a las equivalencias prescritas; se permiten submúltiplos y mezclas.',
        'Los alimentos de consumo libre no cuentan como equivalencias, aunque pueden llevar cantidades de compra.',
        'Propón combinaciones culinarias coherentes y conocidas; no mezcles salsas dulces con platos salados como chilaquiles.',
        'Si no puedes cumplir exactamente los grupos y cantidades, no inventes conversiones ni cambies la prescripción.',
        'Incluye nombre, instrucciones breves e ingredientes con foodId, cantidad en unidad catalogada, grupo e indicador de consumo libre.',
      ],
    });
    const proposals = await requestRecipeProposals(context);
    const selectedIds = new Set(input.mainFoodIds);
    const saved = [];
    const rejected: string[] = [];
    for (const proposal of proposals) {
      if (!input.mainFoodIds.every((foodId) => proposal.ingredients.some((ingredient) => ingredient.foodId === foodId))) {
        rejected.push(`${proposal.name}: no incluyó todos los ingredientes principales.`);
        continue;
      }
      const edit: RecipeEdit = {
        personId: input.personId,
        name: proposal.name,
        mealTime: input.mealTime,
        sourceText: `Propuesta generada con: ${selectedFoods.filter((food) => selectedIds.has(food.id as string)).map((food) => food.name).join(', ')}.`,
        reviewNotes: [],
        instructions: proposal.instructions,
        ingredients: proposal.ingredients.map((ingredient) => ({ ...ingredient, isFreeConsumption: ingredient.isFreeConsumption ?? false })),
        verify: true,
      };
      try {
        await validateRecipeForProfile(edit);
      } catch (error) {
        rejected.push(`${proposal.name}: ${error instanceof Error ? error.message : 'no coincide con la prescripción.'}`);
        continue;
      }
      const result = await pool.query(
        `INSERT INTO foodhelp.recipes (person_id, name, meal_time, source_text, review_notes, instructions, ingredients, verified_at)
         VALUES ($1, $2, $3, $4, ARRAY[]::text[], $5::jsonb, $6::jsonb, now())
         RETURNING id, name, verified_at AS "verifiedAt", person_id AS "personId", meal_time AS "mealTime",
           (SELECT p.name FROM foodhelp.people p WHERE p.id = $1) AS "personName", source_text AS "sourceText",
           review_notes AS "reviewNotes", instructions, ingredients, image_url AS "imageUrl",
           image_attribution AS "imageAttribution", image_license AS "imageLicense"`,
        [edit.personId, edit.name, edit.mealTime, edit.sourceText, JSON.stringify(edit.instructions), JSON.stringify(edit.ingredients)],
      );
      saved.push(result.rows[0]);
    }
    if (!saved.length) throw new ApiError(422, 'VALIDATION_ERROR', `Ninguna propuesta cumplió la prescripción. ${rejected.join(' ')}`);
    response.status(201).json({ recipes: saved, rejected });
  });

  router.get('/recipes/:id', async (request, response) => {
    const { id } = parseRequest(idPathSchema, request.params);
    const result = await getPool().query(
      `SELECT r.id, r.name, r.instructions, r.ingredients, r.verified_at AS "verifiedAt",
          r.person_id AS "personId", p.name AS "personName", r.meal_time AS "mealTime",
          r.source_text AS "sourceText", r.review_notes AS "reviewNotes", r.image_url AS "imageUrl",
          r.image_attribution AS "imageAttribution", r.image_license AS "imageLicense"
       FROM foodhelp.recipes r LEFT JOIN foodhelp.people p ON p.id = r.person_id WHERE r.id = $1`,
      [id],
    );
    if (!result.rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Receta no encontrada.');
    response.json({ recipe: result.rows[0] });
  });

  router.post('/recipes', async (request, response) => {
    const input = parseRequest(recipeEditSchema, request.body);
    input.ingredients = mergeRecipeIngredients(input.ingredients);
    const duplicate = await getPool().query(
      'SELECT id FROM foodhelp.recipes WHERE person_id IS NOT DISTINCT FROM $1::uuid AND name = $2 AND meal_time = $3 LIMIT 1',
      [input.personId, input.name, input.mealTime],
    );
    if (duplicate.rowCount) throw new ApiError(409, 'CONFLICT', 'Ya existe una receta con ese nombre para esta persona y comida.');
    await validateRecipeForProfile(input);
    const result = await getPool().query(
      `INSERT INTO foodhelp.recipes
         (person_id, name, meal_time, source_text, review_notes, instructions, ingredients, verified_at, image_url, image_attribution, image_license, inherited_from_recipe_id)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, CASE WHEN $8 THEN now() ELSE NULL END, $9, $10, $11,
         (SELECT id FROM foodhelp.recipes WHERE person_id IS NULL AND name = $2 AND meal_time = $3 AND $1::uuid IS NOT NULL LIMIT 1))
       RETURNING id, name, verified_at AS "verifiedAt", person_id AS "personId", meal_time AS "mealTime",
         (SELECT p.name FROM foodhelp.people p WHERE p.id = $1) AS "personName",
         source_text AS "sourceText", review_notes AS "reviewNotes", instructions, ingredients,
         image_url AS "imageUrl", image_attribution AS "imageAttribution", image_license AS "imageLicense"`,
      [input.personId, input.name, input.mealTime, input.sourceText, input.reviewNotes, JSON.stringify(input.instructions), JSON.stringify(input.ingredients), input.verify, input.imageUrl ?? null, input.imageAttribution ?? null, input.imageLicense ?? null],
    );
    response.status(201).json({ recipe: result.rows[0] });
  });

  router.put('/recipes/:id', async (request, response) => {
    const { id } = parseRequest(idPathSchema, request.params);
    const input = parseRequest(recipeEditSchema, request.body);
    input.ingredients = mergeRecipeIngredients(input.ingredients);
    const pool = getPool();
    const existing = await pool.query<{ personId: string | null; imageUrl?: string | null; imageAttribution?: string | null; imageLicense?: string | null }>(
      'SELECT person_id AS "personId", image_url AS "imageUrl", image_attribution AS "imageAttribution", image_license AS "imageLicense" FROM foodhelp.recipes WHERE id = $1', [id],
    );
    if (!existing.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Receta no encontrada.');
    await validateRecipeForProfile(input);

    const result = await pool.query(
      `UPDATE foodhelp.recipes SET person_id = $9, name = $2, meal_time = $3, source_text = $4,
         review_notes = $5, ingredients = $6::jsonb, instructions = $7::jsonb,
         verified_at = CASE WHEN $8 THEN now() ELSE NULL END, image_url = $10, image_attribution = $11, image_license = $12
       WHERE id = $1
       RETURNING id, name, verified_at AS "verifiedAt", person_id AS "personId", meal_time AS "mealTime",
        (SELECT p.name FROM foodhelp.people p WHERE p.id = $9) AS "personName",
        source_text AS "sourceText", review_notes AS "reviewNotes", instructions, ingredients,
        image_url AS "imageUrl", image_attribution AS "imageAttribution", image_license AS "imageLicense"`,
      [id, input.name, input.mealTime, input.sourceText, input.reviewNotes, JSON.stringify(input.ingredients), JSON.stringify(input.instructions), input.verify, input.personId,
        (input.imageUrl === undefined ? existing.rows[0].imageUrl : input.imageUrl) ?? null,
        (input.imageAttribution === undefined ? existing.rows[0].imageAttribution : input.imageAttribution) ?? null,
        (input.imageLicense === undefined ? existing.rows[0].imageLicense : input.imageLicense) ?? null],
    );
    response.json({ recipe: result.rows[0] });
  });

  router.post('/recipes/suggestions', async (request, response) => {
    const input = parseRequest(suggestionsRequestSchema, request.body);
    const readiness = await getGenerationReadiness(input.weekStart, input.peopleIds);
    if (!readiness?.ready || !readiness.verifiedFoods) throw new ApiError(409, 'MENU_BLOCKED', 'Faltan alimentos verificados o prescripciones revisadas con porciones confirmadas.');
    if (readiness.savedRecipes) throw new ApiError(409, 'CONFLICT', 'Revisa primero las recetas guardadas antes de solicitar propuestas externas.');

    const [foods, people] = await Promise.all([
      getPool().query(`SELECT id, name, food_group AS "group", base_quantity AS "baseQuantity", unit, is_free_consumption AS "isFreeConsumption" FROM foodhelp.foods WHERE verified_at IS NOT NULL ORDER BY food_group, name`),
      getPool().query(
        `SELECT p.id, pr.month::text AS month, pi.meal_time AS "mealTime", pi.food_group AS "group",
          pi.equivalents::text AS equivalents, pi.requirement_kind AS "requirementKind", pi.preferred_food_id AS "preferredFoodId", pi.notes
         FROM foodhelp.people p
         JOIN foodhelp.prescriptions pr ON pr.person_id = p.id AND pr.month = date_trunc('month', $2::date)::date AND pr.reviewed_at IS NOT NULL
         JOIN foodhelp.prescription_items pi ON pi.prescription_id = pr.id
         WHERE p.id = ANY($1::uuid[]) ORDER BY p.id, pi.meal_time, pi.food_group`,
        [input.peopleIds, input.weekStart],
      ),
    ]);
    const context = JSON.stringify({ weekStart: input.weekStart, verifiedFoods: foods.rows, reviewedPrescriptions: people.rows });
    const suggestions = await requestRecipeProposals(context);
    const available = new Map(foods.rows.map((food) => [food.id as string, food]));
    const allValid = suggestions.every((recipe) => recipe.ingredients.every((ingredient) => {
      const food = available.get(ingredient.foodId);
      return food && food.group === ingredient.group
        && food.isFreeConsumption === ingredient.isFreeConsumption && food.unit === ingredient.unit;
    }));
    if (!allValid) throw new ApiError(422, 'VALIDATION_ERROR', 'Se descartaron propuestas con alimentos o unidades que no coinciden con el catalogo revisado.');
    response.json({ suggestions });
  });

  router.get('/menus/:weekStart', async (request, response) => {
    const { weekStart } = parseRequest(weekPathSchema, request.params);
    const result = await getPool().query(
      `SELECT person_id AS "personId", menu_data AS "menuData", reviewed_at AS "reviewedAt"
       FROM foodhelp.weekly_menus WHERE week_start = $1::date ORDER BY person_id`,
      [weekStart],
    );
    if (result.rowCount === 0) throw new ApiError(404, 'NOT_FOUND', 'No hay un menu guardado para esta semana.');
    response.json({ weekStart, days: result.rows });
  });

  router.post('/menus/generate', async (request, response) => {
    const input = parseRequest(generateMenuRequestSchema, request.body);
    const readiness = await getGenerationReadiness(input.weekStart, input.peopleIds);
    const reason = getGenerationBlockReason({
      verifiedFoods: Boolean(readiness?.verifiedFoods),
      prescriptionsReviewed: Boolean(readiness?.ready),
      plannerApproved: false,
    });
    if (reason) throw new ApiError(409, 'MENU_BLOCKED', reason);
    response.status(501).json({ error: { code: 'MENU_BLOCKED', message: 'No hay un planificador clínico aprobado.', details: null } });
  });

  router.get('/shopping-list/:weekStart', async (request, response) => {
    const { weekStart } = parseRequest(weekPathSchema, request.params);
    const queryIds = request.query.peopleIds;
    const peopleIds = parseRequest(shoppingListQuerySchema, {
      peopleIds: Array.isArray(queryIds) ? queryIds : queryIds ? [queryIds] : [],
    }).peopleIds;
    const result = await getPool().query(
      `SELECT item->>'foodId' AS "foodId", item->>'name' AS name, item->>'unit' AS unit,
              SUM((item->>'quantity')::numeric)::text AS quantity
       FROM foodhelp.weekly_menus wm
       CROSS JOIN LATERAL jsonb_array_elements(wm.menu_data->'shoppingItems') AS item
      WHERE wm.week_start = $1::date AND wm.person_id = ANY($2::uuid[])
      GROUP BY item->>'foodId', item->>'name', item->>'unit' ORDER BY item->>'name', item->>'unit'`,
          [weekStart, peopleIds],
    );
    if (result.rowCount === 0) throw new ApiError(404, 'NOT_FOUND', 'No hay compras calculables para esta semana.');
    response.json({ items: result.rows });
  });

  async function calculateShoppingList(body: unknown) {
    const input = parseRequest(shoppingPlanSchema, body);
    type ProfileSelection = { personId: string; peopleCount: number; meals: { mealTime: string; recipeIds: string[] }[] };
    let participants: ProfileSelection[];
    let profileNames: Map<string, string>;
    let recipes: Map<string, { id: string; name: string; personId: string | null; mealTime: string; ingredients: RecipeEdit['ingredients']; instructions?: string[]; verifiedAt?: unknown; baseRecipeId?: string | null }>;
    if ('meals' in input) {
      const requested = input.participants?.map((participant) => ({ personId: participant.personId, peopleCount: participant.peopleCount ?? 1 }))
        .filter((participant) => participant.peopleCount > 0);
      const people = await getPool().query<{ id: string; name: string }>(
        `SELECT id, name FROM foodhelp.people ${requested ? 'WHERE id = ANY($1::uuid[])' : ''} ORDER BY created_at`,
        requested ? [requested.map((participant) => participant.personId)] : [],
      );
      profileNames = new Map(people.rows.map((person) => [person.id, person.name]));
      const profiles = requested ?? people.rows.map((person) => ({ personId: person.id, peopleCount: 1 }));
      if (!profiles.length || profiles.some((profile) => !profileNames.has(profile.personId))) throw new ApiError(404, 'NOT_FOUND', 'Uno de los perfiles seleccionados ya no existe.');
      const baseIds = [...new Set(input.meals.flatMap((meal) => meal.recipeIds))];
      const result = await getPool().query(
        `SELECT id, name, person_id AS "personId", meal_time AS "mealTime", ingredients, instructions,
          verified_at AS "verifiedAt", inherited_from_recipe_id AS "baseRecipeId"
         FROM foodhelp.recipes WHERE id = ANY($1::uuid[])
           OR (person_id = ANY($2::uuid[]) AND inherited_from_recipe_id = ANY($1::uuid[]))`,
        [baseIds, profiles.map((profile) => profile.personId)],
      );
      recipes = new Map(result.rows.map((recipe) => [recipe.id, recipe]));
      const copies = new Map(result.rows.filter((recipe) => recipe.personId !== null && recipe.baseRecipeId)
        .map((recipe) => [`${recipe.personId}\u0000${recipe.baseRecipeId}`, recipe]));
      participants = profiles.map((profile) => ({ ...profile, meals: input.meals.map((meal) => ({
        mealTime: meal.mealTime,
        recipeIds: meal.recipeIds.map((baseId) => {
          const base = recipes.get(baseId);
          if (!base || base.personId !== null || base.mealTime !== meal.mealTime) throw new ApiError(422, 'VALIDATION_ERROR', 'Selecciona recetas base del tiempo de comida correspondiente.');
          if (!base.verifiedAt) throw new ApiError(409, 'MENU_BLOCKED', `La receta base "${base.name}" no está verificada.`);
          const copy = copies.get(`${profile.personId}\u0000${baseId}`);
          if (!copy || !copy.verifiedAt || copy.mealTime !== meal.mealTime) {
            throw new ApiError(409, 'MENU_BLOCKED', `${profileNames.get(profile.personId)}: "${base.name}" no tiene una copia adaptada y verificada para este tiempo de comida.`);
          }
          return copy.id as string;
        }),
      })) }));
    } else {
      const participant = input.participants[0];
      const person = await getPool().query<{ name: string }>('SELECT name FROM foodhelp.people WHERE id = $1', [participant.personId]);
      if (!person.rowCount) throw new ApiError(404, 'NOT_FOUND', 'La persona seleccionada ya no existe.');
      profileNames = new Map([[participant.personId, person.rows[0].name]]);
      participants = [{ ...participant, peopleCount: input.peopleCount }];
      const recipeIds = [...new Set(participant.meals.flatMap((meal) => meal.recipeIds))];
      const recipeResult = await getPool().query(
      `SELECT id, name, person_id AS "personId", meal_time AS "mealTime", ingredients, instructions
       FROM foodhelp.recipes WHERE id = ANY($1::uuid[]) AND verified_at IS NOT NULL`, [recipeIds],
      );
      recipes = new Map(recipeResult.rows.map((recipe) => [recipe.id as string, recipe]));
    }
    const recipeIds = [...new Set(participants.flatMap((participant) => participant.meals.flatMap((meal) => meal.recipeIds)))];
    const peopleCount = participants.reduce((total, participant) => total + participant.peopleCount, 0);
    const daysPerDish = input.daysPerDish ?? 1;
    const ingredientTotals = new Map<string, { foodId: string; quantities: string[]; unit: string }>();
    const usage: { personId: string; mealTime: string; recipeId: string; day: number; peopleCount: number }[] = [];

    for (const participant of participants) {
      const servings = participant.peopleCount * daysPerDish;
      for (let day = 0; day < input.days; day += 1) {
        for (const meal of participant.meals) {
          const recipeId = meal.recipeIds[day];
          if (!canRepeatShoppingMeal(meal.mealTime) && day > 0 && recipeId === meal.recipeIds[day - 1]) throw new ApiError(422, 'VALIDATION_ERROR', 'Elige un almuerzo o comida distinto al del día anterior.');
          const recipe = recipes.get(recipeId);
          if (!recipe) throw new ApiError(409, 'MENU_BLOCKED', 'Todas las recetas deben tener ingredientes completos y verificados antes de calcular compras.');
          if (recipe.personId !== participant.personId || recipe.mealTime !== meal.mealTime) {
            throw new ApiError(422, 'VALIDATION_ERROR', 'La receta debe estar verificada para esa persona y ese tiempo de comida.');
          }
          usage.push({ personId: participant.personId, mealTime: meal.mealTime, recipeId, day: day + 1, peopleCount: participant.peopleCount });
          for (const ingredient of recipe.ingredients) {
            if (ingredient.quantity === null && ingredient.unit === null) {
              if (ingredient.isFreeConsumption && ingredient.group === 'Verduras') {
                const key = `${ingredient.foodId}\u0000porciones`;
                const item = ingredientTotals.get(key) ?? { foodId: ingredient.foodId, quantities: [], unit: 'porciones' };
                item.quantities.push(String(servings));
                ingredientTotals.set(key, item);
              }
              continue;
            }
            if (!ingredient.quantity || !ingredient.unit) throw new ApiError(409, 'MENU_BLOCKED', 'Un ingrediente de receta contiene solo cantidad o unidad.');
            const unit = canonicalUnit(ingredient.unit);
            const key = `${ingredient.foodId}\u0000${unit}`;
            const item = ingredientTotals.get(key) ?? { foodId: ingredient.foodId, quantities: [], unit };
            item.quantities.push(multiplyAmount(ingredient.quantity, servings));
            ingredientTotals.set(key, item);
          }
        }
      }
    }

    const foodIds = [...new Set([
      ...[...ingredientTotals.values()].map((item) => item.foodId),
      ...[...recipes.values()].flatMap((recipe) => recipe.ingredients.map((ingredient) => ingredient.foodId)),
    ])];
    const foodResult = foodIds.length ? await getPool().query(
      `SELECT f.id, f.name, f.food_group AS "group", f.base_quantity AS "baseQuantity", f.purchase_location AS "purchaseLocation",
              COALESCE(jsonb_agg(jsonb_build_object(
                'unitName', pu.unit_name, 'quantity', pu.quantity, 'unit', pu.ingredient_unit,
                'purchaseQuantity', pu.purchase_quantity, 'purchaseUnit', pu.purchase_unit,
                'isConfirmed', pu.is_confirmed, 'isApproximate', pu.is_approximate, 'roundUp', pu.round_up
              ))
                FILTER (WHERE pu.id IS NOT NULL), '[]'::jsonb) AS "purchaseUnits"
       FROM foodhelp.foods f LEFT JOIN foodhelp.food_purchase_units pu ON pu.food_id = f.id
       WHERE f.id = ANY($1::uuid[]) GROUP BY f.id`, [foodIds],
    ) : { rows: [] };
    const foods = new Map(foodResult.rows.map((food) => [food.id as string, food]));
    const items = [...ingredientTotals.entries()].map(([key, item]) => ({
      foodId: item.foodId,
      name: (foods.get(item.foodId)?.name as string | undefined) ?? 'Alimento desconocido',
      group: (foods.get(item.foodId)?.group as string | undefined) ?? 'Otros',
      purchaseLocation: foods.get(item.foodId)?.purchaseLocation ?? 'Supermercado',
      unit: item.unit,
      quantity: sumAmounts(item.quantities),
      purchaseOptions: ((foods.get(item.foodId)?.purchaseUnits ?? []) as { unitName: string; quantity: string; unit: string; purchaseQuantity: string; purchaseUnit: string; isConfirmed: boolean; isApproximate: boolean; roundUp: boolean }[])
        .filter((purchaseUnit) => purchaseUnit.isConfirmed && canonicalUnit(purchaseUnit.unit) === item.unit && canonicalUnit(purchaseUnit.purchaseUnit) !== item.unit)
        .map((purchaseUnit) => {
          const ingredientTotal = sumAmounts(item.quantities);
          const quantity = purchaseUnit.roundUp
            ? multiplyAmount(purchaseUnit.purchaseQuantity, Number(divideRoundUp(ingredientTotal, purchaseUnit.quantity)))
            : (() => {
              const ratio = equivalentFraction(ingredientTotal, purchaseUnit.quantity);
              const ratioAmount = ratio.denominator === '1' ? ratio.numerator : `${ratio.numerator}/${ratio.denominator}`;
              return multiplyAmounts(ratioAmount, purchaseUnit.purchaseQuantity);
            })();
          return {
            unitName: purchaseUnit.unitName,
            quantity,
            contents: purchaseUnit.quantity,
            unit: item.unit,
            purchaseUnit: purchaseUnit.purchaseUnit,
            isApproximate: purchaseUnit.isApproximate,
          };
        }),
      purchasePending: !((foods.get(item.foodId)?.purchaseUnits ?? []) as { isConfirmed: boolean; unit: string }[])
        .some((purchaseUnit) => purchaseUnit.isConfirmed && canonicalUnit(purchaseUnit.unit) === item.unit),
    })).sort((left, right) => left.name.localeCompare(right.name, 'es') || left.unit.localeCompare(right.unit, 'es'));
    const menuSelections = 'meals' in input ? input.meals.flatMap((meal) => meal.recipeIds.map((recipeId, day) => ({ day: day + 1, mealTime: meal.mealTime, recipeId }))) : usage;
    const prescriptionFor = (recipe: { ingredients: RecipeEdit['ingredients'] }): PrescriptionRow[] | null => {
      try { return prescriptionFromIngredients(recipe.ingredients, foods); } catch { return null; }
    };
    type MenuDetails = { prescription: PrescriptionRow[] | null; adaptations: { personName: string; changes: { group: string; equivalents: string }[] }[] };
    const menuDetails = new Map<string, MenuDetails>();
    if ('meals' in input) {
      for (const [mealIndex, meal] of input.meals.entries()) {
        meal.recipeIds.forEach((baseId, dayIndex) => {
          if (menuDetails.has(baseId)) return;
          const prescription = prescriptionFor(recipes.get(baseId)!);
          const adaptations = prescription ? participants.flatMap((participant) => {
            const copy = recipes.get(participant.meals[mealIndex].recipeIds[dayIndex]);
            const copyPrescription = copy ? prescriptionFor(copy) : null;
            const changes = copyPrescription ? prescriptionDifference(prescription, copyPrescription) : [];
            return changes.length ? [{ personName: profileNames.get(participant.personId)!, changes }] : [];
          }) : [];
          menuDetails.set(baseId, { prescription, adaptations });
        });
      }
    }
    const menu = menuSelections.flatMap((entry) => Array.from({ length: daysPerDish }, (_value, offset) => ({
      day: (entry.day - 1) * daysPerDish + offset + 1,
      mealTime: entry.mealTime, recipeName: recipes.get(entry.recipeId)!.name as string, recipeId: entry.recipeId,
      ...(menuDetails.get(entry.recipeId) ?? {}),
    })));
    const selectedRecipes = recipeIds.map((id) => {
      const recipe = recipes.get(id)!;
      return { id, name: recipe.name, mealTime: recipe.mealTime, instructions: recipe.instructions ?? [],
        ...('meals' in input ? { personName: profileNames.get(recipe.personId!), baseRecipeId: recipe.baseRecipeId,
          baseName: recipes.get(recipe.baseRecipeId ?? '')?.name,
        } : {}),
      };
    });
    const totalDays = input.days * daysPerDish;
    return { days: totalDays, menuCount: input.days, daysPerDish, participantCount: peopleCount, peopleCount,
      personName: participants.length === 1 ? profileNames.get(participants[0].personId)! : 'Menú compartido',
      participants: participants.map((participant) => ({ personId: participant.personId, personName: profileNames.get(participant.personId), peopleCount: participant.peopleCount, days: totalDays })),
      usage, menu, recipes: selectedRecipes, items };
  }

  router.post('/shopping-list/calculate', async (request, response) => {
    response.json(await calculateShoppingList(request.body));
  });

  router.post('/shopping-list/pdf', async (request, response) => {
    streamShoppingPdf(response, await calculateShoppingList(request.body));
  });

  router.post('/exports/pdf', async (request, response) => {
    const input = parseRequest(pdfRequestSchema, request.body);
    if (input.kind === 'shopping') {
      const shopping = await getPool().query<{ name: string; quantity: string; unit: string }>(
        `SELECT item->>'name' AS name, SUM((item->>'quantity')::numeric)::text AS quantity, item->>'unit' AS unit
         FROM foodhelp.weekly_menus wm
         CROSS JOIN LATERAL jsonb_array_elements(wm.menu_data->'shoppingItems') AS item
         WHERE wm.week_start = $1::date AND wm.person_id = ANY($2::uuid[])
         GROUP BY item->>'foodId', item->>'name', item->>'unit' ORDER BY item->>'name', item->>'unit'`,
        [input.weekStart, input.peopleIds],
      );
      if (shopping.rowCount === 0) throw new ApiError(409, 'MENU_BLOCKED', 'No hay compras calculables para las personas seleccionadas.');
      streamPdf(response, `Compras ${input.weekStart}`, shopping.rows.map((item) => `${item.name}: ${item.quantity} ${item.unit}`));
      return;
    }
    const result = await getPool().query<{ name: string; menuData: unknown }>(
      `SELECT p.name, wm.menu_data AS "menuData"
       FROM foodhelp.weekly_menus wm JOIN foodhelp.people p ON p.id = wm.person_id
       WHERE wm.week_start = $1::date AND wm.person_id = ANY($2::uuid[])
       ORDER BY p.name`,
      [input.weekStart, input.peopleIds],
    );
    if (result.rowCount !== input.peopleIds.length) throw new ApiError(409, 'MENU_BLOCKED', 'No hay un plan revisado para todas las personas seleccionadas.');
    const rows = result.rows.map((entry) => `${entry.name}: ${JSON.stringify(entry.menuData)}`);
    streamPdf(response, `Menu ${input.weekStart}`, rows);
  });

  router.use((_request, _response, next) => next(new ApiError(404, 'NOT_FOUND', 'Ruta de API no encontrada.')));
  return router;
}