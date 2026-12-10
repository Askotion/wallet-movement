// hassatoshimoved.com front end: canvas sky map + SVG charts. No dependencies.
import { satoshiAnswer, heroText, satoshiFaq, faqHtml } from "./satoshi.js";

const GENESIS = Date.UTC(2009, 0, 3) / 1000;
const DAY = 86400;
const GA = Math.PI * (3 - Math.sqrt(5)); // golden angle

// index = category id from the API (see src/labels.js)
const CATS = ['dormant', 'exchange', 'service', 'mixer', 'pool', 'holding', 'unknown', 'pending'];
const CAT = {
  exchange: { label: 'Exchange', color: '#eb6263' },
  service: { label: 'Service or custodian', color: '#00a888' },
  unknown: { label: 'Moved on, unidentified', color: '#9887ef' },
  pool: { label: 'Mining pool', color: '#0aac23' },
  mixer: { label: 'Mixer or CoinJoin', color: '#e24d8b' },
  holding: { label: 'Parked in a new wallet', color: '#338ced' },
  pending: { label: 'Moved, trace pending', color: '#5d6b86' },
  dormant: { label: 'Never moved', color: '#aebbd6' },
};
const STACK = ['exchange', 'service', 'unknown', 'pool', 'mixer', 'holding', 'pending']; // validated adjacency order
const STAR = '#aebbd6', GOLD = '#e3b55b';

const $ = (s, el = document) => el.querySelector(s);
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const btc = (sats) => { const b = sats / 1e8; return (Math.abs(b) >= 100 ? nf0 : nf2).format(b); };
const pct = (a, b) => (b ? (100 * a / b) : 0);
// never round a share just short of 100% up to 100%: 99.9% untouched is not all of it
const fmtPct = (x) => (x >= 99 && x < 100 ? Math.min(99.9, x).toFixed(1) : x >= 10 ? x.toFixed(0) : x.toFixed(1)) + '%';
const fmtDate = (t) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayToDate = (d) => fmtDate(GENESIS + d * DAY);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function ago(t) {
  const s = Date.now() / 1000 - t;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} days ago`;
  return fmtDate(t);
}
const years = (sec) => sec / (365.25 * DAY);
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const MEMPOOL = 'https://mempool.space';

// ====================================================================== data
const state = {
  summary: null,
  N: 0, height: null, val: null, spendDay: null, minedDay: null, pat: null, cat: null,
  today: Math.floor((Date.now() / 1000 - GENESIS) / DAY) + 1,
  asOf: null,
  layout: 'galaxy', filter: 'all', isolate: null,
  since: 0, // year: only coins that moved on or after 1 Jan of it (0 = off)
  selected: -1, hover: -1,
};

async function loadGrid() {
  const buf = await (await fetch('/api/grid')).arrayBuffer();
  const dv = new DataView(buf);
  const N = dv.getUint32(4);
  const height = new Uint32Array(N), val = new Float32Array(N), spendDay = new Uint16Array(N), minedDay = new Uint16Array(N), pat = new Uint8Array(N), cat = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const o = 8 + i * 12;
    height[i] = dv.getUint32(o); val[i] = dv.getUint16(o + 4) / 100; spendDay[i] = dv.getUint16(o + 6);
    minedDay[i] = dv.getUint16(o + 8); const f = dv.getUint8(o + 10); pat[i] = f & 1; cat[i] = f >> 1;
  }
  Object.assign(state, { N, height, val, spendDay, minedDay, pat, cat });
  if (state.asOf == null) state.asOf = state.today;
  sky.build();
}
async function loadSummary() {
  state.summary = await (await fetch('/api/summary')).json();
}

// ==================================================================== header
function renderStatus() {
  const m = state.summary.meta;
  const el = $('#status');
  const scanned = Number(m.last_scanned || 0);
  const at = Number(m.last_scanned_at || m.last_cron || 0);
  const fresh = at && Date.now() / 1000 - at < 1800;
  const parts = [scanned ? `Block ${nf0.format(scanned)} checked${at ? ' ' + ago(at) : ''}` : 'Waiting for first scan'];
  if (Number(m.trace_pending)) parts.push(`tracing ${nf0.format(m.trace_pending)} older moves`);
  el.innerHTML = (fresh ? '<span class="live" aria-hidden="true"></span>' : '') + parts.join(', ');
}

function renderHero() {
  const t = state.summary.totals;
  const h = heroText(state.summary);
  $('#headline').innerHTML = h.headline;
  $('#lede').innerHTML = h.lede;
  const a = satoshiAnswer(state.summary);
  $('#verdict').textContent = a.verdict; $('#verdict').dataset.state = a.state;
  $('#verdictSub').textContent = a.sub;
  $('#verdictLast').innerHTML = a.lastHtml;
  $('#faq').innerHTML = faqHtml(satoshiFaq(state.summary));
  // dormant bar: patoshi dormant | other dormant | moved by category
  const cats = Object.fromEntries(state.summary.categories.map((c) => [c.cat, c]));
  const parts = [
    { v: t.pdv, c: GOLD, l: 'Patoshi, never moved' },
    { v: t.dv - t.pdv, c: STAR, l: 'Other, never moved' },
    ...STACK.map((k) => ({ v: cats[k]?.v || 0, c: CAT[k].color, l: CAT[k].label })),
  ].filter((p) => p.v > 0);
  $('#dormantBar').innerHTML = parts.map((p) => `<span style="flex:${p.v};background:${p.c}" title="${esc(p.l)}: ${btc(p.v)} BTC"></span>`).join('');
  const movedV = t.v - t.dv;
  const exV = cats.exchange?.v || 0;
  const recent = state.summary.risk.windows.d30;
  $('#facts').innerHTML = [
    ['Outputs tracked', nf0.format(t.n), `blocks 0 to ${nf0.format(t.maxh)}`],
    [`<i class="sw" style="background:${GOLD}"></i>Patoshi never moved`, btc(t.pdv), 'BTC'],
    ['Moved at some point', btc(movedV), `BTC, ${fmtPct(pct(movedV, t.v))}`],
    [`<i class="sw" style="background:${CAT.exchange.color}"></i>Reached exchanges`, btc(exV), 'BTC'],
    ['Moved in last 30 days', nf0.format(recent.n), `outputs, ${btc(recent.v)} BTC`],
  ].map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}<small>${s}</small></dd></div>`).join('');
}

