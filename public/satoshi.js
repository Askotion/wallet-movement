// The "Has Satoshi moved?" answer and FAQ text. Shared by the Worker (rendered
// into the HTML for search engines and link previews) and the browser (kept
// live). Pure functions of the /api/summary payload, no DOM.

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const btc = (sats) => nf0.format(Math.round(sats / 1e8));
const pctFmt = (x) => (x >= 99 && x < 100 ? Math.min(99.9, x).toFixed(1) : x.toFixed(x < 10 ? 1 : 0)) + '%';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDate = (t) => { const d = new Date(t * 1000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function ago(t, now) {
  const s = Math.max(0, now - t);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} minutes ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} hours ago`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} days ago`;
  if (s < 86400 * 730) return `${Math.round(s / (86400 * 30.44))} months ago`;
  return `${Math.floor(s / (86400 * 365.25))} years ago`;
}

const DEST = {
  exchange: 'an exchange', service: 'a service or custodian', mixer: 'a mixer or CoinJoin', pool: 'a mining pool',
  holding: 'a new wallet, where they are still parked', unknown: 'wallets no one has identified', pending: 'a destination that is still being traced',
};
const txLink = (txid, text) => `<a href="https://mempool.space/tx/${esc(txid)}" rel="nofollow noopener" target="_blank">${text}</a>`;

// Thresholds for the headline verdict: a real awakening of the stash would move
// many Patoshi rewards at once, not the odd single 50 BTC block.
const YES_BTC_30D = 1000;

export function satoshiAnswer(s) {
  const t = s.totals, now = s.generated_at || Math.floor(Date.now() / 1000);
  const d30 = s.risk?.windows?.d30 || { p: 0 };
  const moved30Btc = (d30.p || 0) * 50;
  const dormPct = t.pv ? (t.pdv / t.pv) * 100 : 0;
  const last = (s.patoshi_moves || [])[0];
  const yes = moved30Btc >= YES_BTC_30D;
  const recent = last && now - last.spend_time < 30 * 86400;

  const verdict = yes ? 'Yes.' : 'No.';
  const state = yes ? 'yes' : recent ? 'watch' : 'no';
  const sub = yes
    ? `${nf0.format(d30.p)} block rewards attributed to Satoshi moved in the last 30 days, ${nf0.format(moved30Btc)} BTC in total. ${pctFmt(dormPct)} of the stash is still untouched.`
    : `${pctFmt(dormPct)} of the ${btc(t.pv)} BTC mined in blocks attributed to Satoshi Nakamoto has never moved. Checked against every new Bitcoin block, every five minutes.`;

  let lastHtml = '', lastText = '';
  if (last) {
    const what = `${btc(last.value)} BTC from block ${nf0.format(last.height)}, mined ${longDate(last.time)}`;
    lastText = `The latest coin with Satoshi's mining pattern moved on ${longDate(last.spend_time)}: ${what}.`;
    lastHtml = `Latest move of a coin with Satoshi's mining pattern: <b>${longDate(last.spend_time)}</b>, ${ago(last.spend_time, now)}. ${txLink(last.spend_txid, esc(what))}.`;
    if (recent && !yes) lastHtml += ' Single 50&nbsp;BTC moves like this happen now and then. The pattern is strong evidence, not proof, that a block was Satoshi\'s.';
  }
  const description = yes
    ? `Yes: ${nf0.format(moved30Btc)} BTC from blocks attributed to Satoshi Nakamoto moved in the last 30 days. Live tracker of every coin mined in 2009 and 2010.`
    : `No. ${pctFmt(dormPct)} of the ${btc(t.pv)} BTC in blocks attributed to Satoshi Nakamoto has never moved. Live tracker of every coin mined in 2009 and 2010, checked every 5 minutes.`;
  return { verdict, state, sub, lastHtml, lastText, description, dormPct };
}

// hero line under the answer
export function heroText(s) {
  const t = s.totals, dormPct = t.v ? (t.dv / t.v) * 100 : 0;
  return {
    headline: `<span class="num">${btc(t.dv)}&nbsp;BTC</span> mined in 2009 and 2010 have never moved.`,
    lede: `That is ${pctFmt(dormPct)} of the ${btc(t.v)} BTC created in Bitcoin's first two years, sitting in ${nf0.format(t.dn)} untouched block rewards. Of the coins carrying the Patoshi pattern, attributed to Satoshi, <strong>${pctFmt(t.pv ? (t.pdv / t.pv) * 100 : 0)} are still where they were mined</strong>.`,
  };
}

