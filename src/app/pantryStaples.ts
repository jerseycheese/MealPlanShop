import { matchesPantryStaple } from './matchesPantryStaple';
import { normalize } from '../../normalize';
import type {
  DayPlan,
  ExtraItem,
  ShoppingListItem,
  UserPreferences,
} from '../../types';
import { MEAL_TYPES } from '../../types';
import { buildShoppingListRows } from './formatShoppingListText';
import { rowKeys } from './shoppingItemKey';

// The single place pantryStaples gets edited from the shopping list. Staples mean
// "I always have this, keep it off the list", so the list and the staples are
// mutually exclusive: typing an item in drops its staple, buying one restocks it.
// Both directions go through here so they share one matching rule.
//
// Matching is matchesPantryStaple (the same rule filterPantry hides rows with):
// an item "is" a staple when the staple's words are the item's trailing words.
// So typing "extra virgin olive oil" drops the "olive oil" staple, while typing
// "oil" leaves it alone.
export interface StapleChanges {
  // Item names that were put on the list: any staple they match is dropped.
  dropMatching?: string[];
  // Item names to remember as staples, unless an existing staple already covers them.
  add?: string[];
}

export function applyStapleChanges(
  staples: string[],
  { dropMatching = [], add = [] }: StapleChanges
): string[] {
  const next = staples.filter(
    (staple) => !dropMatching.some((name) => matchesPantryStaple(name, staple))
  );
  for (const raw of add) {
    const name = raw.trim();
    if (!name || next.some((staple) => matchesPantryStaple(name, staple))) {
      continue;
    }
    next.push(name);
  }
  return next;
}

// Does any meal in the plan use an ingredient that one of these staples covers?
// If not, dropping them can't change what generation would produce.
export function planUsesStaples(
  weekPlan: DayPlan[],
  staples: string[]
): boolean {
  return weekPlan.some((day) =>
    MEAL_TYPES.map((t) => day[t]).some((meal) =>
      [
        ...(meal?.ingredients ?? []),
        ...(meal?.variants?.flatMap((v) => v.ingredients) ?? []),
      ].some((ing) => staples.some((s) => matchesPantryStaple(ing.name, s)))
    )
  );
}

// After a staple edit on a fresh plan, can the plan stay fresh? Only a pure drop
// of staples no meal uses: an add, or a drop the plan relies on, could change
// what generation would produce, so the plan has to go stale.
export function stapleChangeKeepsPlanFresh(
  weekPlan: DayPlan[],
  added: string[],
  dropped: string[]
): boolean {
  return added.length === 0 && !planUsesStaples(weekPlan, dropped);
}

export function withStaples(
  prefs: UserPreferences,
  staples: string[]
): UserPreferences {
  return { ...prefs, pantryStaples: staples };
}

// Only shelf-stable "pantry" items come back as staples when bought. Perishables
// (produce, meat, seafood, deli, dairy, bakery) are bought and used up each trip,
// so a staple would wrongly keep them off future lists. snacks and beverages are
// left out too: coffee and seltzer are recurring buys, not standing stock.
const RESTOCK_CATEGORY = 'pantry';

// Names of checked pantry-category rows, from the meal-plan list and extras, to
// fold into pantryStaples when the user finishes the trip. Rows and keys come
// from the same helpers the screen uses, so a checked row is matched exactly.
export function pantryItemsToRestock(
  items: ShoppingListItem[],
  extras: ExtraItem[],
  checkedKeys: Set<string>
): string[] {
  return buildShoppingListRows(items, extras)
    .filter(
      (row) =>
        normalize(row.item.category) === RESTOCK_CATEGORY &&
        rowKeys(row).some((key) => checkedKeys.has(key))
    )
    .map((row) => row.item.name.trim());
}
