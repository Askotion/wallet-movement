// Parses a raw serialized Bitcoin block and returns every input's previous outpoint
// whose txid key is present in `watch` (a Set of 48-bit keys, see txidKey()).

// Key = first 6 bytes of the txid in internal (little-endian) byte order,
// i.e. the last 6 bytes of the displayed hex, read little-endian.
// Accepts the full 64-char txid or just its last 12 hex chars.
export function txidKey(displayHex) {
  let k = 0;
  const end = displayHex.length;
  for (let i = 0; i < 6; i++) {
    const byte = parseInt(displayHex.substr(end - 2 - i * 2, 2), 16);
    k += byte * 2 ** (8 * i);
  }
  return k;
}

function toDisplayHex(buf, off) {
  let s = '';
  for (let i = 31; i >= 0; i--) s += buf[off + i].toString(16).padStart(2, '0');
  return s;
}

export function scanBlock(buf, watch) {
  let p = 80; // header
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const varint = () => {
    const b = buf[p++];
    if (b < 0xfd) return b;
    if (b === 0xfd) { const v = dv.getUint16(p, true); p += 2; return v; }
    if (b === 0xfe) { const v = dv.getUint32(p, true); p += 4; return v; }
    const lo = dv.getUint32(p, true), hi = dv.getUint32(p + 4, true); p += 8;
    return hi * 2 ** 32 + lo;
  };
  const hits = [];
  const nTx = varint();
  let inputs = 0;
  for (let t = 0; t < nTx; t++) {
    p += 4; // version
    let segwit = false;
    if (buf[p] === 0 && buf[p + 1] === 1) { segwit = true; p += 2; }
    const nIn = varint();
    for (let i = 0; i < nIn; i++) {
      const k = buf[p] + buf[p + 1] * 256 + buf[p + 2] * 65536 + buf[p + 3] * 16777216
        + buf[p + 4] * 4294967296 + buf[p + 5] * 1099511627776;
      if (t > 0 && watch.has(k)) {
        hits.push({ txid: toDisplayHex(buf, p), vout: dv.getUint32(p + 32, true) });
      }
      p += 36;
      const sl = varint(); p += sl;
      p += 4; // sequence
      inputs++;
    }
    const nOut = varint();
    for (let o = 0; o < nOut; o++) {
      p += 8;
      const sl = varint(); p += sl;
    }
    if (segwit) {
      for (let i = 0; i < nIn; i++) {
        const items = varint();
        for (let j = 0; j < items; j++) { const l = varint(); p += l; }
      }
    }
    p += 4; // locktime
  }
  return { hits, nTx, inputs, consumed: p, size: buf.length };
}
