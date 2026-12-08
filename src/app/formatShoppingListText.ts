import type { ShoppingListItem, ExtraItem } from '../../types';
import { normalize } from '../../normalize';

// Aisle order for the on-screen list and the exported text alike.
const CATEGORY_ORDER = [
  'produce',
  'meat',
  'seafood',
  'deli',
  'dairy',
  'bakery',
  'pantry',
  'snacks',
  'beverages',
];

// One textarea line = one extra item. Trim and drop blanks so a stray newline
// doesn't become an empty reminder when the list is pasted.
export function parseExtraItems(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function categoryRank(category: string): number {
  const i = CATEGORY_ORDER.indexOf((category || 'other').toLowerCase());
  return i === -1 ? CATEGORY_ORDER.length : i;
}

export type ShoppingRow =
  // shadowsExtra: a same-named extra is folded into this meal-plan item.
  | { kind: 'meal'; item: ShoppingListItem; shadowsExtra: boolean }
  | { kind: 'extra'; item: ExtraItem };

// Deduped, aisle-ordered rows: the one list behind the screen, the copied text
// and the Reminders push. Meal-plan items and the user's extras merge into one
// list (so an extra slots into its aisle rather than trailing at the end), then
// de-dupe by normalized name with meal-plan items winning over a same-named
// extra, so a "cumin" ingredient beats an added "Cumin".
//
// The Map keeps insertion order and Array.prototype.sort is stable, so meal
// items stay ahead of extras within an aisle.
export function buildShoppingListRows(
  items: ShoppingListItem[],
  extras: ExtraItem[]
): ShoppingRow[] {
  const rows = new Map<string, ShoppingRow>();
  for (const item of items) {
    const name = normalize(item.name);
    if (name && !rows.has(name)) {
      rows.set(name, { kind: 'meal', item, shadowsExtra: false });
    }
  }
  for (const extra of extras) {
    const name = normalize(extra.name);
    if (!name) continue;
    const winner = rows.get(name);
    if (!winner) rows.set(name, { kind: 'extra', item: extra });
    else if (winner.kind === 'meal') winner.shadowsExtra = true;
  }
  return [...rows.values()].sort(
    (a, b) => categoryRank(a.item.category) - categoryRank(b.item.category)
  );
}

// The same rows grouped by aisle, in aisle order.
export function groupShoppingListRows(
  items: ShoppingListItem[],
  extras: ExtraItem[]
): { category: string; rows: ShoppingRow[] }[] {
  const groups = new Map<string, ShoppingRow[]>();
  for (const row of buildShoppingListRows(items, extras)) {
    const category = (row.item.category || 'other').toLowerCase();
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category)!.push(row);
  }
  return [...groups].map(([category, rows]) => ({ category, rows }));
}

// Quantity rides in parentheses for meal items when present ("Chicken (2 lbs)");
// extras carry no quantity.
function rowLabel(row: ShoppingRow): string {
  const qty = row.kind === 'meal' ? row.item.quantity?.trim() : '';
  return qty ? `${row.item.name} (${qty})` : row.item.name;
}

// Flat one-line-per-item list, no headers — for the copied text.
export function buildShoppingListLines(
  items: ShoppingListItem[],
  extras: ExtraItem[]
): string[] {
  return buildShoppingListRows(items, extras).map(rowLabel);
}

// Same items, grouped under an aisle divider per category — for the Reminders
// push. Real Reminders sections aren't scriptable, so a flat Standard list can't
// carry headers; these divider rows fake it so the list still reads by aisle.
export function buildReminderLines(
  items: ShoppingListItem[],
  extras: ExtraItem[]
): string[] {
  return groupShoppingListRows(items, extras).flatMap(({ category, rows }) => [
    `—— ${category.toUpperCase()} ——`,
    ...rows.map(rowLabel),
  ]);
}

// Serialize the shopping list to a plaintext checklist where one line = one
// reminder — no bullets, no category headers, no prices, so it pastes straight
// into Apple Reminders (or any notes app) with each line becoming its own entry.
export function formatShoppingListText(
  items: ShoppingListItem[],
  extras: ExtraItem[]
): string {
  return buildShoppingListLines(items, extras).join('\n');
}
