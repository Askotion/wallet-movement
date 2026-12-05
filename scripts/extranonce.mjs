#!/usr/bin/env node
// Fetches the coinbase scriptSig of blocks 0..54316 and extracts the extranonce,
// used to refine the Patoshi classification. Writes <dataDir>/extranonce.json
// Usage: NODE_USE_ENV_PROXY=1 node scripts/extranonce.mjs <dataDir>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] || 'data';
const END = 54316;
const out = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// scriptSig: <push bits(4 bytes)> <push extranonce> [...]
function extranonce(raw) {
  const b = Buffer.from(raw, 'hex');
  let p = 0;
  const pushes = [];
  while (p < b.length && pushes.length < 2) {
    const op = b[p++];
    if (op >= 1 && op <= 75) { pushes.push(b.subarray(p, p + op)); p += op; }
    else break;
  }
  if (pushes.length < 2) return null;
  const e = pushes[1];
  let v = 0;
  for (let i = e.length - 1; i >= 0; i--) v = v * 256 + e[i]; // little-endian script number
  return v;
}

const starts = [];
for (let h = 14; h < END + 15; h += 15) starts.push(h);
let i = 0;
async function worker() {
  while (i < starts.length) {
    const h = starts[i++];
    for (let a = 0; a < 8; a++) {
      try {
        const res = await fetch(`https://mempool.space/api/v1/blocks/${h}`);
        if (!res.ok) throw new Error(res.status);
        for (const blk of await res.json()) {
          if (blk.height <= END) out[blk.height] = extranonce(blk.extras?.coinbaseRaw || '');
        }
        break;
      } catch { await sleep(1000 * (a + 1)); }
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
writeFileSync(join(dir, 'extranonce.json'), JSON.stringify(out));
console.log('extranonce for', Object.keys(out).length, 'blocks');
