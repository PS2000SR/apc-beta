# kleiner TFLite-Leser (nur flatbuffers-Grundfunktionen)
import struct,sys,collections
import numpy as np
class T:
    def __init__(s,b,o): s.b,s.o=b,o; s.v=o-struct.unpack_from('<i',b,o)[0]; s.n=struct.unpack_from('<H',b,s.v)[0]
    def f(s,i):
        k=4+2*i
        if k>=s.n: return 0
        r=struct.unpack_from('<H',s.b,s.v+k)[0]; return s.o+r if r else 0
    def sc(s,i,fmt,d=0):
        p=s.f(i); return struct.unpack_from('<'+fmt,s.b,p)[0] if p else d
    def ind(s,p): return p+struct.unpack_from('<I',s.b,p)[0]
    def tb(s,i): p=s.f(i); return T(s.b,s.ind(p)) if p else None
    def vec(s,i):
        p=s.f(i)
        if not p: return (0,0)
        p=s.ind(p); return struct.unpack_from('<I',s.b,p)[0],p+4
    def ints(s,i): n,p=s.vec(i); return list(struct.unpack_from('<%di'%n,s.b,p))
    def tabs(s,i): n,p=s.vec(i); return [T(s.b,s.ind(p+4*j)) for j in range(n)]
    def st(s,i): n,p=s.vec(i); return s.b[p:p+n].decode()
def load(fn):
    b=open(fn,'rb').read(); m=T(b,struct.unpack_from('<I',b,0)[0])
    codes=[max(c.sc(0,'b'),c.sc(3,'i')) for c in m.tabs(1)]
    bufs=m.tabs(4); g=m.tabs(2)[0]
    ts=[]
    for t in g.tabs(0):
        n,p=bufs[t.sc(2,'I')].vec(0); ts.append(dict(shape=t.ints(0),type=t.sc(1,'b'),name=t.st(3),data=b[p:p+n] if n else None,sparse=t.tb(6)))
    ops=[dict(code=codes[o.sc(0,'I')],inp=o.ints(1),out=o.ints(2),opt=o.tb(4)) for o in g.tabs(3)]
    return ts,ops,g.ints(1),g.ints(2)
if __name__=='__main__':
    for fn in sys.argv[1:]:
        ts,ops,i,o=load(fn); print(fn,[(ts[x]['name'],ts[x]['shape'],ts[x]['type']) for x in i+o]); print(len(ops),collections.Counter(x['code'] for x in ops)); print('types',collections.Counter((t['type'],t['data'] is not None,t['sparse'] is not None) for t in ts))
        mac=0
        for x in ops:
            if x['code'] in(3,4):
                w=ts[x['inp'][1]]['shape'];s=ts[x['out'][0]]['shape']; mac+= s[1]*s[2]*w[1]*w[2]*w[3]*(w[0] if x['code']==3 else 1)
        print('MMAC',mac/1e6)
