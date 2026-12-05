#!/usr/bin/env node
// One-time bootstrap: collects every coinbase output mined in 2009 + 2010,
// determines whether (and when) it was spent, and writes data/coinbase.json.
//
// Usage:  NODE_USE_ENV_PROXY=1 node scripts/bootstrap.mjs [outDir]
// Resumable: progress is checkpointed in <outDir>/bootstrap-state.json.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2] || 'data';
const END_TS = Date.UTC(2011, 0, 1) / 1000; // first second of 2011
const HOSTS = ['https://mempool.space/api', 'https://blockstream.info/api', 'https://mempool.emzy.de/api', 'https://mempool.ninja/api', 'https://mempool.bitcoin-21.org/api'];
const cooldown = new Map(); // host -> unix ms until which it is avoided
mkdirSync(OUT, { recursive: true });
const STATE_FILE = join(OUT, 'bootstrap-state.json');

const state = existsSync(STATE_FILE)
  ? JSON.parse(readFileSync(STATE_FILE, 'utf8'))
  : { blocks: {}, coinbaseTxid: {}, outspends: {}, txs: {} };
let dirty = 0;
function save(force = false) {
  if (!force && ++dirty < 8000) return;
  dirty = 0;
  writeFileSync(STATE_FILE, JSON.stringify(state));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let rr = 0;
function pickHost() {
  const t = Date.now();
  for (let k = 0; k < HOSTS.length; k++) {
    const h = HOSTS[rr++ % HOSTS.length];
    if ((cooldown.get(h) || 0) < t) return h;
  }
  return HOSTS[0];
}
async function get(path, { json = true, host } = {}) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const base = host ?? pickHost();
    try {
      const res = await fetch(base + path, { headers: { 'user-agent': 'early-coin-observatory-bootstrap' }, signal: AbortSignal.timeout(20000) });
      if (res.status === 429 || res.status >= 500) {
        cooldown.set(base, Date.now() + 30000);
        await sleep(host ? 1000 * 2 ** Math.min(attempt, 5) : 100);
        continue;
      }
      if (!res.ok) throw new Error(`${res.status} ${base}${path}`);
      return json ? await res.json() : await res.text();
    } catch (e) {
      if (attempt === 11) throw e;
      cooldown.set(base, Date.now() + 15000);
      await sleep(300);
    }
  }
}

async function pool(items, concurrency, fn, label) {
  let i = 0, done = 0;
  const t0 = Date.now();
  async function worker() {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
      done++;
      if (done % 1000 === 0) {
        const rate = done / ((Date.now() - t0) / 1000);
        console.log(`[${label}] ${done}/${items.length}  ${rate.toFixed(1)}/s  eta ${((items.length - done) / rate / 60).toFixed(1)} min`);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
}

// ---------- helpers ----------
const sha256 = (b) => createHash('sha256').update(b).digest();
const hash160 = (b) => createHash('ripemd160').update(sha256(b)).digest();
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58check(version, payload) {
  const buf = Buffer.concat([Buffer.from([version]), payload]);
  const full = Buffer.concat([buf, sha256(sha256(buf)).subarray(0, 4)]);
  let n = BigInt('0x' + full.toString('hex'));
  let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const byte of full) { if (byte === 0) s = '1' + s; else break; }
  return s;
}
function parseScriptAsm(asm) {
  // returns { type, address, pubkey }
  let m = asm.match(/^OP_PUSHBYTES_(65|33) ([0-9a-f]+) OP_CHECKSIG$/);
  if (m) {
    const pk = Buffer.from(m[2], 'hex');
    return { type: 'p2pk', pubkey: m[2], address: base58check(0, hash160(pk)) };
  }
  m = asm.match(/^OP_DUP OP_HASH160 OP_PUSHBYTES_20 ([0-9a-f]{40}) OP_EQUALVERIFY OP_CHECKSIG$/);
  if (m) return { type: 'p2pkh', address: base58check(0, Buffer.from(m[1], 'hex')) };
  return { type: 'other', address: null };
}
// Sergio Lerner's Patoshi heuristic: least significant byte of the nonce in [0..9] or [19..58].
// Patoshi mining ended around block 54,316.
const isPatoshi = (h, nonce) => {
  if (h === 0 || h > 54316) return false;
  const lsb = nonce & 0xff;
  return (lsb <= 9) || (lsb >= 19 && lsb <= 58);
};

// ---------- phase 1: block list ----------
async function phase1() {
  console.log('Phase 1: block headers');
  // find end height: last block with timestamp < END_TS
  let endHeight = state.endHeight;
  if (!endHeight) {
    let lo = 90000, hi = 110000;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      const hash = await get(`/block-height/${mid}`, { json: false });
      const b = await get(`/block/${hash}`);
      if (b.timestamp < END_TS) lo = mid; else hi = mid - 1;
    }
    // timestamps are not monotonic; extend by checking a few blocks after
    endHeight = lo;
    state.endHeight = endHeight;
    save(true);
  }
  console.log('end height', endHeight);
  const starts = [];
  for (let h = 14; h < endHeight + 15; h += 15) {
    if (!state.blocks[h] || !state.blocks[Math.max(0, h - 14)]) starts.push(h);
  }
  await pool(starts, 6, async (h) => {
    const list = await get(`/v1/blocks/${h}`, { host: HOSTS[0] });
    for (const b of list) {
      if (b.height > endHeight) continue;
      state.blocks[b.height] = {
        h: b.height, hash: b.id, t: b.timestamp, nonce: b.nonce, n: b.tx_count,
        mr: b.merkle_root, reward: b.extras?.reward, asm: b.extras?.coinbaseSignature ?? '',
      };
    }
    save();
  }, 'blocks');
  save(true);
}

