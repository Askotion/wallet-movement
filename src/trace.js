// Follows coins from the transaction that spent an early coinbase output
// until they reach a labelled entity, sit still, or the hop limit is hit.
import { lookupAddress } from './labels.js';

const MAX_HOPS = 3;

function isCoinJoinLike(tx) {
  if (tx.vin.length < 5 || tx.vout.length < 5) return false;
  const counts = new Map();
  for (const o of tx.vout) counts.set(o.value, (counts.get(o.value) || 0) + 1);
  return Math.max(...counts.values()) >= 5;
}

/**
 * @param {import('./esplora.js').Esplora} api
 * @param {string} spendTxid
 * @param {object} labelCache  see labels.js
 */
export async function traceMove(api, spendTxid, labelCache, maxHops = MAX_HOPS) {
  const trail = [];
  let txid = spendTxid;
  for (let hop = 1; hop <= maxHops; hop++) {
    const tx = await api.tx(txid);
    if (!tx) return { cat: 'unknown', label: null, address: null, hops: hop, trail, note: 'tx not found' };
    const outs = tx.vout
      .map((o, i) => ({ i, value: o.value, address: o.scriptpubkey_address ?? null, type: o.scriptpubkey_type }))
      .filter((o) => o.value > 0)
      .sort((a, b) => b.value - a.value);
    const total = outs.reduce((s, o) => s + o.value, 0);
    const main = outs[0];
    const step = {
      txid, height: tx.status?.block_height ?? null, time: tx.status?.block_time ?? null,
      inputs: tx.vin.length, outputs: tx.vout.length, total,
      address: main?.address ?? null, value: main?.value ?? 0, label: null,
    };
    trail.push(step);

    if (isCoinJoinLike(tx)) {
      step.label = 'CoinJoin (equal-output heuristic)';
      return { cat: 'mixer', label: step.label, address: main?.address, hops: hop, trail };
    }

    // label the biggest outputs (largest always, others when they carry a real share)
    const candidates = outs.filter((o, idx) => o.address && (idx === 0 || o.value >= total * 0.25)).slice(0, 3);
    for (const c of candidates) {
      const l = await lookupAddress(c.address, labelCache);
      if (l && l.label && l.cat) {
        step.label = l.label;
        step.address = c.address;
        step.value = c.value;
        return { cat: l.cat, label: l.label, address: c.address, hops: hop, trail };
      }
    }

    if (!main) return { cat: 'unknown', label: null, address: null, hops: hop, trail };
    const os = await api.outspend(txid, main.i);
    if (!os || !os.spent) {
      return { cat: 'holding', label: null, address: main.address, hops: hop, trail };
    }
    if (hop === maxHops) {
      return { cat: 'unknown', label: null, address: main.address, hops: hop, trail, forwardedTo: os.txid };
    }
    txid = os.txid;
  }
  return { cat: 'unknown', label: null, address: null, hops: maxHops, trail };
}
