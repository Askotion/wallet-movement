# Refines the Patoshi tag: nonce-LSB candidates that sit on a 'pure' extranonce chain
# (no non-candidate blocks of other miners interleaved on the same line).
# Usage (from the data dir): python3 patoshi.py 0.5 10  -> writes data/patoshi.json
import json,bisect,sys
s=json.load(open('data/bootstrap-state.json')); b=s['blocks']
en={int(k):v for k,v in json.load(open('data/extranonce.json')).items()}
def cand(h):
    l=b[str(h)]['nonce']&255; return 0<h<=54316 and (l<=9 or 19<=l<=58)
C=[h for h in range(1,54317) if cand(h) and en.get(h) is not None]
NC=[h for h in range(1,54317) if not cand(h) and en.get(h) is not None]
slope=40
chains=[]
for h in C:
    e=en[h]; best=None;bd=None
    for ch in chains:
        lh,le,m=ch
        if h-lh>300: continue
        d=e-le
        if 0<=d<=slope*(h-lh)+30 and (bd is None or d<bd): best,bd=ch,d
    if best: best[0]=h;best[1]=e;best[2].append(h)
    else: chains.append([h,e,[h]])
P=set(); stats=[]
for c in chains:
    m=c[2]
    if len(m)<5: continue
    fits=0
    i0=bisect.bisect_left(NC,m[0]); i1=bisect.bisect_right(NC,m[-1])
    for h in NC[i0:i1]:
        j=bisect.bisect_left(m,h)
        h1,h2=m[j-1],m[j]
        if en[h1]<en[h]<en[h2]: fits+=1
    r=fits/len(m)
    stats.append((len(m),r))
    if r<float(sys.argv[1]) and len(m)>=int(sys.argv[2]): P.update(m)
print('patoshi',len(P),'last',max(P))
big=sorted(stats,reverse=True)[:25]; print(big)
json.dump(sorted(P),open('data/patoshi.json','w'))
