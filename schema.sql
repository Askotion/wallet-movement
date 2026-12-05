-- Every coinbase output mined in 2009 + 2010
CREATE TABLE IF NOT EXISTS outputs (
  id            INTEGER PRIMARY KEY,
  height        INTEGER NOT NULL,
  time          INTEGER NOT NULL,
  txid          TEXT    NOT NULL,
  vout          INTEGER NOT NULL,
  value         INTEGER NOT NULL,          -- satoshis
  type          TEXT,
  address       TEXT,
  patoshi       INTEGER NOT NULL DEFAULT 0,
  spent         INTEGER NOT NULL DEFAULT 0,
  spend_txid    TEXT,
  spend_height  INTEGER,
  spend_time    INTEGER,
  checked_at    INTEGER NOT NULL DEFAULT 0  -- last outspend verification (unix)
);
CREATE UNIQUE INDEX IF NOT EXISTS outputs_outpoint ON outputs(height, txid, vout);
CREATE INDEX IF NOT EXISTS outputs_txid ON outputs(txid, vout);
CREATE INDEX IF NOT EXISTS outputs_spend ON outputs(spend_txid);
CREATE INDEX IF NOT EXISTS outputs_check ON outputs(spent, checked_at);

-- One row per transaction that spent one or more early coinbase outputs
CREATE TABLE IF NOT EXISTS moves (
  spend_txid    TEXT PRIMARY KEY,
  height        INTEGER,
  time          INTEGER,
  early_count   INTEGER NOT NULL,
  early_value   INTEGER NOT NULL,
  patoshi_count INTEGER NOT NULL DEFAULT 0,
  first_mined   INTEGER,                    -- earliest mined time among its inputs
  min_height    INTEGER,
  dest_cat      TEXT NOT NULL DEFAULT 'pending',
  dest_label    TEXT,
  dest_address  TEXT,
  hops          INTEGER,
  trail         TEXT,                       -- JSON
  traced_at     INTEGER NOT NULL DEFAULT 0,
  detected_at   INTEGER                     -- when the live scanner saw it (null = bootstrap)
);
CREATE INDEX IF NOT EXISTS moves_time ON moves(time);
CREATE INDEX IF NOT EXISTS moves_trace ON moves(traced_at, time);

CREATE TABLE IF NOT EXISTS labels (
  address    TEXT PRIMARY KEY,
  label      TEXT,
  cat        TEXT,
  wallet     TEXT,
  checked_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
