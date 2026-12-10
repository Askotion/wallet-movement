import { Esplora, pool } from './esplora.js';
import { scanBlock, txidKey } from './blockscan.js';
import { traceMove } from './trace.js';
import { CAT_INDEX } from './labels.js';
import { computeRisk } from './risk.js';
import STATIC from './static.gen.js';
import { satoshiAnswer, heroText, satoshiFaq, faqHtml, jsonLd } from '../public/satoshi.js';

const GENESIS_DAY = Date.UTC(2009, 0, 3) / 1000;

// Long-form pages: clean URL -> embedded file, with the date the text last changed (for the sitemap).
const ARTICLES = {
  '/research/satoshi-coins-moved': { file: '/satoshi-coins-moved.html', lastmod: '2026-12-10' },
};
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- helpers
async function getMeta(env, key, fallback = null) {
  const r = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return r ? r.value : fallback;
}
function setMetaStmt(env, key, value) {
  return env.DB.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, String(value));
}

const labelCache = (env) => ({
  async get(address) {
    const r = await env.DB.prepare('SELECT label, cat, wallet, checked_at FROM labels WHERE address = ?').bind(address).first();
    if (!r) return undefined;
    if (!r.label && r.checked_at < now() - 30 * DAY) return undefined; // re-check unlabelled after 30 days
    return { label: r.label, cat: r.cat, wallet: r.wallet };
  },
  async set(address, e) {
    await env.DB.prepare(
      'INSERT INTO labels (address, label, cat, wallet, checked_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(address) DO UPDATE SET label=excluded.label, cat=excluded.cat, wallet=excluded.wallet, checked_at=excluded.checked_at',
    ).bind(address, e?.label ?? null, e?.cat ?? null, e?.wallet ?? null, now()).run();
  },
});

// Register a spend of an early output and (re)aggregate its move row.
async function markSpent(env, outRow, os, live) {
  const t = os.status?.block_time ?? now();
  const h = os.status?.block_height ?? null;
  await env.DB.prepare('UPDATE outputs SET spent = 1, spend_txid = ?, spend_height = ?, spend_time = ?, checked_at = ? WHERE id = ?')
    .bind(os.txid, h, t, now(), outRow.id).run();
  await env.DB.prepare(`
    INSERT INTO moves (spend_txid, height, time, early_count, early_value, patoshi_count, first_mined, min_height, dest_cat, traced_at, detected_at)
    SELECT spend_txid, MAX(spend_height), MAX(spend_time), COUNT(*), SUM(value), SUM(patoshi), MIN(time), MIN(height), 'pending', 0, ?
    FROM outputs WHERE spend_txid = ? GROUP BY spend_txid
    ON CONFLICT(spend_txid) DO UPDATE SET
      height = excluded.height, time = excluded.time, early_count = excluded.early_count,
      early_value = excluded.early_value, patoshi_count = excluded.patoshi_count,
      first_mined = excluded.first_mined, min_height = excluded.min_height,
      dest_cat = 'pending', traced_at = 0, detected_at = COALESCE(moves.detected_at, excluded.detected_at)
  `).bind(live ? now() : null, os.txid).run();
}

// ------------------------------------------------------- 1. live block scan
let WATCH = null;
let WATCH_AT = 0;
async function watchSet(env) {
  if (WATCH && Date.now() - WATCH_AT < 30 * 60 * 1000) return WATCH;
  const { results } = await env.DB.prepare('SELECT substr(txid, 53, 12) AS k FROM outputs WHERE spent = 0').all();
  WATCH = new Set(results.map((r) => txidKey(r.k)));
  WATCH_AT = Date.now();
  return WATCH;
}

