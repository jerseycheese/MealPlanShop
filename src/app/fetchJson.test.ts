import * as assert from 'node:assert/strict';
import { postAction } from './fetchJson';

// postAction against real Response objects: the server's envelope on an error
// and on success, and a plain-text body that must not throw.
export async function run(): Promise<void> {
  const realFetch = globalThis.fetch;
  const respond = (response: Response) => {
    globalThis.fetch = async () => response;
    return postAction('/api/test');
  };
  try {
    const bad = await respond(
      Response.json({ success: false, error: 'Bad ZIP' }, { status: 400 })
    );
    assert.deepEqual([bad.ok, bad.error], [false, 'Bad ZIP']);

    const good = await respond(Response.json({ success: true }));
    assert.deepEqual([good.ok, good.error], [true, undefined]);

    const limited = await respond(
      new Response('Too many requests, please try again later.', {
        status: 429,
        statusText: 'Too Many Requests',
      })
    );
    assert.deepEqual([limited.ok, limited.error], [false, 'Too Many Requests']);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('fetchJson: 3/3 passed');
}
