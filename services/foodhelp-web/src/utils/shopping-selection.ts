import type { mealTimes } from '@foodhelp/contracts';

export const shoppingSelectionStorageKey = 'foodhelp.shoppingSelection';

type MealTime = (typeof mealTimes)[number];

export type SavedShoppingSelection = {
  savedAt: string;
  daysPerDish: number;
  menus: { meals: { mealTime: MealTime; recipeId: string; recipeName: string }[] }[];
  participants: { personId: string; personName: string; peopleCount: number }[];
};

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function saveShoppingSelection(selection: SavedShoppingSelection, storage: KeyValueStorage = localStorage): void {
  storage.setItem(shoppingSelectionStorageKey, JSON.stringify(selection));
}

export function formatSavedAt(savedAt: string): string {
  return new Date(savedAt).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
}

export function loadShoppingSelection(storage: KeyValueStorage = localStorage): SavedShoppingSelection | null {
  try {
    const raw = storage.getItem(shoppingSelectionStorageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedShoppingSelection> | null;
    return parsed && typeof parsed.savedAt === 'string' && Array.isArray(parsed.menus) && Array.isArray(parsed.participants)
      ? parsed as SavedShoppingSelection
      : null;
  } catch {
    return null;
  }
}