async function scanNewBlocks(env, api, log) {
  const tip = await api.tipHeight();
  let last = Number(await getMeta(env, 'last_scanned', 0));
  if (!last) last = tip - 1; // first run without bootstrap marker: start at tip
  const end = Math.min(tip, last + 6);
  let found = 0;
  for (let h = last + 1; h <= end; h++) {
    const hash = await api.blockHash(h);
    const raw = await api.rawBlock(hash);
    if (!raw) throw new Error(`raw block ${h} missing`);
    const watch = await watchSet(env);
    const { hits, nTx } = scanBlock(raw, watch);
    for (const hit of hits) {
      const row = await env.DB.prepare('SELECT id FROM outputs WHERE txid = ? AND vout = ? AND spent = 0').bind(hit.txid, hit.vout).first();
      if (!row) continue; // 6-byte key collision or already known
      const os = await api.outspend(hit.txid, hit.vout);
      if (os?.spent) { await markSpent(env, row, os, true); found++; }
    }
    await env.DB.batch([setMetaStmt(env, 'last_scanned', h), setMetaStmt(env, 'last_scanned_at', now())]);
    log.push(`block ${h}: ${nTx} tx, ${hits.length} hits`);
  }
  await setMetaStmt(env, 'tip', tip).run();
  if (found) WATCH = null;
  return found;
}

// --------------------------------------------- 2. safety-net outspend sweep
async function sweep(env, api, n = 60) {
  const { results } = await env.DB.prepare('SELECT id, txid, vout FROM outputs WHERE spent = 0 ORDER BY checked_at LIMIT ?').bind(n).all();
  let found = 0;
  const checked = [];
  await pool(results, 6, async (r) => {
    try {
      const os = await api.outspend(r.txid, r.vout);
      if (os?.spent) { await markSpent(env, r, os, true); found++; }
      else checked.push(r.id);
    } catch { /* retry next round */ }
  });
  if (checked.length) {
    const t = now();
    await env.DB.batch(checked.map((id) => env.DB.prepare('UPDATE outputs SET checked_at = ? WHERE id = ?').bind(t, id)));
  }
  return found;
}

// ------------------------------------------------------ 3. destination trace
async function traceQueue(env, api, n = 20) {
  const pending = await env.DB.prepare('SELECT spend_txid FROM moves WHERE traced_at = 0 ORDER BY time DESC LIMIT ?').bind(n).all();
  // coins that were parked in an unlabelled wallet may move on later: re-check a few each run
  const holding = await env.DB.prepare("SELECT spend_txid FROM moves WHERE dest_cat = 'holding' AND traced_at < ? ORDER BY traced_at LIMIT 3")
    .bind(now() - 7 * DAY).all();
  const queue = [...new Set([...pending.results, ...holding.results].map((r) => r.spend_txid))];
  const cache = labelCache(env);
  let done = 0;
  await pool(queue, 4, async (txid) => {
    try {
      const r = await traceMove(api, txid, cache);
      await env.DB.prepare('UPDATE moves SET dest_cat = ?, dest_label = ?, dest_address = ?, hops = ?, trail = ?, traced_at = ? WHERE spend_txid = ?')
        .bind(r.cat, r.label ?? null, r.address ?? null, r.hops ?? null, JSON.stringify(r.trail ?? []), now(), txid).run();
      done++;
    } catch { /* next round */ }
  });
  return done;
}

// --------------------------------------------------------- 4. cached views
async function buildGrid(env) {
  const { results } = await env.DB.prepare(`
    SELECT o.height, o.time, o.value, o.patoshi, o.spend_time, m.dest_cat
    FROM outputs o LEFT JOIN moves m ON m.spend_txid = o.spend_txid
    ORDER BY o.height, o.vout`).all();
  const REC = 12;
  const buf = new ArrayBuffer(8 + results.length * REC);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x47575731); // 'GWW1'
  dv.setUint32(4, results.length);
  results.forEach((r, i) => {
    const o = 8 + i * REC;
    dv.setUint32(o, r.height);
    dv.setUint16(o + 4, Math.min(65535, Math.round(r.value / 1e6))); // 0.01 BTC units
    const sd = r.spend_time ? Math.max(1, Math.floor((r.spend_time - GENESIS_DAY) / DAY) + 1) : 0;
    dv.setUint16(o + 6, Math.min(65535, sd));
    const cat = r.spend_time ? (CAT_INDEX[r.dest_cat] ?? CAT_INDEX.pending) : 0;
    dv.setUint16(o + 8, Math.max(0, Math.floor((r.time - GENESIS_DAY) / DAY)));
    dv.setUint8(o + 10, (r.patoshi ? 1 : 0) | (cat << 1));
    dv.setUint8(o + 11, 0);
  });
  return buf;
}

