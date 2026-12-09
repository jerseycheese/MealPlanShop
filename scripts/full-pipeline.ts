import 'dotenv/config';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  ExtractionResult,
  MealPlanResult,
  UserPreferences,
} from '../types';
import { scanCircular, writeExtraction } from './scan-circular';
import {
  generateMealPlan,
  writeMealPlan,
  DEFAULT_PREFERENCES,
} from './generate-meal-plan';
import { loadPreferences } from '../server/dataDir';
import { scanAndPlan } from '../server/scanAndPlan';

// Plans first, then writes both files, so a failed or empty scan leaves the last
// circular and plan as they were.
export async function planAndWrite(
  extraction: ExtractionResult,
  preferences: UserPreferences,
  generate = generateMealPlan,
  outputDir = path.join(__dirname, '../output')
): Promise<MealPlanResult> {
  let written: MealPlanResult | undefined;
  await scanAndPlan(extraction, {
    loadPreferences: () => preferences,
    generate,
    // writeMealPlan below runs decorateMealPlan, so the plan passes through here.
    decorate: (plan) => plan,
    commit: (ext, plan) => {
      const extractionPath = writeExtraction(
        ext,
        path.join(outputDir, 'extraction.json')
      );
      console.log(`Extraction written to: ${extractionPath}`);
      const { result, outputPath } = writeMealPlan(
        plan,
        ext.items,
        preferences,
        path.join(outputDir, 'meal-plan.json')
      );
      console.log(`Meal plan written to: ${outputPath}`);
      written = result;
    },
  });
  return written!;
}

async function main() {
  const imagePath = process.argv[2];

  if (!imagePath) {
    console.error('Usage: npm run pipeline -- <path-to-circular-image>');
    console.error('Example: npm run pipeline -- samples/weekly-circular.jpg');
    process.exit(1);
  }

  if (!fs.existsSync(imagePath)) {
    console.error(`File not found: ${imagePath}`);
    process.exit(1);
  }

  console.log('=== MealPlanShop Pipeline ===\n');

  // Step 1: Extract sale items from circular photo
  console.log('--- Step 1: Scanning circular ---');
  const extraction = await scanCircular(imagePath);

  // Step 2: Generate meal plan from sale items
  console.log('\n--- Step 2: Generating meal plan ---');
  const mealPlan = await planAndWrite(
    extraction,
    loadPreferences(DEFAULT_PREFERENCES)
  );

  // Print final summary
  console.log('\n=== Pipeline Complete ===');
  console.log(`  Sale items found: ${extraction.items.length}`);
  console.log(`  Days planned: ${mealPlan.weekPlan.length}`);
  console.log(`  Shopping list items: ${mealPlan.shoppingList.length}`);

  const saleCount = mealPlan.shoppingList.filter((i) => i.onSale).length;
  const totalItems = mealPlan.shoppingList.length;
  const salePct =
    totalItems > 0 ? ((saleCount / totalItems) * 100).toFixed(0) : '0';
  console.log(`  Items on sale: ${saleCount}/${totalItems} (${salePct}%)`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
  });
}
