import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const SUITES = [
  'parseLocalDate.test.ts',
  'scripts/excludedCategories.test.ts',
  'scripts/findExcludedViolations.test.ts',
  'scripts/exclusionRetry.test.ts',
  'scripts/planCoverage.test.ts',
  'scripts/validateValidThrough.test.ts',
  'scripts/deduplicateItems.test.ts',
  'scripts/scanCircularPdfTmp.test.ts',
  'scripts/scanImage.test.ts',
  'scripts/writeOutputs.test.ts',
  'scripts/mealPlanShape.test.ts',
  'scripts/buildMealPlanUserPrompt.test.ts',
  'scripts/estimate-extra-prices.test.ts',
  'server/circular/flipp.test.ts',
  'server/circular/categorize.test.ts',
  'server/circular/cacheFlyer.test.ts',
  'server/circular/fetchFlyer.test.ts',
  'server/mergeShoppingList.test.ts',
  'server/scanAndPlan.test.ts',
  'server/compareStores.test.ts',
  'server/attachSaleUnits.test.ts',
  'server/attachLoyaltyFlags.test.ts',
  'server/decorateMealPlan.test.ts',
  'server/moveMeal.test.ts',
  'server/updatePantryStaples.test.ts',
  'server/swapMeal.test.ts',
  'server/prefs-fingerprint.test.ts',
  'server/validatePreferences.test.ts',
  'server/dataDir.test.ts',
  'server/secrets.test.ts',
  'server/geminiErrors.test.ts',
  'server/generateStructured.test.ts',
  'server/poppler.test.ts',
  'server/reminders.test.ts',
  'server/lib/jsonStore.test.ts',
  'server/routes.test.ts',
  'src/app/preferenceConflicts.test.ts',
  'src/app/ChipField.test.ts',
  'src/app/formatValidThrough.test.ts',
  'src/app/formatDateRange.test.ts',
  'src/app/formatShoppingListText.test.ts',
  'src/app/formatSalePrice.test.ts',
  'src/app/fetchJson.test.ts',
  'src/app/matchesPantryStaple.test.ts',
  'src/app/shoppingItemKey.test.ts',
  'src/app/pantryStaples.test.ts',
  'src/app/applyPriceEstimates.test.ts',
  'src/app/useDialog.test.ts',
  'src/app/WeekGridCell.test.ts',
  'src/app/weekMove.test.ts',
];

async function main() {
  const root = path.resolve(__dirname, '..');
  let failures = 0;
  for (const suite of SUITES) {
    const abs = path.join(root, suite);
    process.stdout.write(`▶ ${suite} ... `);
    try {
      const mod = await import(pathToFileURL(abs).href);
      // Sync suites run their assertions at import time. Async suites export a
      // `run()` the harness awaits, since top-level await isn't available here.
      if (typeof (mod as { run?: unknown }).run === 'function') {
        await (mod as { run: () => Promise<void> }).run();
      }
      process.stdout.write('ok\n');
    } catch (err) {
      failures += 1;
      process.stdout.write('FAIL\n');
      console.error(err);
    }
  }
  if (failures > 0) {
    console.error(`\n${failures} of ${SUITES.length} suite(s) failed.`);
    process.exit(1);
  }
  console.log(`\nAll ${SUITES.length} suites passed.`);
}

main();