async function buildSummary(env) {
  const db = env.DB;
  const t = now();
  const [tot, cats, timeline, latest, dests, flows, meta, dormancy, recent] = await db.batch([
    db.prepare(`SELECT COUNT(*) n, SUM(value) v,
        SUM(spent=0) dn, SUM(CASE WHEN spent=0 THEN value ELSE 0 END) dv,
        SUM(patoshi) pn, SUM(CASE WHEN patoshi=1 THEN value ELSE 0 END) pv,
        SUM(patoshi=1 AND spent=0) pdn, SUM(CASE WHEN patoshi=1 AND spent=0 THEN value ELSE 0 END) pdv,
        SUM(patoshi=1 AND spent=1 AND spend_time >= 1325376000) p_moved_2012,
        SUM(height < 32490) n09, SUM(CASE WHEN height < 32490 AND spent=0 THEN 1 ELSE 0 END) d09,
        MIN(height) minh, MAX(height) maxh
      FROM outputs`),
    db.prepare(`SELECT COALESCE(m.dest_cat,'pending') cat, COUNT(*) n, SUM(o.value) v
      FROM outputs o JOIN moves m ON m.spend_txid = o.spend_txid WHERE o.spent = 1 GROUP BY 1`),
    db.prepare(`SELECT strftime('%Y-%m', o.spend_time, 'unixepoch') ym, COALESCE(m.dest_cat,'pending') cat,
        COUNT(*) n, SUM(o.value) v, SUM(o.patoshi) p
      FROM outputs o LEFT JOIN moves m ON m.spend_txid = o.spend_txid WHERE o.spent = 1 GROUP BY 1, 2 ORDER BY 1`),
    db.prepare(`SELECT spend_txid, height, time, early_count, early_value, patoshi_count, first_mined, min_height,
        dest_cat, dest_label, dest_address, hops, detected_at FROM moves ORDER BY time DESC LIMIT 60`),
    db.prepare(`SELECT dest_label label, dest_cat cat, COUNT(*) moves, SUM(early_count) n, SUM(early_value) v, MAX(time) last
      FROM moves WHERE dest_label IS NOT NULL GROUP BY dest_label ORDER BY v DESC LIMIT 25`),
    db.prepare(`SELECT CASE WHEN o.patoshi=1 THEN 'patoshi' WHEN o.height < 32490 THEN 'y2009' ELSE 'y2010' END src,
        CASE WHEN o.spent=0 THEN 'dormant' WHEN o.spend_time < 1325376000 THEN 'e2011'
             WHEN o.spend_time < 1483228800 THEN 'e2016' WHEN o.spend_time < 1609459200 THEN 'e2020' ELSE 'e2021' END era,
        CASE WHEN o.spent=0 THEN 'dormant' ELSE COALESCE(m.dest_cat,'pending') END cat,
        COUNT(*) n, SUM(o.value) v
      FROM outputs o LEFT JOIN moves m ON m.spend_txid = o.spend_txid GROUP BY 1, 2, 3`),
    db.prepare('SELECT key, value FROM meta'),
    db.prepare(`SELECT CAST((spend_time - time) / 31557600 AS INTEGER) yrs, COUNT(*) n, SUM(value) v
      FROM outputs WHERE spent = 1 GROUP BY 1 ORDER BY 1`),
    db.prepare(`SELECT time, early_count, early_value, patoshi_count, dest_cat FROM moves WHERE time >= ? ORDER BY time`).bind(t - 400 * DAY),
  ]);
  const metaObj = Object.fromEntries(meta.results.map((r) => [r.key, r.value]));
  const pending = await db.prepare("SELECT COUNT(*) n FROM moves WHERE traced_at = 0").first();
  const patoshiMoves = await db.prepare(`SELECT o.height, o.time, o.value, o.spend_time, o.spend_txid, m.dest_cat, m.dest_label
      FROM outputs o LEFT JOIN moves m ON m.spend_txid = o.spend_txid
      WHERE o.patoshi = 1 AND o.spent = 1 ORDER BY o.spend_time DESC LIMIT 8`).all();
  return {
    generated_at: t,
    totals: tot.results[0],
    categories: cats.results,
    timeline: timeline.results,
    latest: latest.results,
    destinations: dests.results,
    flows: flows.results,
    dormancy: dormancy.results,
    risk: computeRisk(recent.results, t),
    patoshi_moves: patoshiMoves.results,
    meta: { ...metaObj, trace_pending: pending.n },
  };
}

