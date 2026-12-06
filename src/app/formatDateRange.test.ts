// Force a zone west of UTC so the old "new Date('2026-06-12')" UTC-midnight
// parse would render a day early. Set before importing the helpers so their
// Date math runs in this zone.
const originalTZ = process.env.TZ;
process.env.TZ = 'America/New_York';

import * as assert from 'node:assert/strict';
import { formatDateRange } from './formatDateRange';

// The whole point: in EDT this must read Jun 12, not Jun 11.
assert.equal(formatDateRange('2026-06-12', '2026-06-18'), 'Jun 12 - Jun 18');

// Empty / unparseable ends keep the empty-string fallback.
assert.equal(formatDateRange('', '2026-06-18'), '');
assert.equal(formatDateRange('2026-06-12', 'nope'), '');

if (originalTZ === undefined) delete process.env.TZ;
else process.env.TZ = originalTZ;

console.log('formatDateRange: 3/3 passed');
