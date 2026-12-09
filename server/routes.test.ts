import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';

// Real requests against the real app on port 0. Output and data dirs point at a
// temp dir so nothing touches the checkout's output/ or the user's preferences.
// None of these cases reach Gemini: each one is rejected or answered before it.
export async function run(): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mealplanshop-routes-'));
  const outputDir = path.join(tmp, 'output');
  const savedEnv = {
    MEALPLANSHOP_OUTPUT_DIR: process.env.MEALPLANSHOP_OUTPUT_DIR,
    MEALPLANSHOP_DATA_DIR: process.env.MEALPLANSHOP_DATA_DIR,
  };
  process.env.MEALPLANSHOP_OUTPUT_DIR = outputDir;
  process.env.MEALPLANSHOP_DATA_DIR = path.join(tmp, 'data');

  // Imported after the env is set: the app reads its dirs at module load.
  const { createApp } = await import('./index');
  const server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const upload = (bytes: Uint8Array<ArrayBuffer>, filename: string) => {
    const form = new FormData();
    form.append('circular', new Blob([bytes]), filename);
    return fetch(`${base}/api/circular/upload`, { method: 'POST', body: form });
  };

  try {
    // Magic-byte sniffing: the .jpg name doesn't make text an image.
    const notImage = await upload(
      new TextEncoder().encode('just some text, not a jpeg'),
      'flyer.jpg'
    );
    assert.equal(notImage.status, 400, 'non-image named .jpg is rejected');
    assert.match(
      ((await notImage.json()) as { error: string }).error,
      /Unsupported file type/
    );

    // Multer's size limit surfaces as a JSON 413, not a generic 500.
    const tooBig = await upload(
      new Uint8Array(25 * 1024 * 1024 + 1),
      'flyer.pdf'
    );
    assert.equal(tooBig.status, 413, 'oversize upload is a 413');
    const tooBigBody = (await tooBig.json()) as {
      success: boolean;
      error: string;
    };
    assert.equal(tooBigBody.success, false);
    assert.match(tooBigBody.error, /File too large/);

    // Old-format state: extraItems as a plain string array reads back as items.
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(
      path.join(outputDir, 'shopping-list-state.json'),
      JSON.stringify({
        planId: 'p1',
        checkedKeys: ['eggs'],
        extraItems: ['milk', '  paper towels  '],
      })
    );
    const state = await fetch(`${base}/api/shopping-list-state`);
    assert.equal(state.status, 200);
    assert.deepEqual(await state.json(), {
      planId: 'p1',
      checkedKeys: ['eggs'],
      extraItems: [
        { name: 'milk', price: null, category: 'other' },
        { name: 'paper towels', price: null, category: 'other' },
      ],
    });

    // ValidationError from validatePreferences maps to a 400.
    const badPrefs = await fetch(`${base}/api/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ householdSize: 0 }),
    });
    assert.equal(badPrefs.status, 400, 'validation error is a 400');
    assert.match(
      ((await badPrefs.json()) as { error: string }).error,
      /householdSize/
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