// daily movement aggregates for the zoomable timeline: [day, catIndex, outputs, sats, patoshi]
async function buildTimeline(env) {
  const { results } = await env.DB.prepare(`
    SELECT CAST((o.spend_time - ?) / 86400 AS INTEGER) d, COALESCE(m.dest_cat, 'pending') cat,
           COUNT(*) n, SUM(o.value) v, SUM(o.patoshi) p
    FROM outputs o LEFT JOIN moves m ON m.spend_txid = o.spend_txid
    WHERE o.spent = 1 GROUP BY 1, 2 ORDER BY 1`).bind(GENESIS_DAY).all();
  return { rows: results.map((r) => [r.d, CAT_INDEX[r.cat] ?? CAT_INDEX.pending, r.n, r.v, r.p]) };
}

// daily BTC/USD close from mempool.space (free, starts July 2010), cached for 6 hours
async function getPrice(env) {
  const cached = await env.CACHE.get('price.json', 'json');
  if (cached && Date.now() / 1000 - cached.fetched_at < 6 * 3600) return cached;
  try {
    const res = await fetch('https://mempool.space/api/v1/historical-price?currency=USD', { headers: { 'user-agent': 'genesis-watch/0.1' } });
    if (!res.ok) throw new Error('price HTTP ' + res.status);
    const { prices } = await res.json();
    const byDay = new Map();
    for (const p of prices.sort((a, b) => a.time - b.time)) {
      if (!p.USD) continue;
      byDay.set(Math.floor((p.time - GENESIS_DAY) / DAY), p.USD); // last value of the day wins
    }
    const out = { fetched_at: now(), days: [...byDay.entries()].sort((a, b) => a[0] - b[0]) };
    await env.CACHE.put('price.json', JSON.stringify(out));
    return out;
  } catch (e) {
    if (cached) return cached;
    throw e;
  }
}

async function refreshCaches(env) {
  const [grid, summary, timeline] = await Promise.all([buildGrid(env), buildSummary(env), buildTimeline(env)]);
  await Promise.all([
    env.CACHE.put('grid.bin', grid),
    env.CACHE.put('summary.json', JSON.stringify(summary)),
    env.CACHE.put('timeline.json', JSON.stringify(timeline)),
  ]);
  return summary;
}

// ------------------------------------------------------------------ cron
async function runCron(env) {
  const api = new Esplora();
  const log = [];
  const t0 = Date.now();
  let changed = 0;
  try { changed += await scanNewBlocks(env, api, log); } catch (e) { log.push('scan error: ' + e.message); }
  try { changed += await sweep(env, api); } catch (e) { log.push('sweep error: ' + e.message); }
  try { changed += await traceQueue(env, api); } catch (e) { log.push('trace error: ' + e.message); }
  const lastBuild = Number(await getMeta(env, 'cache_built_at', 0));
  if (changed || now() - lastBuild > 1800) {
    await env.DB.batch([setMetaStmt(env, 'cache_built_at', now()), setMetaStmt(env, 'last_cron', now())]);
    await refreshCaches(env);
  } else {
    await setMetaStmt(env, 'last_cron', now()).run();
  }
  log.push(`changed=${changed} requests=${api.requests} ms=${Date.now() - t0}`);
  console.log(log.join(' | '));
  return log;
}

// ------------------------------------------------------------------- http
const json = (data, init = {}) => new Response(JSON.stringify(data), {
  ...init,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60', ...(init.headers || {}) },
});

