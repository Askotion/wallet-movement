#!/usr/bin/env node
// Pre-computes destination traces for moves (newest first) so the deployed
// Worker starts with a useful picture. Resumable; writes traces.json + labels.json.
// Usage: NODE_USE_ENV_PROXY=1 node scripts/trace-local.mjs <dataDir> [sinceUnix] [limit]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Esplora } from '../src/esplora.js';
import { traceMove } from '../src/trace.js';

const dir = process.argv[2] || 'data';
const since = Number(process.argv[3] || Date.UTC(2012, 0, 1) / 1000);
const limit = Number(process.argv[4] || 1e9);
const rows = JSON.parse(readFileSync(join(dir, 'coinbase.json'), 'utf8'));
const tf = join(dir, 'traces.json'), lf = join(dir, 'labels.json');
const traces = existsSync(tf) ? JSON.parse(readFileSync(tf, 'utf8')) : {};
const labels = existsSync(lf) ? JSON.parse(readFileSync(lf, 'utf8')) : {};

const moves = new Map();
for (const r of rows) if (r.spent && (r.spend_time ?? Infinity) >= since) moves.set(r.spend_txid, r.spend_time ?? Infinity);
const todo = [...moves.entries()].filter(([t]) => !traces[t]).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([t]) => t);
console.log(`moves since ${new Date(since * 1000).toISOString().slice(0, 10)}: ${moves.size}, to trace: ${todo.length}`);

const api = new Esplora();
const cache = { get: async (a) => labels[a], set: async (a, e) => { labels[a] = e; } };
const save = () => { writeFileSync(tf, JSON.stringify(traces)); writeFileSync(lf, JSON.stringify(labels)); };
let i = 0, done = 0;
const t0 = Date.now();
async function worker() {
  while (i < todo.length) {
    const txid = todo[i++];
    try { traces[txid] = await traceMove(api, txid, cache); } catch (e) { console.warn('fail', txid, e.message); }
    if (++done % 100 === 0) { save(); console.log(`${done}/${todo.length} ${(done / ((Date.now() - t0) / 1000)).toFixed(1)}/s`); }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
save();
const cats = {};
for (const t of Object.values(traces)) cats[t.cat] = (cats[t.cat] || 0) + 1;
console.log('done', cats);