// ====================================================================== risk
const LEVELS = {
  calm: { label: 'Calm', color: '#0aac23', icon: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5 8.2l2 2 4-4.4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' },
  elevated: { label: 'Elevated', color: '#fbb315', icon: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5v4.5M8 11v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' },
  high: { label: 'High', color: '#f18a59', icon: '<svg viewBox="0 0 16 16"><path d="M8 1.8L15 14H1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6v4M8 12v.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' },
  critical: { label: 'Critical', color: '#dc3c3d', icon: '<svg viewBox="0 0 16 16"><path d="M5 1.5h6L14.5 5v6L11 14.5H5L1.5 11V5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 4.5v4.5M8 11v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' },
};
function renderRisk() {
  const r = state.summary.risk;
  const L = LEVELS[r.level];
  const W = 300, H = 170, cx = W / 2, cy = 150, R = 118;
  const ang = (v) => Math.PI * (1 - v / 100);
  const pt = (v, rr) => [cx + rr * Math.cos(ang(v)), cy - rr * Math.sin(ang(v))];
  const arc = (a, b, rr) => { const [x1, y1] = pt(a, rr), [x2, y2] = pt(b, rr); return `M${x1},${y1} A${rr},${rr} 0 0 1 ${x2},${y2}`; };
  const bands = [[0, 25, '#0aac23'], [25, 50, '#fbb315'], [50, 75, '#f18a59'], [75, 100, '#dc3c3d']];
  const [nx, ny] = pt(r.score, R - 26);
  $('#gauge').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Risk score ${r.score} of 100, ${L.label}">
    <path d="${arc(0, 100, R)}" stroke="#16233f" stroke-width="16" fill="none"/>
    ${bands.map(([a, b, c]) => `<path d="${arc(a + 0.6, b - 0.6, R)}" stroke="${c}" stroke-opacity="${r.score >= a ? 0.95 : 0.25}" stroke-width="${r.score >= a && r.score < b + (b === 100 ? 1 : 0) ? 16 : 8}" fill="none"/>`).join('')}
    ${[0, 25, 50, 75, 100].map((v) => { const [x, y] = pt(v, R + 18); return `<text x="${x}" y="${y + 4}" text-anchor="middle">${v}</text>`; }).join('')}
    <line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="#e6ebf5" stroke-width="2" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="5" fill="#e6ebf5"/>
    <text x="${cx}" y="${cy - 34}" text-anchor="middle" style="font:300 44px var(--serif);fill:#e6ebf5">${r.score}</text>
  </svg>`;
  $('#riskLevel').innerHTML = `<span class="ico" style="color:${L.color}">${L.icon}</span>${L.label}`;
  const fmtVal = (c) => c.key === 'volume' ? `${btc(c.value)} BTC` : c.key === 'exchange' ? fmtPct(c.value * 100) : nf0.format(c.value);
  $('#riskParts').innerHTML = r.components.map((c) => `<li><span>${esc(c.label)}</span><b>${fmtVal(c)}</b><span class="bar"><i style="width:${Math.max(c.score, 1.5)}%"></i></span></li>`).join('');
  // sparkline (bars)
  const sp = $('#riskSpark');
  const hist = r.history, max = Math.max(1, ...hist.map((h) => h.n));
  const w = 300, h = 44, bw = w / hist.length;
  sp.setAttribute('viewBox', `0 0 ${w} ${h}`);
  sp.setAttribute('preserveAspectRatio', 'none');
  sp.innerHTML = hist.map((d, i) => {
    const bh = d.n ? Math.max(2, (d.n / max) * (h - 4)) : 1;
    return `<rect x="${i * bw + 0.5}" y="${h - bh}" width="${bw - 1.5}" height="${bh}" rx="1" fill="${d.p ? GOLD : d.n ? STAR : '#22314f'}"><title>Week of ${fmtDate(d.from)}: ${d.n} outputs, ${btc(d.v)} BTC</title></rect>`;
  }).join('');
}

// ======================================================================= sky
const sky = (() => {
  const canvas = $('#sky');
  const ctx = canvas.getContext('2d');
  const box = $('#skyBox');
  let W = 0, H = 0, dpr = 1;
  const cam = { x: 0, y: 0, k: 1 };
  const layouts = {};
  let pos = null; // Float32Array [x0,y0,x1,y1,...] for current layout
  let index = null; // spatial hash
  let guides = [];
  let raf = 0;
  const sprites = {};

  function sprite(color) {
    if (sprites[color]) return sprites[color];
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, color + 'cc'); grd.addColorStop(0.25, color + '55'); grd.addColorStop(1, color + '00');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    return (sprites[color] = c);
  }

  function buildLayouts() {
    const { N, minedDay } = state;
    // spiral (phyllotaxis): time runs outward
    const g = new Float32Array(N * 2);
    const S = 2.2;
    for (let i = 0; i < N; i++) {
      const r = S * Math.sqrt(i + 12), a = i * GA;
      g[i * 2] = r * Math.cos(a); g[i * 2 + 1] = r * Math.sin(a);
    }
    // month rings
    const gGuides = [];
    let lastM = -1;
    for (let i = 0; i < N; i++) {
      const d = new Date((GENESIS + minedDay[i] * DAY) * 1000);
      const m = d.getUTCFullYear() * 12 + d.getUTCMonth();
      if (m !== lastM) {
        if (lastM !== -1) gGuides.push({ r: S * Math.sqrt(i + 12), month: d.getUTCMonth(), year: d.getUTCFullYear() });
        lastM = m;
      }
    }
    gGuides.push({ r: S * Math.sqrt(N + 12), month: 0, year: 2011, end: true });
    layouts.galaxy = { pos: g, guides: gGuides, bounds: S * Math.sqrt(N + 12) };

    // calendar: one column per day, blocks stacked upward
    const c = new Float32Array(N * 2);
    const C = 3.2;
    let curDay = -1, k = 0;
    const perDay = [];
    for (let i = 0; i < N; i++) {
      if (minedDay[i] !== curDay) { if (curDay >= 0) perDay.push(k); curDay = minedDay[i]; k = 0; }
      c[i * 2] = minedDay[i] * C; c[i * 2 + 1] = -k * C; k++;
    }
    perDay.push(k);
    perDay.sort((a, b) => a - b);
    const maxK = perDay[Math.floor(perDay.length * 0.99)];
    const cGuides = [];
    for (let y = 2009; y <= 2011; y++) for (let m = 0; m < 12; m++) {
      const d = (Date.UTC(y, m, 1) / 1000 - GENESIS) / DAY;
      if (d < 0 || d > minedDay[N - 1] + 1) continue;
      cGuides.push({ x: d * C, month: m, year: y });
    }
    layouts.calendar = { pos: c, guides: cGuides, w: (minedDay[N - 1] + 1) * C, h: maxK * C };
  }

  function buildIndex() {
    const cell = state.layout === 'galaxy' ? 6 : 6;
    const map = new Map();
    for (let i = 0; i < state.N; i++) {
      const key = Math.floor(pos[i * 2] / cell) + ',' + Math.floor(pos[i * 2 + 1] / cell);
      let a = map.get(key); if (!a) map.set(key, (a = [])); a.push(i);
    }
    index = { cell, map };
  }

  function setLayout(name) {
    state.layout = name;
    pos = layouts[name].pos; guides = layouts[name].guides;
    buildIndex(); reset();
  }

  function reset() {
    const L = layouts[state.layout];
    if (state.layout === 'galaxy') {
      const overlay = getComputedStyle($('#legend')).position === 'absolute';
      const avail = Math.min(W, H - (overlay ? 110 : 56)); cam.k = avail / (L.bounds * 2.1); cam.x = 0; cam.y = 22 / cam.k;
    } else {
      cam.k = Math.min((W - 60) / L.w, (H - 200) / L.h); cam.x = L.w / 2; cam.y = -(H / 2 - 120) / cam.k;
    }
    draw();
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const oldMin = Math.min(W, H);
    W = canvas.clientWidth; H = canvas.clientHeight;
    // keep the same part of the map in view when the canvas changes size (full screen, rotation)
    if (pos && oldMin > 0 && Math.min(W, H) > 0) cam.k *= Math.min(W, H) / oldMin;
    canvas.width = W * dpr; canvas.height = H * dpr;
    if (pos) draw();
  }

  const toScreen = (x, y) => [(x - cam.x) * cam.k + W / 2, (y - cam.y) * cam.k + H / 2];
  const toWorld = (sx, sy) => [(sx - W / 2) / cam.k + cam.x, (sy - H / 2) / cam.k + cam.y];

  // style of point i at the current time: -1 hidden, 0 dormant, 1 dormant patoshi, 10+cat moved
  function styleOf(i) {
    if (state.minedDay[i] > state.asOf) return -1;
    const sd = state.spendDay[i];
    if (sd && sd <= state.asOf) return 10 + state.cat[i];
    return state.pat[i] ? 1 : 0;
  }
  // spendDay is days since genesis + 1, so the first day of the year maps to day + 1
  const sinceDay = () => Math.floor((Date.UTC(state.since, 0, 1) / 1000 - GENESIS) / DAY) + 1;
  function visible(i, st) {
    if (state.since && !(st >= 10 && state.spendDay[i] >= sinceDay())) return false;
    if (state.isolate) {
      if (state.isolate === 'dormant') return st === 0;
      if (state.isolate === 'patoshi-dormant') return st === 1;
      return st >= 10 && CATS[st - 10] === state.isolate;
    }
    switch (state.filter) {
      case 'patoshi': return state.pat[i] === 1;
      case 'dormant': return st === 0 || st === 1;
      case 'moved': return st >= 10;
      default: return true;
    }
  }
  const colorOf = (st) => st === 0 ? STAR : st === 1 ? GOLD : CAT[CATS[st - 10]].color;

  function draw() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(render);
  }

  function render() {
    if (!pos) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#060b19';
    ctx.fillRect(0, 0, W, H);
    drawGuides();

    const k = cam.k;
    const r = Math.max(0.55, (state.layout === 'galaxy' ? 1.25 : 1.25) * k);
    const buckets = new Map();
    const ghosts = [];
    const halos = [];
    let total = 0, dormant = 0, movedV = 0, seen = 0, patTotal = 0, patDorm = 0;
    const minX = -r * 4, maxX = W + r * 4, minY = -r * 4, maxY = H + r * 4;
    const recentDays = 365;
    const hit = { n: 0, v: 0, first: -1, last: -1 }; // matches of the "moved since" filter
    for (let i = 0; i < state.N; i++) {
      const st = styleOf(i);
      if (st < 0) continue;
      const v = state.val[i];
      total += v; seen++;
      if (st < 10) dormant += v; else movedV += v;
      if (state.pat[i]) { patTotal += v; if (st === 1) patDorm += v; }
      const vis = visible(i, st);
      if (state.since && vis) {
        hit.n++; hit.v += v;
        if (hit.first < 0) hit.first = i; // outputs are sorted by height
        if (hit.last < 0 || state.spendDay[i] > state.spendDay[hit.last]) hit.last = i;
      }
      const sx = (pos[i * 2] - cam.x) * k + W / 2, sy = (pos[i * 2 + 1] - cam.y) * k + H / 2;
      if (sx < minX || sx > maxX || sy < minY || sy > maxY) continue;
      if (!vis) { ghosts.push(sx, sy); continue; }
      let b = buckets.get(st); if (!b) buckets.set(st, (b = [])); b.push(sx, sy);
      if (st >= 10 && (state.since || (state.asOf - state.spendDay[i] < recentDays && state.spendDay[i] > 1100))) halos.push(sx, sy, st);
    }
    // ghosts
    if (ghosts.length) {
      ctx.fillStyle = '#aebbd61a';
      ctx.beginPath();
      const gr = Math.max(0.5, r * 0.8);
      for (let j = 0; j < ghosts.length; j += 2) ctx.rect(ghosts[j] - gr, ghosts[j + 1] - gr, gr * 2, gr * 2);
      ctx.fill();
    }
    // halos for coins that moved within a year of the shown date (after 2012),
    // or for every match of the "moved since" filter while there are few enough
    if (!state.since || halos.length <= 3 * 4000) for (let j = 0; j < halos.length; j += 3) {
      const s = sprite(colorOf(halos[j + 2])), hs = Math.max(14, r * 10);
      ctx.drawImage(s, halos[j] - hs / 2, halos[j + 1] - hs / 2, hs, hs);
    }
    // points: dormant first (dim), then moved on top
    const order = [...buckets.keys()].sort((a, b) => a - b);
    for (const st of order) {
      const arr = buckets.get(st);
      ctx.fillStyle = colorOf(st);
      ctx.globalAlpha = st === 0 ? 0.55 : st === 1 ? 0.8 : 1;
      ctx.beginPath();
      if (r < 1.6) {
        for (let j = 0; j < arr.length; j += 2) ctx.rect(arr[j] - r, arr[j + 1] - r, r * 2, r * 2);
      } else {
        for (let j = 0; j < arr.length; j += 2) { ctx.moveTo(arr[j] + r, arr[j + 1]); ctx.arc(arr[j], arr[j + 1], r, 0, Math.PI * 2); }
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // hover + selection rings
    for (const [i, col] of [[state.hover, '#e6ebf5'], [state.selected, GOLD]]) {
      if (i < 0) continue;
      const [sx, sy] = toScreen(pos[i * 2], pos[i * 2 + 1]);
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(6, r * 3), 0, Math.PI * 2); ctx.stroke();
    }
    const dormPct = pct(dormant, total);
    if (state.since) { setAsof(sinceText(hit)); return; }
    setAsof(`<span>${state.asOf >= state.today ? 'Today' : 'As of ' + dayToDate(state.asOf)}</span><b>${fmtPct(dormPct)} never moved</b><span>${nf0.format(movedV)} of ${nf0.format(total)} BTC moved${patTotal ? `, Patoshi ${fmtPct(pct(patDorm, patTotal))} untouched` : ''}</span>`);
  }
  // only touch the DOM when the text changes, so the button in it stays clickable while the map redraws
  let asofHtml = '';
  function setAsof(html) { if (html !== asofHtml) $('#asof').innerHTML = asofHtml = html; }

  function sinceText(hit) {
    const when = state.asOf >= state.today ? 'Today' : 'As of ' + dayToDate(state.asOf);
    const what = state.isolate ? ({ dormant: 'never-moved', 'patoshi-dormant': 'never-moved Patoshi' }[state.isolate] ?? CAT[state.isolate].label.toLowerCase())
      : state.filter === 'patoshi' ? 'Patoshi' : '';
    const head = `${nf0.format(hit.n)} ${what ? what + ' ' : ''}output${hit.n === 1 ? '' : 's'} moved since ${state.since}`;
    let sub;
    if (hit.n) {
      const f = hit.first, l = hit.last;
      sub = `${nf0.format(hit.v)} BTC. Earliest block ${nf0.format(state.height[f])}, moved ${dayToDate(state.spendDay[f] - 1)}. ` +
        `Latest move ${dayToDate(state.spendDay[l] - 1)}, block ${nf0.format(state.height[l])}`;
    } else {
      sub = state.asOf < sinceDay() ? `Move the time slider past ${state.since} to see them` : 'None match this filter';
    }
    const go = hit.n ? `<button class="asof-go" data-h="${state.height[hit.first]}">Go to earliest block ${nf0.format(state.height[hit.first])}</button>` : '';
    return `<span>${when}</span><b>${head}</b><span>${sub}</span>${go}`;
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function drawGuides() {
    ctx.save();
    ctx.font = '11px "Schibsted Grotesk", sans-serif';
    if (state.layout === 'galaxy') {
      const [cx, cy] = toScreen(0, 0);
      for (const g of guides) {
        const isYear = g.month === 0;
        const rr = g.r * cam.k;
        ctx.strokeStyle = isYear ? '#34466b' : '#16233f';
        ctx.lineWidth = isYear ? 1.2 : 1;
        ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke();
        const showLabel = isYear || (cam.k > 0.6 && g.month % 3 === 0) || cam.k > 1.6;
        if (showLabel) {
          ctx.fillStyle = isYear ? '#9eabc4' : '#6f7d99';
          ctx.textAlign = 'center';
          const label = g.end ? 'End of 2010' : `${MONTHS[g.month]} ${g.year}`;
          ctx.fillText(label, cx, cy - rr - 4);
        }
      }
      // genesis marker
      ctx.fillStyle = GOLD; ctx.textAlign = 'left';
      ctx.fillText('Genesis', cx + 8, cy + 4);
    } else {
      const [, y0] = toScreen(0, 3);
      ctx.strokeStyle = '#34466b'; ctx.beginPath();
      const [xa] = toScreen(0, 0), [xb] = toScreen(layouts.calendar.w, 0);
      ctx.moveTo(xa, y0); ctx.lineTo(xb, y0); ctx.stroke();
      for (const g of guides) {
        const [x] = toScreen(g.x, 0);
        const isYear = g.month === 0;
        if (!isYear && cam.k < 0.3 && g.month % 3) continue;
        ctx.strokeStyle = isYear ? '#34466b' : '#16233f';
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 - (isYear ? H : 8)); ctx.stroke();
        ctx.fillStyle = isYear ? '#9eabc4' : '#6f7d99'; ctx.textAlign = 'left';
        ctx.fillText(isYear ? String(g.year) : MONTHS[g.month], x + 3, y0 + 15);
      }
    }
    ctx.restore();
  }

  function pick(sx, sy) {
    const [wx, wy] = toWorld(sx, sy);
    const c = index.cell;
    const gx = Math.floor(wx / c), gy = Math.floor(wy / c);
    let best = -1, bd = Infinity;
    const maxD = Math.max(8 / cam.k, 3);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const a = index.map.get((gx + dx) + ',' + (gy + dy)); if (!a) continue;
      for (const i of a) {
        const st = styleOf(i); if (st < 0) continue;
        const d = Math.hypot(pos[i * 2] - wx, pos[i * 2 + 1] - wy);
        if (d < bd && d < maxD) { bd = d; best = i; }
      }
    }
    return best;
  }

  function tooltip(i, sx, sy) {
    const tip = $('#tip');
    if (i < 0) { tip.hidden = true; return; }
    const st = styleOf(i);
    const moved = st >= 10;
    const catKey = moved ? CATS[st - 10] : null;
    tip.innerHTML = `<h3>Block ${nf0.format(state.height[i])}</h3>
      <div class="row"><span>Mined</span><span>${dayToDate(state.minedDay[i])}</span></div>
      <div class="row"><span>Reward</span><span>${nf2.format(state.val[i])} BTC</span></div>
      ${state.pat[i] ? `<div class="row"><span>Pattern</span><span style="color:${GOLD}">Patoshi</span></div>` : ''}
      <div class="row"><span>Status</span><span>${moved ? `Moved ${dayToDate(state.spendDay[i] - 1)}` : 'Never moved'}</span></div>
      ${moved ? `<p class="cat"><i style="background:${CAT[catKey].color}"></i>${CAT[catKey].label}</p>` : ''}`;
    tip.hidden = false;
    const bw = box.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(sx + 16, bw - tw - 8) + 'px';
    tip.style.top = Math.max(8, sy - th - 12) + 'px';
  }

  function flyTo(i) {
    const tx = pos[i * 2], ty = pos[i * 2 + 1];
    const tk = Math.max(cam.k, state.layout === 'galaxy' ? 3 : 2.4);
    const sx = cam.x, sy = cam.y, sk = cam.k, t0 = performance.now();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const step = (now) => {
      const p = reduce ? 1 : Math.min(1, (now - t0) / 700), e = 1 - (1 - p) ** 3;
      cam.x = sx + (tx - sx) * e; cam.y = sy + (ty - sy) * e; cam.k = sk + (tk - sk) * e;
      render();
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ------------------------------------------------------------ interaction
  const pointers = new Map();
  let drag = null, moved = false, pinch = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    moved = false;
    if (pointers.size === 1) drag = { x: e.offsetX, y: e.offsetY, cx: cam.x, cy: cam.y };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: cam.k };
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      cam.k = Math.max(0.05, Math.min(40, pinch.k * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d));
      moved = true; draw(); return;
    }
    if (drag) {
      const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      cam.x = drag.cx - dx / cam.k; cam.y = drag.cy - dy / cam.k;
      $('#tip').hidden = true; draw(); return;
    }
    const i = pick(e.offsetX, e.offsetY);
    if (i !== state.hover) { state.hover = i; draw(); }
    tooltip(i, e.offsetX, e.offsetY);
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      if (drag && !moved) {
        const i = pick(e.offsetX, e.offsetY);
        if (i >= 0) select(i);
        if (e.pointerType !== 'mouse') { state.hover = i; tooltip(i, e.offsetX, e.offsetY); draw(); }
      }
      drag = null;
    }
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; state.hover = -1; $('#tip').hidden = true; draw(); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [wx, wy] = toWorld(e.offsetX, e.offsetY);
    const f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015));
    cam.k = Math.max(0.05, Math.min(40, cam.k * f));
    cam.x = wx - (e.offsetX - W / 2) / cam.k; cam.y = wy - (e.offsetY - H / 2) / cam.k;
    draw();
  }, { passive: false });
  canvas.addEventListener('keydown', (e) => {
    const step = 60 / cam.k;
    const keys = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (keys[e.key]) { cam.x += keys[e.key][0]; cam.y += keys[e.key][1]; }
    else if (e.key === '+' || e.key === '=') cam.k *= 1.25;
    else if (e.key === '-') cam.k /= 1.25;
    else return;
    e.preventDefault(); draw();
  });
  new ResizeObserver(resize).observe(canvas);

  return {
    build() { buildLayouts(); resize(); setLayout(state.layout); },
    setLayout, reset, draw, flyTo,
    indexOfHeight(h) { let lo = 0, hi = state.N - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (state.height[m] < h) lo = m + 1; else hi = m; } return state.height[lo] === h ? lo : -1; },
  };
})();

// ================================================================ side panel
function showTab(name) {
  document.querySelectorAll('.side-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $('#feed').hidden = name !== 'feed';
  $('#detail').hidden = name !== 'detail';
}
document.querySelectorAll('.side-tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

const catChip = (k) => `<span class="cat"><i style="background:${CAT[k]?.color || STAR}"></i>${esc(CAT[k]?.label || k)}</span>`;

function renderFeed() {
  const list = state.summary.latest;
  if (!list.length) { $('#feed').innerHTML = '<p class="empty">No early coin has moved since tracking began.</p>'; return; }
  $('#feed').innerHTML = `<ul class="feed">${list.map((m) => {
    const slept = years(m.time - m.first_mined);
    const isNew = m.detected_at && Date.now() / 1000 - m.detected_at < 7 * DAY;
    return `<li tabindex="0" data-h="${m.min_height}">
      <div class="top"><span class="amt">${btc(m.early_value)} BTC</span><span class="when">${fmtDate(m.time)}</span></div>
      <div class="sub">${m.early_count} output${m.early_count > 1 ? 's' : ''} from block ${nf0.format(m.min_height)}, slept ${slept.toFixed(1)} years${m.patoshi_count ? '<span class="badge">Patoshi</span>' : ''}${isNew ? '<span class="badge new">New</span>' : ''}</div>
      <div class="sub">${catChip(m.dest_cat)}${m.dest_label ? `: ${esc(m.dest_label)}` : ''}</div>
    </li>`;
  }).join('')}</ul>`;
  $('#feed').querySelectorAll('li').forEach((li) => {
    const go = () => { const i = sky.indexOfHeight(Number(li.dataset.h)); if (i >= 0) { select(i); sky.flyTo(i); } };
    li.addEventListener('click', go);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

async function select(i) {
  state.selected = i;
  sky.draw();
  showTab('detail');
  const h = state.height[i];
  const el = $('#detail');
  el.innerHTML = `<div class="detail"><h3>Block ${nf0.format(h)}</h3><p class="meta">Loading…</p></div>`;
  try {
    const rows = await (await fetch(`/api/output?height=${h}`)).json();
    el.innerHTML = rows.map((o) => detailHtml(o)).join('');
  } catch (e) {
    el.innerHTML = `<p class="empty">Could not load block ${nf0.format(h)}. Check your connection and click the point again.</p>`;
  }
}

function detailHtml(o) {
  const m = o.move;
  let html = `<div class="detail"><h3>Block ${nf0.format(o.height)}${o.vout ? `, output ${o.vout}` : ''}</h3>
    <p class="meta">Mined ${fmtDate(o.time)}${o.patoshi ? ', <span style="color:var(--gold)">Patoshi pattern</span>' : ''}</p>
    <dl class="kv">
      <dt>Reward</dt><dd>${btc(o.value)} BTC</dd>
      <dt>Address</dt><dd>${o.address ? `<a href="${MEMPOOL}/address/${o.address}" target="_blank" rel="noopener">${o.address}</a>` : 'Non-standard script'}</dd>
      <dt>Coinbase</dt><dd><a href="${MEMPOOL}/tx/${o.txid}" target="_blank" rel="noopener">${o.txid.slice(0, 16)}…</a></dd>
      <dt>Status</dt><dd>${o.spent ? `Moved ${fmtDate(o.spend_time)}, after ${years(o.spend_time - o.time).toFixed(1)} years` : `Never moved, ${years(Date.now() / 1000 - o.time).toFixed(1)} years and counting`}</dd>`;
  if (o.spent) html += `<dt>Spent in</dt><dd><a href="${MEMPOOL}/tx/${o.spend_txid}" target="_blank" rel="noopener">${o.spend_txid.slice(0, 16)}…</a>${o.spend_height ? ` in block ${nf0.format(o.spend_height)}` : ', unconfirmed'}</dd>`;
  html += '</dl>';
  if (m) {
    if (m.early_count > 1) {
      const sib = (o.siblings || []).filter((h) => h !== o.height);
      html += `<p class="siblings">Moved together with ${m.early_count - 1} other early output${m.early_count > 2 ? 's' : ''} (${btc(m.early_value)} BTC in total)${sib.length ? `, e.g. blocks ${sib.slice(0, 6).map((h) => `<a href="#" data-h="${h}">${nf0.format(h)}</a>`).join(', ')}` : ''}.</p>`;
    }
    html += `<p>${catChip(m.dest_cat)}${m.dest_label ? `: <strong>${esc(m.dest_label)}</strong>` : ''}</p>`;
    if (m.trail?.length) {
      html += `<ol class="trail">${m.trail.map((s, n) => {
        const last = n === m.trail.length - 1;
        const col = last ? (CAT[m.dest_cat]?.color || STAR) : '#6f7d99';
        return `<li><i style="background:${col}"></i>
          <div class="t">Hop ${n + 1}${s.time ? `, ${fmtDate(s.time)}` : ', unconfirmed'}: <a href="${MEMPOOL}/tx/${s.txid}" target="_blank" rel="noopener">${s.txid.slice(0, 10)}…</a></div>
          <div class="s">${s.inputs} in, ${s.outputs} out. Largest output ${btc(s.value)} BTC${s.address ? ` to <a href="${MEMPOOL}/address/${s.address}" target="_blank" rel="noopener">${s.address.slice(0, 14)}…</a>` : ''}${s.label ? `, labelled <strong>${esc(s.label)}</strong>` : ''}</div></li>`;
      }).join('')}</ol>`;
    } else if (m.dest_cat === 'pending') {
      html += '<p class="empty">The destination trace for this move is still queued. It runs every few minutes, newest moves first.</p>';
    }
  }
  return html + '</div>';
}
$('#detail').addEventListener('click', (e) => {
  const a = e.target.closest('a[data-h]');
  if (!a) return;
  e.preventDefault();
  const i = sky.indexOfHeight(Number(a.dataset.h));
  if (i >= 0) { select(i); sky.flyTo(i); }
});

// ==================================================================== legend
function renderLegend() {
  const items = [
    ['patoshi-dormant', 'Patoshi, never moved', GOLD],
    ['dormant', 'Never moved', STAR],
    ...STACK.map((k) => [k, CAT[k].label, CAT[k].color]),
  ];
  $('#legend').innerHTML = items.map(([k, l, c]) => `<li><button aria-pressed="${state.isolate === k}" class="${state.isolate && state.isolate !== k ? 'dim' : ''}" data-k="${k}"><i style="background:${c}"></i>${l}</button></li>`).join('');
  $('#legend').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state.isolate = state.isolate === b.dataset.k ? null : b.dataset.k;
    renderLegend(); sky.draw();
  }));
}

// ================================================================== controls
function seg(selector, attr, fn) {
  document.querySelectorAll(`${selector} button[data-${attr}]`).forEach((b) => b.addEventListener('click', () => {
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    fn(b.dataset[attr]);
  }));
}
seg('.controls', 'layout', (v) => sky.setLayout(v));
seg('.controls', 'filter', (v) => { state.filter = v; state.isolate = null; renderLegend(); sky.draw(); });
$('#resetView').addEventListener('click', () => sky.reset());

// full screen: the browser's Fullscreen API where it exists for any element,
// otherwise (iPhone Safari) the section simply covers the whole window
{
  const obs = $('.observatory'), btn = $('#fullView');
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const isFull = () => obs.classList.contains('obs-full');
  function setFull(on) {
    obs.classList.toggle('obs-full', on);
    document.documentElement.classList.toggle('no-scroll', on);
    btn.setAttribute('aria-pressed', String(on));
    $('#fullLabel').textContent = on ? 'Exit full screen' : 'Full screen';
    btn.setAttribute('aria-label', $('#fullLabel').textContent);
    $('#fullIcon').setAttribute('d', on ? 'M6 2v4H2M10 2v4h4M14 10h-4v4M2 10h4v4' : 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4');
  }
  btn.addEventListener('click', () => {
    if (isFull()) {
      if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else setFull(false);
      return;
    }
    setFull(true);
    const req = obs.requestFullscreen || obs.webkitRequestFullscreen;
    try { req?.call(obs)?.catch?.(() => {}); } catch { /* window-filling fallback stays */ }
  });
  const onChange = () => { if (!fsEl() && isFull()) setFull(false); };
  document.addEventListener('fullscreenchange', onChange);
  document.addEventListener('webkitfullscreenchange', onChange);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isFull() && !fsEl()) setFull(false); });
}
$('#asof').addEventListener('click', (e) => {
  const b = e.target.closest('.asof-go'); if (!b) return;
  const i = sky.indexOfHeight(Number(b.dataset.h));
  if (i >= 0) { select(i); sky.flyTo(i); }
});
{
  const sel = $('#since');
  for (let y = new Date().getUTCFullYear(); y >= 2009; y--) sel.add(new Option(String(y), String(y)));
  sel.addEventListener('change', () => {
    state.since = Number(sel.value) || 0;
    $('#sinceBox').classList.toggle('on', !!state.since);
    sky.draw();
  });
}

const timeIn = $('#time');
function setTime(d, fromInput = false) {
  state.asOf = Math.round(d);
  if (!fromInput) timeIn.value = state.asOf;
  $('#timeOut').textContent = state.asOf >= state.today ? 'Today' : dayToDate(state.asOf);
  sky.draw();
}
timeIn.addEventListener('input', () => { stopPlay(); setTime(Number(timeIn.value), true); });
let playing = 0;
function stopPlay() { if (playing) { cancelAnimationFrame(playing); playing = 0; $('#playIcon').setAttribute('d', 'M4 2.5v11l9-5.5z'); } }
$('#play').addEventListener('click', () => {
  if (playing) return stopPlay();
  $('#playIcon').setAttribute('d', 'M4 3h3v10H4zM9 3h3v10H9z');
  let d = state.asOf >= state.today ? 0 : state.asOf;
  let last = performance.now();
  const total = state.today, dur = 26000;
  const step = (now) => {
    // slower through 2009–2011 where most of the action is, faster afterwards
    const rate = d < 1100 ? total / dur * 0.35 : total / dur * 1.6;
    d = Math.min(total, d + (now - last) * rate); last = now;
    setTime(d);
    if (d >= total) return stopPlay();
    playing = requestAnimationFrame(step);
  };
  playing = requestAnimationFrame(step);
});

// ==================================================================== charts
function chartTip(container) {
  let t = container.querySelector('.ctip');
  if (!t) { t = document.createElement('div'); t.className = 'ctip'; t.hidden = true; container.appendChild(t); }
  return {
    show(html, x, y) {
      t.innerHTML = html; t.hidden = false;
      const cw = container.clientWidth;
      t.style.left = Math.min(Math.max(0, x + 14), cw - t.offsetWidth) + 'px';
      t.style.top = Math.max(0, y - t.offsetHeight - 10) + 'px';
    },
    hide() { t.hidden = true; },
  };
}
const niceMax = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };

// ---------------------------------------------------------------- timeline
// Zoomable: drag across the plot to zoom, Reset to go back. Bin size follows the
// visible span (months > 6 years, weeks > 8 months, else days). Optional BTC price
// line on its own right-hand scale, refitted to whatever range is visible.
const TL = { rows: [], price: null, priceOn: false, preset: 'late', view: null, priceLoading: false };
const dayOfUTC = (y, m, d = 1) => Math.floor((Date.UTC(y, m, d) / 1000 - GENESIS) / DAY);
const dayDate = (d) => new Date((GENESIS + d * DAY) * 1000);
const usd = (v) => v >= 1000 ? '$' + nf0.format(v) : v >= 1 ? '$' + v.toFixed(2) : '$' + v.toPrecision(2);
function presetRange(p) {
  const end = state.today + 1;
  if (p === 'all') return [0, end];
  if (p === 'recent') return [end - 730, end];
  return [dayOfUTC(2012, 0), end];
}
async function loadTimeline() {
  const t = await (await fetch('/api/timeline')).json();
  TL.rows = t.rows.sort((a, b) => a[0] - b[0]);
}
async function loadPrice() {
  if (TL.price || TL.priceLoading) return;
  TL.priceLoading = true;
  try { TL.price = (await (await fetch('/api/price')).json()).days; }
  finally { TL.priceLoading = false; }
}
function makeBins(d0, d1) {
  const span = d1 - d0;
  const gran = span > 6 * 365 ? 'month' : span > 240 ? 'week' : 'day';
  const starts = [];
  if (gran === 'month') {
    const s = dayDate(d0); let y = s.getUTCFullYear(), m = s.getUTCMonth();
    for (;;) { const d = dayOfUTC(y, m); if (d >= d1) break; starts.push(d); if (++m === 12) { m = 0; y++; } }
  } else {
    const step = gran === 'week' ? 7 : 1;
    // weeks start on Monday
    let d = d0;
    if (step === 7) { const wd = (dayDate(d0).getUTCDay() + 6) % 7; d = d0 - wd; }
    for (; d < d1; d += step) starts.push(d);
  }
  const bins = starts.map((s, i) => ({ start: s, end: i + 1 < starts.length ? starts[i + 1] : (gran === 'month' ? (() => { const dt = dayDate(s); return dayOfUTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1); })() : s + (gran === 'week' ? 7 : 1)), cats: {}, v: 0, n: 0, p: 0 }));
  return { gran, bins };
}
function binAt(bins, d) {
  let lo = 0, hi = bins.length - 1;
  if (d < bins[0].start || d >= bins[hi].end) return -1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bins[m].start <= d) lo = m; else hi = m - 1; }
  return lo;
}
function priceTicks(lo, hi, log) {
  if (!log) {
    const st = niceStep(hi - lo, 5), out = [];
    for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) out.push(v);
    return out;
  }
  const out = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
    for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v >= lo && v <= hi) out.push(v); }
  }
  // thin out if crowded
  while (out.length > 8) { for (let i = out.length - 2; i > 0; i -= 2) out.splice(i, 1); }
  return out;
}
function niceStep(range, count) {
  const raw = range / count, p = 10 ** Math.floor(Math.log10(raw)), n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

function renderTimeline() {
  const el = $('#timeline');
  if (!TL.view) TL.view = presetRange(TL.preset);
  const [v0, v1] = TL.view;
  const { gran, bins } = makeBins(v0, v1);
  const X0 = bins[0].start, X1 = bins[bins.length - 1].end;
  for (const r of TL.rows) {
    if (r[0] < X0 || r[0] >= X1) continue;
    const b = bins[binAt(bins, r[0])]; if (!b) continue;
    const k = CATS[r[1]]; b.cats[k] = (b.cats[k] || 0) + r[3]; b.v += r[3]; b.n += r[2]; b.p += r[4];
  }
  const narrow = el.clientWidth < 700;
  const priceOn = TL.priceOn && TL.price;
  const cs = getComputedStyle(el);
  const W = Math.max(280, el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), H = narrow ? 320 : 470;
  const ml = narrow ? 42 : 58, mr = priceOn ? (narrow ? 50 : 66) : (narrow ? 6 : 14), mt = 28, mb = 30;
  const iw = W - ml - mr, ih = H - mt - mb;
  const x = (d) => ml + ((d - X0) / (X1 - X0)) * iw;
  const max = niceMax(Math.max(1e8, ...bins.map((b) => b.v)) / 1e8);
  const y = (btcv) => mt + ih - (btcv / max) * ih;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `BTC moved from early coinbase outputs per ${gran}, ${dayToDate(X0)} to ${dayToDate(X1 - 1)}` });
  // y grid + left axis
  for (let t = 0; t <= 4; t++) {
    const v = (max / 4) * t, yy = y(v);
    svg.appendChild(svgEl('line', { x1: ml, x2: W - mr, y1: yy, y2: yy, stroke: t ? '#16233f' : '#34466b' }));
    const tx = svgEl('text', { x: ml - 8, y: yy + 4, 'text-anchor': 'end' }); tx.textContent = nf0.format(v); svg.appendChild(tx);
  }
  const yl = svgEl('text', { x: 0, y: 11, 'text-anchor': 'start' }); yl.textContent = 'BTC moved'; svg.appendChild(yl);
  // x ticks
  const span = X1 - X0;
  const ticks = [];
  const sd = dayDate(X0), ed = dayDate(X1);
  if (span > 3 * 365) {
    const every = span > 12 * 365 ? 2 : 1;
    for (let yv = sd.getUTCFullYear() + (sd.getUTCMonth() || sd.getUTCDate() > 1 ? 1 : 0); yv <= ed.getUTCFullYear(); yv++) if (yv % every === 0) ticks.push([dayOfUTC(yv, 0), String(yv)]);
  } else if (span > 60) {
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const every = span > 540 ? 3 : 1;
    let yv = sd.getUTCFullYear(), m = sd.getUTCMonth() + 1; if (m === 12) { m = 0; yv++; }
    for (;;) { const d = dayOfUTC(yv, m); if (d >= X1) break; if (m % every === 0) ticks.push([d, m === 0 ? String(yv) : MON[m]]); if (++m === 12) { m = 0; yv++; } }
  } else {
    const every = span > 21 ? 7 : span > 10 ? 2 : 1;
    for (let d = X0; d < X1; d++) if ((d - X0) % every === 0) ticks.push([d, dayDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })]);
  }
  let lastTick = -Infinity;
  for (const [d, label] of ticks) {
    const xx = x(d);
    if (xx - lastTick < (narrow ? 40 : 34)) continue; // keep labels from colliding
    lastTick = xx;
    svg.appendChild(svgEl('line', { x1: xx, x2: xx, y1: mt + ih, y2: mt + ih + 5, stroke: '#34466b' }));
    const t = svgEl('text', { x: xx + 3, y: H - 10 }); t.textContent = label; svg.appendChild(t);
  }
  // bars
  const gap = (x(bins[0].end) - x(bins[0].start)) > 5 ? 1.5 : 0.5;
  for (const b of bins) {
    const bx = x(b.start), bw = x(b.end) - bx;
    let acc = 0;
    for (const k of STACK) {
      const v = (b.cats[k] || 0) / 1e8; if (!v) continue;
      const y1 = y(acc + v), y0 = y(acc);
      svg.appendChild(svgEl('rect', { x: bx + gap / 2, y: y1, width: Math.max(0.8, bw - gap), height: Math.max(1, y0 - y1 - (acc ? 1 : 0)), fill: CAT[k].color, rx: bw > 6 ? 1.5 : 0 }));
      acc += v;
    }
    if (b.p) svg.appendChild(svgEl('circle', { cx: bx + bw / 2, cy: y(acc) - 7, r: 3.2, fill: GOLD }));
  }
  // price overlay (own right-hand scale, refitted to the visible window)
  let pScale = null;
  if (priceOn) {
    const pts = TL.price.filter(([d]) => d >= X0 && d < X1);
    if (pts.length > 1) {
      let lo = Infinity, hi = 0;
      for (const [, v] of pts) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const log = hi / lo > 6;
      const pad = log ? 1.25 : (hi - lo) * 0.08 || hi * 0.05;
      const plo = log ? lo / pad : Math.max(0, lo - pad), phi = log ? hi * pad : hi + pad;
      const py = log
        ? (v) => mt + ih - ((Math.log(v) - Math.log(plo)) / (Math.log(phi) - Math.log(plo))) * ih
        : (v) => mt + ih - ((v - plo) / (phi - plo)) * ih;
      pScale = { py, log };
      // thin to ~1 point per pixel
      const stepN = Math.max(1, Math.floor(pts.length / iw));
      let d = '';
      pts.forEach(([day, v], i) => { if (i % stepN && i !== pts.length - 1) return; d += (d ? 'L' : 'M') + x(day + 0.5).toFixed(1) + ',' + py(v).toFixed(1); });
      svg.appendChild(svgEl('path', { d, class: 'price-halo' }));
      svg.appendChild(svgEl('path', { d, class: 'price' }));
      const g = svgEl('g', { class: 'axis-r' });
      for (const v of priceTicks(plo, phi, log)) {
        const yy = py(v);
        if (yy < mt - 2 || yy > mt + ih + 2) continue;
        g.appendChild(svgEl('line', { x1: W - mr, x2: W - mr + 4, y1: yy, y2: yy, stroke: '#9eabc4' }));
        const t = svgEl('text', { x: W - mr + 7, y: yy + 4 }); t.textContent = usd(v); g.appendChild(t);
      }
      const t = svgEl('text', { x: W - mr + 7, y: 11 }); t.textContent = log ? 'USD, log' : 'USD'; g.appendChild(t);
      svg.appendChild(g);
    }
  }
  // interaction layer
  const cursor = svgEl('rect', { x: 0, y: mt, width: 0, height: ih, fill: '#ffffff0f', visibility: 'hidden', 'pointer-events': 'none' });
  svg.insertBefore(cursor, svg.firstChild);
  const brush = svgEl('rect', { class: 'brush', x: 0, y: mt, width: 0, height: ih, visibility: 'hidden', 'pointer-events': 'none' });
  const marker = svgEl('circle', { r: 4, fill: '#f2f5fb', stroke: '#060b19', 'stroke-width': 2, visibility: 'hidden', 'pointer-events': 'none' });
  const plot = svgEl('rect', { class: 'plot', x: ml, y: mt, width: iw, height: ih, fill: 'transparent' });
  svg.appendChild(brush); svg.appendChild(marker); svg.appendChild(plot);

  el.innerHTML = `<ul class="chart-legend">${STACK.map((k) => `<li><i style="background:${CAT[k].color}"></i>${CAT[k].label}</li>`).join('')}<li><i style="background:${GOLD};border-radius:50%"></i>Patoshi coins moved</li>${priceOn ? '<li><i class="line-key"></i>BTC price, right axis</li>' : ''}</ul>`;
  el.appendChild(svg);
  const tip = chartTip(el);
  const toDay = (sx) => X0 + ((sx - ml) / iw) * (X1 - X0);
  const svgX = (e) => { const r = svg.getBoundingClientRect(); return (e.clientX - r.left) * (W / r.width); };
  const priceAt = (day) => { if (!TL.price) return null; let lo = 0, hi = TL.price.length - 1; if (day < TL.price[0][0]) return null; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (TL.price[m][0] <= day) lo = m; else hi = m - 1; } return TL.price[lo][1]; };
  const fmtBin = (b) => gran === 'month'
    ? dayDate(b.start).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : gran === 'week' ? `Week of ${dayToDate(b.start)}` : dayToDate(b.start);

  let drag = null;
  plot.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    plot.setPointerCapture(e.pointerId);
    drag = { x: Math.max(ml, Math.min(ml + iw, svgX(e))) };
    tip.hide();
  });
  const hoverAt = (e) => {
    const sx = Math.max(ml, Math.min(ml + iw, svgX(e)));
    if (drag) {
      const a = Math.min(drag.x, sx), b = Math.max(drag.x, sx);
      brush.setAttribute('x', a); brush.setAttribute('width', b - a); brush.setAttribute('visibility', 'visible');
      tip.show(`<h4>${dayToDate(Math.floor(toDay(a)))} to ${dayToDate(Math.floor(toDay(b)))}</h4><div class="row"><span>Release to zoom in</span></div>`, e.clientX - el.getBoundingClientRect().left, e.clientY - el.getBoundingClientRect().top);
      return;
    }
    const i = binAt(bins, toDay(sx));
    if (i < 0) return;
    const b = bins[i];
    cursor.setAttribute('x', x(b.start)); cursor.setAttribute('width', x(b.end) - x(b.start)); cursor.setAttribute('visibility', 'visible');
    let priceRow = '';
    if (priceOn) {
      const pOpen = priceAt(b.start - 1) ?? priceAt(b.start), pClose = priceAt(b.end - 1);
      if (pClose) {
        const ch = pOpen ? (pClose / pOpen - 1) * 100 : null;
        priceRow = `<div class="row"><span>BTC price at close</span><b>${usd(pClose)}</b></div>${ch !== null ? `<div class="row"><span>Price change in period</span><b>${ch >= 0 ? '+' : ''}${ch.toFixed(1)}%</b></div>` : ''}`;
        if (pScale) { marker.setAttribute('cx', x(Math.min(b.end, X1) - 0.5)); marker.setAttribute('cy', pScale.py(pClose)); marker.setAttribute('visibility', 'visible'); }
      }
    }
    tip.show(`<h4>${fmtBin(b)}</h4>
      ${b.v ? STACK.filter((k) => b.cats[k]).map((k) => `<div class="row"><span class="cat"><i style="background:${CAT[k].color}"></i>${CAT[k].label}</span><b>${btc(b.cats[k])}</b></div>`).join('') : '<div class="row"><span>No early coins moved</span></div>'}
      ${b.v ? `<div class="row"><span>Total, ${nf0.format(b.n)} outputs</span><b>${btc(b.v)} BTC</b></div>` : ''}
      ${b.p ? `<div class="row"><span style="color:${GOLD}">Patoshi outputs</span><b>${b.p}</b></div>` : ''}${priceRow}`,
    e.clientX - el.getBoundingClientRect().left, e.clientY - el.getBoundingClientRect().top);
  };
  plot.addEventListener('pointermove', hoverAt);
  const finish = (e) => {
    if (!drag) return;
    const sx = Math.max(ml, Math.min(ml + iw, svgX(e)));
    const a = Math.min(drag.x, sx), b = Math.max(drag.x, sx);
    drag = null; brush.setAttribute('visibility', 'hidden'); tip.hide();
    if (b - a < 6) { hoverAt(e); return; } // a tap or click, not a drag: show the period
    let d0 = Math.floor(toDay(a)), d1 = Math.ceil(toDay(b));
    if (d1 - d0 < 7) { const c = (d0 + d1) / 2; d0 = Math.floor(c - 3.5); d1 = d0 + 7; }
    zoomTimeline([Math.max(0, d0), Math.min(state.today + 1, d1)]);
  };
  plot.addEventListener('pointerup', finish);
  plot.addEventListener('pointercancel', () => { drag = null; brush.setAttribute('visibility', 'hidden'); });
  plot.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; if (!drag) { tip.hide(); cursor.setAttribute('visibility', 'hidden'); marker.setAttribute('visibility', 'hidden'); } });
  plot.addEventListener('dblclick', () => resetTimeline());

  const total = bins.reduce((s, b) => s + b.v, 0), outs = bins.reduce((s, b) => s + b.n, 0);
  $('#tlFoot').textContent = `${dayToDate(X0)} to ${dayToDate(Math.min(X1, state.today + 1) - 1)}, one bar per ${gran}: ${btc(total)} BTC from ${nf0.format(outs)} early outputs moved.` +
    (priceOn ? ` Price: closing prices from mempool.space (weekly before 2015, daily or finer after)${pScale?.log ? ', log scale' : ''}, rescaled to the visible range.` : '') +
    (TL.priceOn && !TL.price ? ' Loading price…' : '');
}
function zoomTimeline(range) {
  TL.view = range;
  document.querySelectorAll('.tl-controls [data-range]').forEach((b) => b.setAttribute('aria-checked', 'false'));
  $('#tlReset').hidden = false;
  renderTimeline();
}
function resetTimeline() {
  TL.view = presetRange(TL.preset);
  document.querySelectorAll('.tl-controls [data-range]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.range === TL.preset)));
  $('#tlReset').hidden = true;
  renderTimeline();
}
seg('.tl-controls', 'range', (v) => { TL.preset = v; resetTimeline(); });
$('#tlReset').addEventListener('click', resetTimeline);
$('#tlPrice').addEventListener('click', async () => {
  TL.priceOn = !TL.priceOn;
  $('#tlPrice').setAttribute('aria-pressed', String(TL.priceOn));
  renderTimeline();
  if (TL.priceOn && !TL.price) {
    try { await loadPrice(); } catch { $('#tlFoot').textContent = 'The BTC price could not be loaded. Toggle it off and on to try again.'; return; }
    renderTimeline();
  }
});

function renderFlow() {
  const el = $('#flow');
  const rows = state.summary.flows;
  const SRC = { patoshi: ['Patoshi blocks', GOLD], y2009: ['Other 2009 blocks', STAR], y2010: ['2010 blocks', '#7f8fb0'] };
  const ERA = { dormant: 'Never moved', e2011: 'Moved 2009–2011', e2016: 'Moved 2012–2016', e2020: 'Moved 2017–2020', e2021: 'Moved 2021–today' };
  const DST = ['dormant', ...STACK];
  const cols = [Object.keys(SRC), Object.keys(ERA), DST];
  const val = (c, k) => rows.filter((r) => (c === 0 ? r.src : c === 1 ? r.era : r.cat) === k).reduce((s, r) => s + r.v, 0);
  const W = Math.max(520, el.clientWidth), H = 440, nodeW = 10, pad = 14, mt = 6;
  const colX = [0, W * 0.40, W - 170];
  const total = rows.reduce((s, r) => s + r.v, 0);
  const nodes = {};
  cols.forEach((keys, c) => {
    const present = keys.filter((k) => val(c, k) > 0);
    const avail = H - mt * 2 - pad * (present.length - 1);
    let yy = mt;
    for (const k of present) {
      const h = Math.max(2, (val(c, k) / total) * avail);
      nodes[c + ':' + k] = { x: colX[c], y: yy, h, v: val(c, k), out: 0, inn: 0 };
      yy += h + pad;
    }
  });
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Flow of early BTC from origin to the period it moved to its destination' });
  const links = [];
  const agg = (fk, tk) => { const m = new Map(); for (const r of rows) { const key = r[fk] + '|' + r[tk]; m.set(key, (m.get(key) || 0) + r.v); } return m; };
  for (const [key, v] of agg('src', 'era')) { const [a, b] = key.split('|'); links.push({ s: '0:' + a, t: '1:' + b, v, color: SRC[a][1], label: `${SRC[a][0]} → ${ERA[b]}` }); }
  for (const [key, v] of agg('era', 'cat')) { const [a, b] = key.split('|'); links.push({ s: '1:' + a, t: '2:' + b, v, color: b === 'dormant' ? STAR : CAT[b].color, label: `${ERA[a]} → ${CAT[b].label}` }); }
  const tip = chartTip(el);
  const scale = (v) => (v / total) * (H - mt * 2 - pad * 5);
  links.sort((a, b) => (nodes[a.s].y - nodes[b.s].y) || (nodes[a.t].y - nodes[b.t].y));
  for (const l of links) {
    const s = nodes[l.s], t = nodes[l.t]; if (!s || !t) continue;
    const w = Math.max(1, (l.v / s.v) * s.h);
    const wt = Math.max(1, (l.v / t.v) * t.h);
    const y0 = s.y + s.out + w / 2, y1 = t.y + t.inn + wt / 2;
    s.out += w; t.inn += wt;
    const x0 = s.x + nodeW, x1 = t.x, mx = (x0 + x1) / 2;
    const p = svgEl('path', { d: `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}`, stroke: l.color, 'stroke-opacity': 0.32, 'stroke-width': Math.min(w, wt), fill: 'none' });
    p.addEventListener('pointermove', (e) => { p.setAttribute('stroke-opacity', 0.6); const r = el.getBoundingClientRect(); tip.show(`<h4>${esc(l.label)}</h4><div class="row"><span>BTC</span><b>${btc(l.v)}</b></div><div class="row"><span>Share of all early BTC</span><b>${fmtPct(pct(l.v, total))}</b></div>`, e.clientX - r.left, e.clientY - r.top); });
    p.addEventListener('pointerleave', () => { p.setAttribute('stroke-opacity', 0.32); tip.hide(); });
    svg.appendChild(p);
  }
  void scale;
  for (const [id, n] of Object.entries(nodes)) {
    const [c, k] = id.split(':');
    const color = c === '0' ? SRC[k][1] : c === '1' ? '#9eabc4' : (k === 'dormant' ? STAR : CAT[k].color);
    svg.appendChild(svgEl('rect', { x: n.x, y: n.y, width: nodeW, height: n.h, fill: color, rx: 2 }));
    const label = c === '0' ? SRC[k][0] : c === '1' ? ERA[k] : (k === 'dormant' ? 'Still dormant' : CAT[k].label);
    const right = c !== '2';
    const tx = svgEl('text', { x: right ? n.x + nodeW + 6 : n.x + nodeW + 6, y: n.y + n.h / 2 + 4, class: 'lbl' });
    tx.textContent = `${label}  ${btc(n.v)}`;
    if (c === '1') { tx.setAttribute('x', n.x - 6); tx.setAttribute('text-anchor', 'end'); }
    if (n.h > 3 || c !== '1') svg.appendChild(tx);
  }
  el.innerHTML = ''; el.appendChild(svg); chartTip(el);
}

function renderDests() {
  const d = state.summary.destinations;
  if (!d.length) { $('#dests').innerHTML = '<p class="empty">No labelled destination yet. Traces run every five minutes, newest moves first, so named wallets appear here as the queue clears.</p>'; return; }
  const max = Math.max(...d.map((r) => r.v));
  $('#dests').innerHTML = `<table class="dest"><thead><tr><th>Wallet</th><th class="r">BTC</th><th class="r">Outputs</th><th class="r opt">Last</th><th class="barcell opt"><span class="sr">Share</span></th></tr></thead><tbody>
    ${d.map((r) => `<tr><td>${catChip(r.cat).replace(esc(CAT[r.cat]?.label || r.cat), esc(r.label))}</td><td class="r">${btc(r.v)}</td><td class="r">${nf0.format(r.n)}</td><td class="r opt">${new Date(r.last * 1000).getUTCFullYear()}</td><td class="barcell opt"><span style="width:${Math.max(2, (r.v / max) * 100)}%;background:${CAT[r.cat]?.color || STAR}"></span></td></tr>`).join('')}
  </tbody></table>`;
}

function renderDormancy() {
  const el = $('#dormancy');
  const rows = state.summary.dormancy;
  const maxY = Math.max(...rows.map((r) => r.yrs), 17);
  const data = Array.from({ length: maxY + 1 }, (_, i) => rows.find((r) => r.yrs === i) || { yrs: i, n: 0, v: 0 });
  const narrow = el.clientWidth < 520;
  const W = Math.max(280, el.clientWidth), H = narrow ? 220 : 260, ml = 56, mr = 8, mt = 8, mb = 30;
  const iw = W - ml - mr, ih = H - mt - mb;
  // log scale would hide the story, linear with a note on the first bar
  const max = niceMax(Math.max(...data.slice(1).map((d) => d.v)) / 1e8 * 1.1);
  const bw = iw / data.length;
  const y = (b) => mt + ih - Math.min(1, b / max) * ih;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'BTC by years slept before first move' });
  for (let t = 0; t <= 4; t++) {
    const v = (max / 4) * t, yy = y(v);
    svg.appendChild(svgEl('line', { x1: ml, x2: W - mr, y1: yy, y2: yy, stroke: t ? '#16233f' : '#34466b' }));
    const tx = svgEl('text', { x: ml - 8, y: yy + 4, 'text-anchor': 'end' }); tx.textContent = nf0.format(v); svg.appendChild(tx);
  }
  const tip = chartTip(el);
  data.forEach((d, i) => {
    const b = d.v / 1e8, x = ml + i * bw + 2;
    const clipped = b > max;
    const r = svgEl('rect', { x, y: y(b), width: bw - 4, height: Math.max(d.v ? 2 : 0, mt + ih - y(b)), fill: i >= 10 ? GOLD : STAR, 'fill-opacity': i >= 10 ? 0.9 : 0.75, rx: 2 });
    svg.appendChild(r);
    if (clipped) { const t = svgEl('text', { x: x + bw + 2, y: mt + 12, 'text-anchor': 'start', class: 'lbl-strong' }); t.textContent = `${btc(d.v)} ↑`; svg.appendChild(t); }
    const lx = svgEl('text', { x: x + (bw - 4) / 2, y: H - 12, 'text-anchor': 'middle' }); lx.textContent = d.yrs; svg.appendChild(lx);
    const hit = svgEl('rect', { x: ml + i * bw, y: mt, width: bw, height: ih, fill: 'transparent' });
    hit.addEventListener('pointermove', (e) => { const rr = el.getBoundingClientRect(); tip.show(`<h4>Slept ${d.yrs}–${d.yrs + 1} years</h4><div class="row"><span>Outputs</span><b>${nf0.format(d.n)}</b></div><div class="row"><span>BTC</span><b>${btc(d.v)}</b></div>`, e.clientX - rr.left, e.clientY - rr.top); });
    hit.addEventListener('pointerleave', () => tip.hide());
    svg.appendChild(hit);
  });
  const xl = svgEl('text', { x: W - mr, y: H, 'text-anchor': 'end' }); xl.textContent = 'Years between mining and first move'; svg.appendChild(xl);
  el.innerHTML = ''; el.appendChild(svg); chartTip(el);
}

// touch: a tap outside a chart or the map closes any open tooltip
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' || e.target.closest('.chart, .sky')) return;
  document.querySelectorAll('.ctip').forEach((t) => { t.hidden = true; });
  $('#tip').hidden = true;
});

// ====================================================================== boot
function renderAll() {
  renderStatus(); renderHero(); renderRisk(); renderFeed(); renderLegend();
  renderTimeline(); renderFlow(); renderDests(); renderDormancy();
}
let resizeT = 0;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (state.summary) { renderTimeline(); renderFlow(); renderDormancy(); } }, 200); });

async function boot() {
  try {
    await Promise.all([loadSummary(), loadGrid(), loadTimeline()]);
  } catch (e) {
    $('#status').textContent = 'Could not reach the data API. Reload the page to try again.';
    throw e;
  }
  timeIn.max = state.today; timeIn.value = state.today; setTime(state.today);
  renderAll();
  setInterval(async () => {
    const prev = state.summary.generated_at;
    await loadSummary().catch(() => {});
    if (state.summary.generated_at !== prev) {
      const atEnd = state.asOf >= state.today;
      await Promise.all([loadGrid(), loadTimeline()]).catch(() => {});
      if (atEnd) setTime(state.today);
      renderAll();
    } else renderStatus();
  }, 120000);
}
boot();
