import { strict as assert } from 'node:assert';
import { fetchFlyer } from './sources/flipp';

const FLYER_ID = 7400001;

// List rows shaped like Flipp's /flyers/:id/flyer_items response. The real price
// lives here; detail payloads almost always carry price: null.
const LIST = [
  {
    id: 101,
    flyer_id: FLYER_ID,
    name: 'Boneless Chicken Breasts',
    brand: 'Food Lion',
    price: '1.99',
    cutout_image_url: 'https://f.wishabi.net/page_items/101/cutout.jpg',
  },
  {
    id: 102,
    flyer_id: FLYER_ID,
    name: 'Shop & Earn Digital Coupons',
    brand: null,
    price: '0.00',
    cutout_image_url: null,
  },
  {
    id: 103,
    flyer_id: FLYER_ID,
    name: 'Bounty Paper Towels',
    brand: 'Bounty',
    price: '8.99',
    cutout_image_url: null,
  },
  {
    id: 104,
    flyer_id: FLYER_ID,
    name: 'Strawberries',
    brand: null,
    price: '5',
    cutout_image_url: null,
  },
  {
    id: 105,
    flyer_id: FLYER_ID,
    name: 'Fresh Atlantic Salmon',
    brand: null,
    price: '9.99',
    cutout_image_url: null,
  },
];

// Detail payloads shaped like /flyer_items/:id. 105's detail fetch fails.
const DETAILS: Record<number, object> = {
  101: {
    id: 101,
    name: 'Boneless Chicken Breasts',
    price: null,
    price_text: 'LB',
    pre_price_text: 'MVP',
    disclaimer_text: 'W/O MVP Card $2.99 LB',
    description: 'Family Pack',
    sale_story: null,
  },
  103: {
    id: 103,
    name: 'Bounty Paper Towels',
    price: null,
    price_text: 'EA',
    pre_price_text: null,
    disclaimer_text: null,
    description: '6 Double Rolls',
    sale_story: null,
  },
  104: {
    id: 104,
    name: 'Strawberries',
    price: null,
    price_text: '',
    pre_price_text: 'MVP 2/',
    disclaimer_text: null,
    description: '1 Lb. Pkg.',
    sale_story: 'HOT SALE!',
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// Only the network and the categorizer are faked; list filtering, detail
// batching, parsing and the skip filter all run for real.
export async function run(): Promise<void> {
  const realFetch = globalThis.fetch;
  const detailRequests: number[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes(`/flyers/${FLYER_ID}/flyer_items`)) return json(LIST);
    const m = url.match(/\/flyer_items\/(\d+)\?/);
    if (m) {
      const id = Number(m[1]);
      detailRequests.push(id);
      return DETAILS[id] ? json(DETAILS[id]) : json({ error: 'boom' }, 500);
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as typeof fetch;

  try {
    let categorizedNames: string[] = [];
    const { extraction, degraded } = await fetchFlyer(FLYER_ID, {
      storeName: 'Food Lion',
      validThrough: '2999-12-31',
      categorize: async (names) => {
        categorizedNames = names;
        const byName: Record<string, string> = {
          'Boneless Chicken Breasts': 'meat',
          'Bounty Paper Towels': 'skip',
          Strawberries: 'produce',
          'Fresh Atlantic Salmon': 'seafood',
        };
        return {
          categories: names.map((n) => byName[n] ?? 'other'),
          degraded: false,
        };
      },
    });

    assert.ok(
      !detailRequests.includes(102),
      'zero-price row is filtered before any detail fetch'
    );
    assert.ok(
      !categorizedNames.includes('Shop & Earn Digital Coupons'),
      'zero-price row never reaches the categorizer'
    );

    const byItem = new Map(extraction.items.map((i) => [i.item, i]));
    assert.deepEqual(
      [...byItem.keys()].sort(),
      ['Boneless Chicken Breasts', 'Fresh Atlantic Salmon', 'Strawberries'],
      'skip rows go; everything else stays'
    );

    // Categories from the categorizer land on the items.
    assert.equal(byItem.get('Boneless Chicken Breasts')!.category, 'meat');
    assert.equal(byItem.get('Strawberries')!.category, 'produce');
    assert.equal(byItem.get('Fresh Atlantic Salmon')!.category, 'seafood');

    // Detail fields are parsed onto the item they belong to.
    const chicken = byItem.get('Boneless Chicken Breasts')!;
    assert.equal(chicken.unit, 'per lb');
    assert.equal(chicken.requiresLoyaltyCard, true);
    assert.equal(byItem.get('Strawberries')!.price, 2.5, 'MVP 2/ for $5');

    // A failed detail fetch costs only that item's detail: the row keeps its
    // list price and none of the other items are affected.
    const salmon = byItem.get('Fresh Atlantic Salmon')!;
    assert.equal(salmon.price, 9.99);
    assert.equal(salmon.unit, 'each');
    assert.equal(salmon.requiresLoyaltyCard, false);

    assert.equal(extraction.storeName, 'Food Lion');
    assert.equal(extraction.validThrough, '2999-12-31');
    assert.equal(degraded, false);
  } finally {
    globalThis.fetch = realFetch;
  }
}