async function handleApi(req, env, ctx) {
  const url = new URL(req.url);
  const p = url.pathname;

  if (p === '/api/summary') {
    let s = await env.CACHE.get('summary.json');
    if (!s) s = JSON.stringify(await refreshCaches(env));
    return new Response(s, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60' } });
  }
  if (p === '/api/grid') {
    let g = await env.CACHE.get('grid.bin', 'arrayBuffer');
    if (!g) { await refreshCaches(env); g = await env.CACHE.get('grid.bin', 'arrayBuffer'); }
    return new Response(g, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=120' } });
  }
  if (p === '/api/timeline') {
    let t = await env.CACHE.get('timeline.json');
    if (!t) { t = JSON.stringify(await buildTimeline(env)); await env.CACHE.put('timeline.json', t); }
    return new Response(t, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120' } });
  }
  if (p === '/api/price') {
    return json(await getPrice(env), { headers: { 'cache-control': 'public, max-age=3600' } });
  }
  if (p === '/api/output') {
    const h = Number(url.searchParams.get('height'));
    const rows = await env.DB.prepare('SELECT * FROM outputs WHERE height = ? ORDER BY vout').bind(h).all();
    const out = [];
    for (const o of rows.results) {
      let move = null, siblings = null;
      if (o.spend_txid) {
        move = await env.DB.prepare('SELECT * FROM moves WHERE spend_txid = ?').bind(o.spend_txid).first();
        if (move?.trail) move.trail = JSON.parse(move.trail);
        siblings = (await env.DB.prepare('SELECT height FROM outputs WHERE spend_txid = ? ORDER BY height LIMIT 200').bind(o.spend_txid).all()).results.map((r) => r.height);
      }
      out.push({ ...o, move, siblings });
    }
    return json(out);
  }
  if (p === '/api/moves') {
    const limit = Math.min(500, Number(url.searchParams.get('limit') || 100));
    const offset = Number(url.searchParams.get('offset') || 0);
    const cat = url.searchParams.get('cat');
    const since = Number(url.searchParams.get('since') || 0);
    let q = 'SELECT spend_txid, height, time, early_count, early_value, patoshi_count, first_mined, min_height, dest_cat, dest_label, dest_address, hops FROM moves WHERE time >= ?';
    const args = [since];
    if (cat) { q += ' AND dest_cat = ?'; args.push(cat); }
    q += ' ORDER BY time DESC LIMIT ? OFFSET ?';
    args.push(limit, offset);
    return json((await env.DB.prepare(q).bind(...args).all()).results);
  }
  if (p === '/api/admin/run') {
    if (!env.ADMIN_KEY || req.headers.get('x-admin-key') !== env.ADMIN_KEY) return json({ error: 'forbidden' }, { status: 403 });
    const t0 = Date.now();
    const log = await runCron(env);
    return json({ ms: Date.now() - t0, log }, { headers: { 'cache-control': 'no-store' } });
  }
  if (p === '/api/status') {
    const meta = await env.DB.prepare('SELECT key, value FROM meta').all();
    return json(Object.fromEntries(meta.results.map((r) => [r.key, r.value])), { headers: { 'cache-control': 'no-store' } });
  }
  return json({ error: 'not found' }, { status: 404 });
}

// The page is rendered with the live answer and FAQ already in place, so search
// engines and link previews see the real content without running JavaScript.
async function renderPage(env, origin, req) {
  const s = await env.CACHE.get('summary.json', 'json').catch(() => null);
  const file = STATIC['/index.html'];
  const etag = `${file.etag}-${s ? s.generated_at : 0}-${origin.length}`;
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304 });
  let html = file.body.replaceAll('__ORIGIN__', origin);
  if (s && s.totals) {
    const a = satoshiAnswer(s), h = heroText(s);
    html = html
      .replaceAll('__DESCRIPTION__', escAttr(a.description))
      .replace('<!--ssr:verdict-->', a.verdict).replace('__VERDICT_STATE__', a.state)
      .replace('<!--ssr:sub-->', a.sub).replace('<!--ssr:last-->', a.lastHtml)
      .replace('<!--ssr:headline-->', h.headline).replace('<!--ssr:lede-->', h.lede)
      .replace('<!--ssr:faq-->', faqHtml(satoshiFaq(s)))
      .replace('<!--ssr:jsonld-->', `<script type="application/ld+json">${jsonLd(s, origin)}</script>`);
  } else {
    html = html.replaceAll('__DESCRIPTION__', 'Has Satoshi Nakamoto moved any bitcoin? A live tracker of every coin mined in 2009 and 2010, including the blocks attributed to Satoshi.')
      .replace('__VERDICT_STATE__', 'loading');
  }
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', etag, 'cache-control': 'public, max-age=60' } });
}
const escAttr = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const binCache = new Map();
function decodeB64(b64) {
  let buf = binCache.get(b64);
  if (!buf) { buf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); binCache.set(b64, buf); }
  return buf;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol === 'http:' && !local) {
      // straight to the final address in one hop (www and workers.dev go to the apex)
      const alias = url.hostname.startsWith('www.') || url.hostname.endsWith('.workers.dev');
      const target = alias && env.CANONICAL_ORIGIN ? env.CANONICAL_ORIGIN : `https://${url.host}`;
      return Response.redirect(target + url.pathname + url.search, 301);
    }
    const res = await serve(req, env, ctx, url);
    if (local) return res;
    // Browsers that have seen the site once go straight to HTTPS for a year.
    const out = new Response(res.body, res);
    out.headers.set('strict-transport-security', 'max-age=31536000');
    return out;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};

