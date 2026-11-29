import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './index';

afterEach(() => vi.unstubAllGlobals());

describe('cliente API same-origin', () => {
  it('sends one set of base selections with independent diner counts per profile', async () => {
    const plan = {
      days: 1, daysPerDish: 2,
      meals: ['Desayuno', 'Almuerzo', 'Comida', 'Cena'].map((mealTime) => ({ mealTime: mealTime as 'Desayuno' | 'Almuerzo' | 'Comida' | 'Cena', recipeIds: ['base-recipe'] })),
      participants: [{ personId: 'patricia', peopleCount: 3 }, { personId: 'laura', peopleCount: 1 }, { personId: 'victor', peopleCount: 1 }],
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], participants: plan.participants, peopleCount: 5 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.calculateShopping(plan)).resolves.toMatchObject({ peopleCount: 5 });
    expect(fetchMock).toHaveBeenCalledWith('/api/shopping-list/calculate', expect.objectContaining({ body: JSON.stringify(plan) }));
  });
  it('creates profiles without a manual recipe inheritance source', async () => {
    const person = { id: 'person-id', name: 'Nuevo', prescriptionComplete: false };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ person, inheritance: { copied: 2, drafts: 2 } }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.createPerson('Nuevo')).resolves.toEqual(person);
    expect(fetchMock).toHaveBeenCalledWith('/api/people', expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'Nuevo' }) }));
  });
  it('lists and deletes prescriptions using the selected person and CSRF header', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ prescriptions: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.listPrescriptions('person-id')).resolves.toEqual([]);
    await expect(api.deletePrescription('person-id', 'prescription-id')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/people/person-id/prescriptions/prescription-id', expect.objectContaining({ method: 'DELETE', headers: { 'x-foodhelp-request': '1' } }));
  });

  it('saves recipe edits and requests a deterministic shopping calculation', async () => {
    const recipe = { id: 'recipe-id', name: 'Receta', verifiedAt: null, personId: 'person-id', personName: 'Patricia', mealTime: 'Comida' as const, sourceText: 'Texto', reviewNotes: [], instructions: [], ingredients: [] };
    const result = { days: 3, participantCount: 2, peopleCount: 2, participants: [{ personId: 'person-id', days: 3 }], usage: [], items: [{ foodId: 'food-id', name: 'Tortilla', unit: 'piezas', quantity: '18', purchaseOptions: [] }] };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ recipe }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(result), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.updateRecipe('recipe-id', { ...recipe, verify: false })).resolves.toMatchObject({ id: 'recipe-id' });
    await expect(api.calculateShopping({ days: 3, peopleCount: 2, participants: [{ personId: 'person-id', meals: ['Desayuno', 'Almuerzo', 'Comida', 'Cena'].map((mealTime) => ({ mealTime: mealTime as 'Desayuno' | 'Almuerzo' | 'Comida' | 'Cena', recipeIds: ['recipe-id', 'recipe-id-2', 'recipe-id-3'] })) }] })).resolves.toEqual(result);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/shopping-list/calculate', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'x-foodhelp-request': '1' }) }));
  });
  it('trata una semana sin menú guardado como lista vacía', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'No hay un menu guardado para esta semana.' } }), { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.getWeek('2026-11-30')).resolves.toEqual([]);
  });

  it('carga alimentos del backend sin cambiar de origen', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.listFoods()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith('/api/foods', expect.objectContaining({ credentials: 'same-origin' }));
  });

  it('saves purchase-unit relations through the same-origin API', async () => {
    const purchaseUnits = [{ unitName: 'paquetes', quantity: '12', unit: 'rebanadas', purchaseQuantity: '1', purchaseUnit: 'paquetes', isConfirmed: true, isApproximate: false, roundUp: true }];
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ purchaseUnits }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.setFoodPurchaseUnits('food-id', purchaseUnits)).resolves.toEqual(purchaseUnits);
    expect(fetchMock).toHaveBeenCalledWith('/api/foods/food-id/purchase-units', expect.objectContaining({ method: 'PUT', headers: expect.objectContaining({ 'x-foodhelp-request': '1' }) }));
  });

  it('envía mutaciones al mismo origen con el encabezado CSRF acordado', async () => {
    const item = { id: '00000000-0000-4000-8000-000000000001', name: 'Dato familiar', group: 'Frutas', baseQuantity: '1', unit: 'unidad', verifiedAt: null };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ item }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    await api.createFood({ name: 'Dato familiar', group: 'Frutas', baseQuantity: '1', unit: 'unidad', isFreeConsumption: false, verified: false });
    expect(fetchMock).toHaveBeenCalledWith('/api/foods', expect.objectContaining({
      credentials: 'same-origin',
      headers: expect.objectContaining({ 'x-foodhelp-request': '1', 'Content-Type': 'application/json' }),
    }));
  });

  it('creates a recipe manually and searches saved matches before any AI request', async () => {
    const recipe = { id: 'recipe-id', name: 'Receta', verifiedAt: null, personId: 'person-id', personName: 'Patricia', mealTime: 'Comida', sourceText: 'Texto', reviewNotes: [], instructions: [], ingredients: [] };
    const matches = [{ ...recipe, matchCount: 1, matchedFoodIds: ['food-id'] }];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ recipe }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ matches }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.createRecipe({ ...recipe, mealTime: 'Comida' as const, verify: false })).resolves.toMatchObject({ id: 'recipe-id' });
    await expect(api.findRecipeMatches({ personId: 'person-id', mealTime: 'Comida', mainFoodIds: ['food-id'] })).resolves.toEqual(matches);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/recipes', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/recipes/matches', expect.objectContaining({ method: 'POST' }));
  });
});