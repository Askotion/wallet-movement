# Genesis Watch

Tracks every coinbase output mined in Bitcoin's first two years (block 0 to 100,409, i.e. all of 2009 and 2010):
which are still dormant, which moved, when, and where the coins went. Runs as a single Cloudflare Worker
(static front end + API + cron) with D1 as the database and KV as a render cache.

## How it works

| Part | What it does |
|---|---|
| `scripts/bootstrap.mjs` | One-time: collects all early coinbase outputs and their spend status from public Esplora APIs |
| `scripts/trace-local.mjs` | Optional: pre-computes destination traces for moves (newest first) |
| `scripts/build-seed.mjs` | Turns the bootstrap data into SQL files for D1 |
| `src/worker.js` | API (`/api/summary`, `/api/grid`, `/api/output`, `/api/moves`, `/api/status`) and the cron job |
| `src/blockscan.js` | Parses each new raw block and matches inputs against the unspent early outputs |
| `src/trace.js` | Follows moved coins up to 3 hops until a WalletExplorer-labelled entity is reached |
| `src/risk.js` | Awakening risk score (0 to 100) from recent movement vs. the trailing year |
| `public/` | Front end: canvas sky map, time replay, charts |

The cron (every 5 minutes) does three things: scan new blocks, re-verify a slice of unspent outputs, trace pending moves.

## APIs used (all free, no key)

- mempool.space / blockstream.info Esplora REST API: blocks, transactions, outspends
- WalletExplorer.com `address-lookup`: wallet labels (exchanges, services, mixers, pools)

## Deploy

```bash
npm install
npx wrangler d1 create genesis-watch        # put the id into wrangler.jsonc
npx wrangler kv namespace create CACHE      # put the id into wrangler.jsonc
npx wrangler d1 execute genesis-watch --remote --file schema.sql
npm run bootstrap                           # writes data/coinbase.json (about 30 min)
node scripts/extranonce.mjs data && (cd data && python3 ../scripts/patoshi.py 0.5 10)   # refined Patoshi tags
node scripts/trace-local.mjs data           # optional: pre-trace moves since 2012
node scripts/build-seed.mjs data <current tip height>
node scripts/d1-load.mjs <account id> <database id> data/seed/*.sql
npx wrangler deploy                         # runs scripts/embed.mjs first
npx wrangler secret put ADMIN_KEY           # optional: enables POST-free /api/admin/run with header x-admin-key
```

The front end is embedded into the Worker at build time (`src/static.gen.js`), so no Workers Assets upload is needed.
