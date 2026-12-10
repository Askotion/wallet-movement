# Patoshi classification (Sergio Lerner's pattern, strict version).
#
# A block up to height 54,316 is tagged Patoshi when all of these hold:
#   1. nonce pattern: the last byte of the nonce is in 0..9 or 19..58;
#   2. dense line: among the blocks within 20 heights, at least half of the other
#      pattern blocks (and at least 4) sit on the same rising extranonce line;
#   3. pure line: blocks with other nonces barely share that line (at most 0.3 per
#      pattern block on it). Other early miners also hit the nonce range by chance,
#      about one block in five, but their lines carry their other blocks as well;
#   4. monotone: its extranonce lies between the tagged blocks right before and
#      after it (a counter reset between them is allowed);
#   5. not co-spent: it was never spent in one transaction together with an early
#      output that is clearly another miner's (nonce outside the range, or mined
#      after block 54,316).
# Result: about 18,570 blocks up to block 52,973, 99.9% never spent, which matches
# Lerner's published figure.
#
# Usage (from the repo root, after bootstrap.mjs and extranonce.mjs):
#   python3 scripts/patoshi.py data   -> writes data/patoshi.json
import json, sys, collections

d = sys.argv[1] if len(sys.argv) > 1 else 'data'
rows = json.load(open(f'{d}/coinbase.json'))
en = {int(k): v for k, v in json.load(open(f'{d}/extranonce.json')).items() if v is not None}
END, W, SLOPE, SLACK = 54316, 20, 8, 20

nonce = {}
for r in rows:
    nonce[r['height']] = r['nonce']
def cand(h):
    l = nonce.get(h, -1) & 255
    return 0 < h <= END and (l <= 9 or 19 <= l <= 58)

def on_line(h, c):
    g, dv = c - h, en[c] - en[h]
    return (g > 0 and 0 <= dv <= SLOPE * g + SLACK) or (g < 0 and 0 <= -dv <= SLOPE * -g + SLACK)

C = [h for h in range(1, END + 1) if cand(h) and h in en]
S = set()
for h in C:
    okc = okn = nc = 0
    for c in range(max(1, h - W), min(END, h + W) + 1):
        if c == h or c not in en:
            continue
        hit = on_line(h, c)
        if cand(c):
            nc += 1; okc += hit
        elif hit:
            okn += 1
    if okc >= max(4, 0.5 * nc) and okn <= 0.3 * okc:
        S.add(h)

while True:  # rule 4
    L = sorted(S); drop = set()
    for i in range(1, len(L) - 1):
        p, h, n = L[i - 1], L[i], L[i + 1]
        ep, e, enx = en[p], en[h], en[n]
        ok = ep <= e <= enx if enx >= ep else (e >= ep or e <= enx)
        if not ok:
            drop.add(h)
    if not drop:
        break
    S -= drop

by_tx = collections.defaultdict(list)  # rule 5
for r in rows:
    if r.get('spend_txid'):
        by_tx[r['spend_txid']].append(r['height'])
for r in rows:
    h = r['height']
    if h in S and r.get('spend_txid'):
        if any(x > END or not cand(x) for x in by_tx[r['spend_txid']]):
            S.discard(h)

spent = sum(1 for r in rows if r['height'] in S and r.get('spend_txid'))
print('patoshi', len(S), 'last', max(S), 'spent', spent)
json.dump(sorted(S), open(f'{d}/patoshi.json', 'w'))
