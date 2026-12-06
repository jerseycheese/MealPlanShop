import * as assert from 'node:assert/strict';
import type {
  ExtractionResult,
  SaleItem,
  ShoppingListItem,
  UserPreferences,
} from '../types';
import { attachSaleJoins, decorateMealPlan } from './decorateMealPlan';
import { computePrefsFingerprint } from './prefs-fingerprint';

let passed = 0;
let total = 0;
const failures: string[] = [];
function test(name: string, fn: () => void): void {
  total++;
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(name);
    console.error(`  ✗ ${name}:`, err instanceof Error ? err.message : err);
  }
}

const PREFS = {} as UserPreferences;

function extraction(items: SaleItem[]): ExtractionResult {
  return { items, storeName: 'Test Store', validThrough: null };
}

function sli(name: string): ShoppingListItem {
  return {
    name,
    quantity: '1',
    category: 'meat',
    onSale: true,
    salePrice: 9.99,
  };
}

// Every generate path (upload, Flipp, regenerate, the CLIs) shares this one
// decorate step, so this pins the join they all rely on. It doesn't prove a
// route calls it: the routes themselves have no tests.
test('on-sale rows carry unit and requiresLoyaltyCard from the matching sale item', () => {
  const ext = extraction([
    {
      item: 'Boneless Ribeye Steak',
      price: 9.99,
      unit: 'per lb',
      category: 'meat',
      requiresLoyaltyCard: true,
    },
  ]);
  const plan = decorateMealPlan(
    { weekPlan: [], shoppingList: [sli('Boneless Ribeye Steak')] },
    ext,
    PREFS
  );
  assert.equal(plan.shoppingList[0].unit, 'per lb');
  assert.equal(plan.shoppingList[0].requiresLoyaltyCard, true);
});

// decorate also stamps a fresh planId and the current prefs fingerprint,
// which staleness checks and the swap route depend on.
test('stamps a fresh planId and the fingerprint of the prefs it was given', () => {
  const decorate = () =>
    decorateMealPlan({ weekPlan: [], shoppingList: [] }, extraction([]), PREFS);
  const first = decorate();
  const second = decorate();
  assert.ok(first.planId, 'planId is set');
  assert.notEqual(first.planId, second.planId);
  assert.equal(first.prefsFingerprint, computePrefsFingerprint(PREFS));
});

console.log(`decorateMealPlan: ${passed}/${total} passed`);
if (failures.length > 0) {
  throw new Error(
    `decorateMealPlan: ${failures.length} test(s) failed: ${failures.join(', ')}`
  );
}
