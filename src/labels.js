// Address labelling via WalletExplorer.com (free, clusters addresses into named wallets)
// plus a keyword map that turns wallet names into destination categories.

export const CATEGORIES = [
  'dormant',   // 0 never moved
  'exchange',  // 1 known exchange (hot or cold wallet)
  'service',   // 2 other known service (custodian, payment processor, market, gambling)
  'mixer',     // 3 CoinJoin / mixer
  'pool',      // 4 mining pool
  'holding',   // 5 moved, then parked in an unlabelled wallet (still unspent)
  'unknown',   // 6 moved and forwarded further, no known entity within the hop limit
  'pending',   // 7 moved, trace not finished yet
];
export const CAT_INDEX = Object.fromEntries(CATEGORIES.map((c, i) => [c, i]));

const EXCHANGES = [
  'binance', 'huobi', 'htx', 'bitstamp', 'mtgox', 'btc-e', 'wex', 'poloniex', 'kraken', 'bitfinex',
  'bittrex', 'okex', 'okx', 'okcoin', 'coinbase', 'gemini', 'bitpanda', 'bitflyer', 'coincheck',
  'cex.io', 'cexio', 'localbitcoins', 'bitmex', 'hitbtc', 'yobit', 'gate.io', 'gateio', 'kucoin', 'bithumb',
  'upbit', 'bitso', 'luno', 'exmo', 'livecoin', 'bter', 'cryptsy', 'btcchina', 'btcc', 'vircurex',
  'bitcurex', 'mercadobitcoin', 'bitbay', 'bleutrade', 'c-cex', 'anxpro', 'btc38', 'bitvc', 'zaif',
  'korbit', 'coinone', 'bitx', 'btcmarkets', 'independentreserve', 'bitcoin.de', 'bitcoinde',
  'paxful', 'bybit', 'mexc', 'bitget', 'crypto.com', 'deribit', 'bitkub', 'indodax', 'wazirx',
  'cointree', 'coinmate', 'therocktrading', 'campbx', 'tradehill', 'bitcoin-24', 'intersango',
  'bitmarket', 'vaultoro', 'quadrigacx', 'coinfloor', 'bitonic', 'bl3p', 'kraken.com', 'bitstamp.net',
  'nicehash', 'changelly', 'shapeshift', 'abcc', 'lbank', 'coinex', 'bitz', 'zb.com', 'cobinhood',
  'liqui', 'cryptopia', 'bitkonan', 'fybsg', 'fyb-se', 'justcoin', 'btcbox', 'bitcoin.co.id',
  'cavirtex', 'paymium', '796.com', 'mcxnow', 'bitcurex', 'bitcoin-central', 'mtgox', 'bitfloor', 'virwox',
];
const MIXERS = ['coinjoin', 'wasabi', 'samourai', 'whirlpool', 'helix', 'bitcoinfog', 'bitmixer', 'mixer', 'chipmixer', 'joinmarket'];
const POOLS = ['pool', 'slush', 'eligius', 'btcguild', 'deepbit', 'ghash', 'antpool', 'f2pool', 'viabtc', 'bitminter', '50btc', 'kano', 'btcc pool', 'ozcoin'];

export function categorize(label) {
  if (!label) return null;
  const l = label.toLowerCase();
  if (MIXERS.some((k) => l.includes(k))) return 'mixer';
  if (EXCHANGES.some((k) => l.includes(k))) return 'exchange';
  if (POOLS.some((k) => l.includes(k))) return 'pool';
  return 'service';
}

// cache: { get(addr) -> {label, cat} | undefined | null, set(addr, entry) }
export async function lookupAddress(address, cache) {
  if (!address) return null;
  const cached = await cache?.get(address);
  if (cached !== undefined) return cached;
  let entry = null;
  try {
    const res = await fetch(
      `https://www.walletexplorer.com/api/1/address-lookup?address=${encodeURIComponent(address)}&caller=genesis-watch`,
      { headers: { 'user-agent': 'genesis-watch/0.1' } },
    );
    if (res.ok) {
      const j = await res.json();
      if (j.found && j.label) entry = { label: j.label, cat: categorize(j.label), wallet: j.wallet_id };
      else entry = { label: null, cat: null, wallet: j.wallet_id ?? null };
    } else {
      return null; // transient, do not cache
    }
  } catch {
    return null;
  }
  await cache?.set(address, entry);
  return entry;
}
