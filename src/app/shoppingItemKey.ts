import type { ShoppingListItem } from '../../types';
import type { ShoppingRow } from './formatShoppingListText';
import { normalize } from '../../normalize';

// Quantity stays out of the key so a swap can recompute it without dropping the
// row's checkbox.
export function shoppingItemKey(item: ShoppingListItem): string {
  const cat = normalize(item.category);
  const name = normalize(item.name);
  return `${cat}::${name}`;
}

// Stable checkbox key for an extra item, namespaced so it can't collide with a
// meal-plan item's key in the shared checkedKeys set.
export function extraKey(name: string): string {
  return `extra:${name.trim().toLowerCase()}`;
}

// Every checkbox key a row answers to; the first is the one a new check writes.
// A meal item that shadows an extra also honors the extra's key, so folding the
// two rows together doesn't drop a box the user already checked.
export function rowKeys(row: ShoppingRow): string[] {
  if (row.kind === 'extra') return [extraKey(row.item.name)];
  const key = shoppingItemKey(row.item);
  return row.shadowsExtra ? [key, extraKey(row.item.name)] : [key];
}