async function serve(req, env, ctx, url) {
  {
    if (url.pathname.startsWith('/api/')) {
      try { return await handleApi(req, env, ctx); }
      catch (e) { return json({ error: e.message }, { status: 500 }); }
    }
    // One home for search engines: send the workers.dev host to the custom domain.
    const canonical = env.CANONICAL_ORIGIN || url.origin;
    // www and workers.dev both answer with a permanent redirect to the apex domain
    if (url.origin !== canonical && (url.hostname.endsWith('.workers.dev') || url.hostname.startsWith('www.'))) {
      return Response.redirect(canonical + url.pathname + url.search, 301);
    }
    if (url.pathname === '/robots.txt') {
      return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${canonical}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
    }
    if (url.pathname === '/sitemap.xml') {
      const s = await env.CACHE.get('summary.json', 'json');
      const lastmod = new Date(((s && s.generated_at) || now()) * 1000).toISOString();
      const pages = Object.entries(ARTICLES).map(([path, a]) => `<url><loc>${canonical}${path}</loc><lastmod>${a.lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`).join('');
      return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${canonical}/</loc><lastmod>${lastmod}</lastmod><changefreq>hourly</changefreq><priority>1.0</priority></url>${pages}</urlset>\n`, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    }
    const article = ARTICLES[url.pathname.replace(/\/$/, '')];
    if (article) {
      if (url.pathname.endsWith('/')) return Response.redirect(canonical + url.pathname.slice(0, -1), 301);
      const f = STATIC[article.file];
      if (req.headers.get('if-none-match') === f.etag) return new Response(null, { status: 304 });
      return new Response(f.body.replaceAll('__ORIGIN__', canonical), { headers: { 'content-type': f.type, etag: f.etag, 'cache-control': 'public, max-age=300' } });
    }
    // one address per article: the raw file name redirects to the clean URL
    const alias = Object.entries(ARTICLES).find(([, a]) => a.file === url.pathname);
    if (alias) return Response.redirect(canonical + alias[0], 301);
    if (url.pathname === '/' || url.pathname === '/index.html') return renderPage(env, canonical, req);
    const file = STATIC[url.pathname];
    if (!file) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    if (req.headers.get('if-none-match') === file.etag) return new Response(null, { status: 304 });
    const body = file.b64 ? decodeB64(file.b64) : file.body;
    return new Response(body, { headers: { 'content-type': file.type, etag: file.etag, 'cache-control': file.b64 ? 'public, max-age=86400' : 'public, max-age=300' } });
  }
}
