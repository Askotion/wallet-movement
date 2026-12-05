// Minimal Esplora client with host fallback (mempool.space, blockstream.info).
// Works in Cloudflare Workers and Node >= 22 (global fetch).

export const HOSTS = ['https://mempool.space/api', 'https://blockstream.info/api'];
const UA = { 'user-agent': 'genesis-watch/0.1 (early bitcoin coin tracker)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Esplora {
  constructor({ hosts = HOSTS, retries = 4 } = {}) {
    this.hosts = hosts;
    this.retries = retries;
    this.n = 0;
    this.requests = 0;
    this.cool = new Map(); // host -> ms timestamp until which it is skipped (after 429/5xx)
  }

  pick() {
    const t = Date.now();
    for (let k = 0; k < this.hosts.length; k++) {
      const h = this.hosts[(this.n++) % this.hosts.length];
      if ((this.cool.get(h) || 0) < t) return h;
    }
    return this.hosts[0];
  }

  async raw(path, kind = 'json') {
    let lastErr;
    for (let attempt = 0; attempt < this.retries * this.hosts.length; attempt++) {
      const base = this.pick();
      this.requests++;
      try {
        const res = await fetch(base + path, { headers: UA });
        if (res.status === 404) return null;
        if (res.status === 429 || res.status >= 500) this.cool.set(base, Date.now() + 30000);
        if (!res.ok) throw new Error(`HTTP ${res.status} ${base}${path}`);
        if (kind === 'json') return await res.json();
        if (kind === 'text') return (await res.text()).trim();
        return new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        lastErr = e;
        await sleep(250 * (attempt + 1));
      }
    }
    throw lastErr;
  }

  tipHeight() { return this.raw('/blocks/tip/height', 'text').then(Number); }
  blockHash(h) { return this.raw(`/block-height/${h}`, 'text'); }
  block(hash) { return this.raw(`/block/${hash}`); }
  rawBlock(hash) { return this.raw(`/block/${hash}/raw`, 'bytes'); }
  tx(txid) { return this.raw(`/tx/${txid}`); }
  outspend(txid, vout) { return this.raw(`/tx/${txid}/outspend/${vout}`); }
  outspends(txid) { return this.raw(`/tx/${txid}/outspends`); }
}

export async function pool(items, concurrency, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}
