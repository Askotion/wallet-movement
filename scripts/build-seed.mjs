#!/usr/bin/env node
// Turns data/coinbase.json (+ optional data/traces.json) into SQL files for D1.
// Usage: node scripts/build-seed.mjs <dataDir> <lastScannedHeight>
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { categorize } from '../src/labels.js';

const dir = process.argv[2] || 'data';
const lastScanned = Number(process.argv[3] || 0);
const rows = JSON.parse(readFileSync(join(dir, 'coinbase.json'), 'utf8'));
const traces = existsSync(join(dir, 'traces.json')) ? JSON.parse(readFileSync(join(dir, 'traces.json'), 'utf8')) : {};
const labels = existsSync(join(dir, 'labels.json')) ? JSON.parse(readFileSync(join(dir, 'labels.json'), 'utf8')) : {};
const out = join(dir, 'seed');
// strict Patoshi classification (scripts/patoshi.py). Required: the nonce-only tag that
// bootstrap.mjs writes also matches about a fifth of other miners' blocks, and would report
// their later moves as Satoshi's.
if (!existsSync(join(dir, 'patoshi.json'))) {
  console.error(`missing ${join(dir, 'patoshi.json')}: run scripts/extranonce.mjs and scripts/patoshi.py first`);
  process.exit(1);
}
const P = new Set(JSON.parse(readFileSync(join(dir, 'patoshi.json'), 'utf8')));
for (const r of rows) r.patoshi = P.has(r.height) ? 1 : 0;
mkdirSync(out, { recursive: true });
// BIP30 duplicates: blocks 91722 and 91812 share coinbase txids with 91880 and 91842.
// The earlier outputs were overwritten and can never be spent.
{
  const seen = new Map();
  for (const r of rows) {
    const k = r.txid + ':' + r.vout;
    if (seen.has(k)) Object.assign(seen.get(k), { spent: 0, spend_txid: null, spend_height: null, spend_time: null });
    seen.set(k, r);
  }
}
// re-apply the current category mapping to stored labels
for (const t of Object.values(traces)) if (t.label && !t.label.includes('heuristic')) t.cat = categorize(t.label) ?? t.cat;
for (const e of Object.values(labels)) if (e?.label) e.cat = categorize(e.label);

const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = Math.floor(Date.now() / 1000);

function writeChunks(name, table, cols, values, per = 200, perFile = 20000) {
  let files = 0;
  for (let f = 0; f * perFile < values.length; f++) {
    const part = values.slice(f * perFile, (f + 1) * perFile);
    const stmts = [];
    for (let i = 0; i < part.length; i += per) {
      stmts.push(`INSERT INTO ${table} (${cols.join(',')}) VALUES\n${part.slice(i, i + per).map((v) => `(${v.map(q).join(',')})`).join(',\n')};`);
    }
    writeFileSync(join(out, `${name}-${String(f).padStart(2, '0')}.sql`), stmts.join('\n') + '\n');
    files++;
  }
  return files;
}

writeChunks('10-outputs', 'outputs',
  ['height', 'time', 'txid', 'vout', 'value', 'type', 'address', 'patoshi', 'spent', 'spend_txid', 'spend_height', 'spend_time', 'checked_at'],
  rows.map((r) => [r.height, r.time, r.txid, r.vout, r.value, r.type, r.address, r.patoshi, r.spent, r.spend_txid, r.spend_height, r.spend_time, r.spent ? now : 0]));

const moves = new Map();
for (const r of rows) {
  if (!r.spent) continue;
  let m = moves.get(r.spend_txid);
  if (!m) moves.set(r.spend_txid, (m = { txid: r.spend_txid, height: r.spend_height, time: r.spend_time ?? now, n: 0, v: 0, p: 0, first: Infinity, minh: Infinity }));
  m.n++; m.v += r.value; m.p += r.patoshi; m.first = Math.min(m.first, r.time); m.minh = Math.min(m.minh, r.height);
}
writeChunks('20-moves', 'moves',
  ['spend_txid', 'height', 'time', 'early_count', 'early_value', 'patoshi_count', 'first_mined', 'min_height', 'dest_cat', 'dest_label', 'dest_address', 'hops', 'trail', 'traced_at'],
  [...moves.values()].map((m) => {
    const t = traces[m.txid];
    return [m.txid, m.height, m.time, m.n, m.v, m.p, m.first, m.minh,
      t ? t.cat : 'pending', t?.label ?? null, t?.address ?? null, t?.hops ?? null, t ? JSON.stringify(t.trail ?? []) : null, t ? now : 0];
  }), 100);

writeChunks('30-labels', 'labels', ['address', 'label', 'cat', 'wallet', 'checked_at'],
  Object.entries(labels).filter(([, e]) => e).map(([a, e]) => [a, e.label ?? null, e.cat ?? null, e.wallet ?? null, now]));

writeFileSync(join(out, '40-meta.sql'),
  `INSERT INTO meta (key, value) VALUES ('last_scanned', '${lastScanned}'), ('bootstrapped_at', '${now}') ON CONFLICT(key) DO UPDATE SET value = excluded.value;\n`);

console.log(`outputs ${rows.length}, moves ${moves.size}, traced ${Object.keys(traces).length}, labels ${Object.keys(labels).length}`);