export function satoshiFaq(s) {
  const t = s.totals, a = satoshiAnswer(s);
  const pm = s.patoshi_moves || [];
  const movedP = t.pn - t.pdn;
  const since2012 = t.p_moved_2012 ?? null;
  const prior = pm.slice(1, 4).map((m) => `${longDate(m.spend_time)} (block ${nf0.format(m.height)})`);
  const faq = [
    {
      q: 'Has Satoshi Nakamoto moved any bitcoin?',
      a: `${a.verdict === 'Yes.' ? 'Yes.' : 'Not the stash.'} ${a.sub} ${a.lastText}`,
    },
    {
      q: 'How many bitcoin does Satoshi own?',
      a: `Nobody knows for certain, because Satoshi never said. Sergio Lerner's analysis of the "Patoshi" mining pattern puts the figure at about 22,000 blocks, roughly 1.1 million BTC. This tracker uses a stricter rule and tags ${nf0.format(t.pn)} blocks, ${btc(t.pv)} BTC, so it errs on the low side. Of those, ${btc(t.pdv)} BTC have never moved.`,
    },
    s.patoshi_moves && {
      q: 'When did Satoshi\'s coins last move?',
      a: pm.length
        ? `${a.lastText}${prior.length ? ` Earlier moves of coins with the same pattern: ${prior.join(', ')}.` : ''} In total ${nf0.format(movedP)} of ${nf0.format(t.pn)} pattern blocks have moved since 2009${since2012 != null ? `, ${nf0.format(since2012)} of them after 2011` : ''}. The only transaction widely accepted as sent by Satoshi is the 10 BTC payment to Hal Finney on 12 January 2009, in block 170.`
        : 'No coin with the Patoshi pattern has been seen moving.',
    },
    {
      q: 'What are Patoshi coins?',
      a: 'Patoshi is the name researcher Sergio Lerner gave to one dominant miner of Bitcoin\'s first year, recognisable from how it set the nonce and extranonce fields of its blocks. That miner was active from the genesis block until mid-2010 and spent almost none of its rewards, so it is widely believed to be Satoshi. Coins mined that way are called Patoshi coins.',
    },
    {
      q: 'How would we know if Satoshi moved coins?',
      a: 'Within minutes. Every five minutes this site reads each new Bitcoin block in full and checks every input against the roughly 33,000 block rewards from 2009 and 2010 that have never been spent. A move shows up here, with its destination traced for up to three transactions, shortly after it is mined.',
    },
    {
      q: 'What would happen if Satoshi\'s coins moved?',
      a: 'No one can say for sure. Moving coins is not the same as selling them, but traders watch these wallets closely, because the stash is worth tens of billions of dollars and a large move could signal selling or reveal who controls the keys. The awakening risk meter on this page scores how unusual current movement of early coins is. Nothing here is financial advice.',
    },
    {
      q: 'Can the genesis block reward be spent?',
      a: 'No. The 50 BTC reward of block 0, the genesis block, was never added to the set of spendable coins, so it can never move. Every other reward on this page could be spent by whoever holds its key.',
    },
  ].filter(Boolean);
  return faq;
}

export function faqHtml(faq) {
  return faq.map((f) => `<div class="qa"><h3>${esc(f.q)}</h3><p>${esc(f.a)}</p></div>`).join('');
}

export function jsonLd(s, origin) {
  const a = satoshiAnswer(s), faq = satoshiFaq(s);
  const modified = new Date((s.generated_at || 0) * 1000).toISOString();
  const graph = [
    { '@type': 'WebSite', '@id': `${origin}/#site`, url: `${origin}/`, name: 'Has Satoshi Moved?', inLanguage: 'en' },
    {
      '@type': 'WebPage', '@id': `${origin}/#page`, url: `${origin}/`, name: 'Has Satoshi Moved? Live tracker of Satoshi Nakamoto\'s bitcoin',
      description: a.description, isPartOf: { '@id': `${origin}/#site` }, dateModified: modified, inLanguage: 'en',
      primaryImageOfPage: { '@type': 'ImageObject', url: `${origin}/og.jpg`, width: 1200, height: 630 },
    },
    {
      '@type': 'FAQPage', '@id': `${origin}/#faq`,
      mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
    {
      '@type': 'Dataset', '@id': `${origin}/#data`, name: 'Coinbase outputs of Bitcoin blocks 0 to 100,409 and their movements',
      description: 'Every block reward mined in 2009 and 2010, whether it has moved, when, and where it went, with Patoshi attribution.',
      url: `${origin}/`, dateModified: modified, isAccessibleForFree: true,
      creator: { '@type': 'Organization', name: 'Has Satoshi Moved?', url: `${origin}/` },
      distribution: [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${origin}/api/summary` }],
    },
  ];
  // keep "</script>" out of the inline JSON
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}
