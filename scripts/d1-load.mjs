#!/usr/bin/env node
// Loads SQL seed files into a remote D1 database statement by statement via the
// D1 query API (avoids the rate-limited bulk import endpoint).
// Usage: CLOUDFLARE_API_TOKEN=... node scripts/d1-load.mjs <accountId> <databaseId> file1.sql [file2.sql ...]
import { readFileSync } from 'node:fs';

const [account, db, ...files] = process.argv.slice(2);
const token = process.env.CLOUDFLARE_API_TOKEN;
const url = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${db}/query`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function exec(sql) {
  for (let a = 0; a < 10; a++) {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sql }) });
    if (res.ok) return;
    const body = await res.text();
    if (res.status === 429 || res.status >= 500 || body.includes('971')) { await sleep(1500 * (a + 1)); continue; }
    throw new Error(`${res.status} ${body.slice(0, 300)}`);
  }
  throw new Error('gave up after retries');
}

for (const f of files) {
  // statements in our seed files are separated by ";\n" at the end of an INSERT
  const stmts = readFileSync(f, 'utf8').split(/;\n(?=INSERT|$)/).map((s) => s.trim()).filter(Boolean);
  const t0 = Date.now();
  for (let i = 0; i < stmts.length; i += 4) {
    await Promise.all(stmts.slice(i, i + 4).map((s) => exec(s.endsWith(';') ? s : s + ';')));
  }
  console.log(`${f.split('/').pop()}: ${stmts.length} statements in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
