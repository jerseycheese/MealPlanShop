import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { scanImage } from './scan-circular';
import type { generateStructured } from '../server/generateStructured';

type GenerateRequest = Parameters<typeof generateStructured>[0];

export async function run(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-image-test-'));
  const imagePath = path.join(dir, 'page-1.png');
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02]);
  fs.writeFileSync(imagePath, bytes);
  try {
    // The page goes to the model as base64, with a mime type from its extension.
    let sent: GenerateRequest | undefined;
    const items = [
      { item: 'Chicken Breast', price: 1.99, unit: 'lb', category: 'meat' },
    ];
    const result = await scanImage(imagePath, 'prompt', async (req) => {
      sent = req;
      return { items, storeName: 'ShopRite', validThrough: 'November 5, 2026' };
    });
    assert.deepEqual(sent?.images, [
      { mimeType: 'image/png', data: bytes.toString('base64') },
    ]);
    assert.deepEqual(result, {
      items,
      storeName: 'ShopRite',
      validThrough: 'November 5, 2026',
    });

    // A malformed reply falls back to empty items and null metadata instead of
    // passing junk on to the page merge.
    const junk = await scanImage(imagePath, 'prompt', async () => ({
      items: 'oops',
      storeName: 7,
    }));
    assert.deepEqual(junk, { items: [], storeName: null, validThrough: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
