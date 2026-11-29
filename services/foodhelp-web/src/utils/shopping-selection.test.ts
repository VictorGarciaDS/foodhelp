import { describe, expect, it } from 'vitest';
import { loadShoppingSelection, saveShoppingSelection, shoppingSelectionStorageKey, type SavedShoppingSelection } from './shopping-selection';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

const selection: SavedShoppingSelection = {
  savedAt: '2026-11-29T17:00:00.000Z',
  daysPerDish: 2,
  menus: [{ meals: [{ mealTime: 'Comida', recipeId: 'r1', recipeName: 'Sopa de verduras' }] }],
  participants: [{ personId: 'p1', personName: 'Ana', peopleCount: 2 }],
};

describe('shopping selection storage', () => {
  it('returns the last saved selection', () => {
    const storage = memoryStorage();
    saveShoppingSelection({ ...selection, savedAt: '2026-11-01T00:00:00.000Z' }, storage);
    saveShoppingSelection(selection, storage);
    expect(loadShoppingSelection(storage)).toEqual(selection);
  });

  it('returns null when nothing was saved or the stored value is invalid', () => {
    expect(loadShoppingSelection(memoryStorage())).toBeNull();
    expect(loadShoppingSelection(memoryStorage({ [shoppingSelectionStorageKey]: '{not json' }))).toBeNull();
    expect(loadShoppingSelection(memoryStorage({ [shoppingSelectionStorageKey]: '{"savedAt":1}' }))).toBeNull();
  });
});