// ---------- phase 2: coinbase txids ----------
async function phase2() {
  console.log('Phase 2: coinbase txids');
  const todo = [];
  for (const b of Object.values(state.blocks)) {
    if (b.n === 1) state.coinbaseTxid[b.h] = b.mr;
    else if (!state.coinbaseTxid[b.h]) todo.push(b);
  }
  await pool(todo, 16, async (b) => {
    state.coinbaseTxid[b.h] = await get(`/block/${b.hash}/txid/0`, { json: false });
    save();
  }, 'txid0');
  save(true);
}

// ---------- phase 3: outspends ----------
async function phase3() {
  console.log('Phase 3: outspends');
  const todo = Object.entries(state.coinbaseTxid).filter(([h]) => !state.outspends[h]);
  await pool(todo, 20, async ([h, txid]) => {
    const os = await get(`/tx/${txid}/outspends`);
    state.outspends[h] = os.map((o) => o.spent
      ? [1, o.txid, o.vin, o.status?.block_height ?? null, o.status?.block_time ?? null]
      : [0]);
    save();
  }, 'outspends');
  save(true);
}

// ---------- phase 4: multi-output coinbases ----------
async function phase4() {
  console.log('Phase 4: multi-output coinbases');
  const todo = Object.entries(state.outspends).filter(([h, os]) => os.length > 1 && !state.txs[h]);
  await pool(todo, 8, async ([h]) => {
    const tx = await get(`/tx/${state.coinbaseTxid[h]}`);
    state.txs[h] = tx.vout.map((v) => ({ asm: v.scriptpubkey_asm, value: v.value, addr: v.scriptpubkey_address ?? null }));
    save();
  }, 'txs');
  save(true);
}

function emit() {
  const rows = [];
  const heights = Object.keys(state.blocks).map(Number).sort((a, b) => a - b);
  for (const h of heights) {
    const b = state.blocks[h];
    const txid = state.coinbaseTxid[h];
    const os = state.outspends[h];
    if (!txid || !os) { console.warn('missing data for', h); continue; }
    const outs = state.txs[h]
      ? state.txs[h]
      : [{ asm: b.asm, value: b.reward }];
    outs.forEach((o, vout) => {
      if (!o.value) return; // skip zero-value outputs
      const s = parseScriptAsm(o.asm || '');
      const sp = os[vout] || [0];
      rows.push({
        height: h, time: b.t, txid, vout, value: o.value,
        type: s.type, address: s.address ?? o.addr ?? null, pubkey: s.pubkey ?? null,
        patoshi: isPatoshi(h, b.nonce) ? 1 : 0, nonce: b.nonce,
        spent: sp[0], spend_txid: sp[1] ?? null, spend_vin: sp[2] ?? null,
        spend_height: sp[3] ?? null, spend_time: sp[4] ?? null,
      });
    });
  }
  writeFileSync(join(OUT, 'coinbase.json'), JSON.stringify(rows));
  const spent = rows.filter((r) => r.spent).length;
  console.log(`wrote ${rows.length} outputs, spent ${spent}, unspent ${rows.length - spent}, end height ${state.endHeight}`);
}

await phase1();
await phase2();
await phase3();
await phase4();
emit();
