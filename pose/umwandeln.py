from tfl import *
import json,struct
def dens(t):
    a=np.frombuffer(t['data'],{0:'f4',1:'f2',2:'i4'}[t['type']]); s=t['sparse']
    if not s: return a.reshape(t['shape']).astype('f4')
    order=s.ints(0); bm=s.ints(1); dm=s.tabs(2); nd=len(t['shape'])
    def arr(d,ti,vi):
        ty=d.sc(ti,'B'); v=d.tb(vi); 
        if ty==1: return v.ints(0)
        n,p=v.vec(0); return list(np.frombuffer(v.b,{2:'u2',3:'u1'}[ty],n,p))
    D=[(0,d.sc(1,'i')) if d.sc(0,'b')==0 else (1,arr(d,2,3),arr(d,4,5)) for d in dm]
    out=np.zeros(t['shape'],'f4'); bs=[1]*nd
    for i,b in enumerate(bm): bs[b]=D[nd+i][1] if D[nd+i][0]==0 else None
    idx=[0]*len(order); k=[0]
    def rec(l,prev):
        if l==len(order):
            full=[0]*nd
            for q,o in enumerate(order):
                if o<nd: full[o]+=idx[q]*bs[o]
                else: full[bm[o-nd]]+=idx[q]
            out[tuple(full)]=a[prev]; return
        d=D[l]
        if d[0]==0:
            for i in range(d[1]): idx[l]=i; rec(l+1,prev*d[1]+i)
        else:
            for i in range(d[1][prev],d[1][prev+1]): idx[l]=int(d[2][i]); rec(l+1,i)
    rec(0,0); return out
def convert(fn,outs,dst,sparse):
    ts,ops,inp,_=load(fn); prod={x:k for k,p in enumerate(ops) for x in p['out']}
    const={}; 
    def c(t):
        if t in const: return const[t]
        if ts[t]['data']: r=dens(ts[t])
        elif t in prod and ops[prod[t]]['code'] in(6,124): r=c(ops[prod[t]]['inp'][0])
        else: r=None
        const[t]=r; return r
    need=set();st=list(outs)
    while st:
        t=st.pop()
        if t in prod and prod[t] not in need and c(t) is None: need.add(prod[t]); st+=[x for x in ops[prod[t]]['inp'] if x>=0]
    W=[];wo=[0]
    def put(a): o=wo[0]; a=np.ascontiguousarray(a,'f4').ravel(); W.append(a); wo[0]+=a.size; return o
    al={}
    def root(t):
        while t in al: t=al[t]
        return t
    P=[]
    for k in sorted(need):
        x=ops[k]; code=x['code'];p=x['opt'];o=x['out'][0]
        if code in(6,124): continue
        i=x['inp'][0]; I=ts[i]['shape'];O=ts[o]['shape']
        if code in(22,14): al[o]=i; continue
        if code in(3,4):
            w=c(x['inp'][1]); b=c(x['inp'][2]).ravel(); same=p.sc(0,'b')==0; sw,sh=p.sc(1,'i'),p.sc(2,'i'); act=p.sc(3 if code==3 else 4,'b'); kh,kw=w.shape[1:3]
            pt=max((O[1]-1)*sh+kh-I[1],0)//2 if same else 0; pl=max((O[2]-1)*sw+kw-I[2],0)//2 if same else 0
            if code==3:
                oc=O[3];pad=-oc%8; w2=np.concatenate([w,np.zeros((pad,)+w.shape[1:],'f4')]).reshape(-1,8,kh*kw*I[3]).transpose(0,2,1); b=np.concatenate([b,np.zeros(pad,'f4')])
            else: w2=w[0]; assert w.shape[3]==I[3]==O[3]; b=np.concatenate([b,np.zeros(-len(b)%4,'f4')])
            P.append([1 if code==3 else 2,('t',i),('t',o),*I[1:],*O[1:],kh,kw,sh,sw,pt,pl,act,put(w2),put(b)])
        elif code==0: P.append([3,('t',i),('t',x['inp'][1]),('t',o),int(np.prod(O)),p.sc(0,'b') if p else 0])
        elif code==34:
            q=np.frombuffer(ts[x['inp'][1]]['data'],'i4').reshape(-1,2); P.append([4,('t',i),('t',o),*I[1:],*O[1:],int(q[1,0]),int(q[2,0])])
        elif code==23: P.append([5,('t',i),('t',o),*I[1:],*O[1:3]])
        elif code==17: P.append([6,('t',i),('t',o),*I[1:],*O[1:3]])
        elif code==5: P.append([7,('t',i),('t',o),*I[1:],p.sc(0,'i')])
        elif code==2:
            off=0
            for q in x['inp']: n=int(np.prod(ts[q]['shape'])); P.append([8,('t',q),('t',o),off,n]); off+=n
        elif code==14: al[o]=i   # Sigmoid rechnet die App
        else: raise Exception(code)
    life={}
    for k,q in enumerate(P):
        for v in q:
            if isinstance(v,tuple): r=root(v[1]); a=life.setdefault(r,[k,k]); a[1]=k
    life[inp[0]][0]=0
    for o in outs: life[root(o)][1]=len(P)
    pl=[];off={};arena=0
    for r,(a,b) in sorted(life.items(),key=lambda z:-np.prod(ts[z[0]]['shape'])):
        n=(int(np.prod(ts[r]['shape']))+8+3)//4*4; o=0
        for (o2,n2,a2,b2) in sorted(pl):
            if a2<=b and a<=b2:
                if o+n<=o2: break
                o=max(o,o2+n2)
        pl.append((o,n,a,b)); off[r]=o; arena=max(arena,o+n)
    prog=[]
    for q in P: v=[off[root(z[1])] if isinstance(z,tuple) else int(z) for z in q]; prog+=[len(v)]+v
    prog.append(0)
    a=np.concatenate(W); h=a.astype('<f2'); 
    H=json.dumps(dict(n=int(a.size),arena=arena,prog=prog,input=off[inp[0]],size=ts[inp[0]]['shape'][1],out=[[off[root(o)],int(np.prod(ts[o]['shape']))] for o in outs],sparse=sparse)).encode(); H+=b' '*(-len(H)%4)
    body=(np.packbits(h!=0,bitorder='little').tobytes()+h[h!=0].tobytes()) if sparse else h.tobytes()
    open(dst,'wb').write(struct.pack('<I',len(H))+H+body); print(dst,len(P),'arena',arena*4/1e6,'params',a.size/1e6,'bytes',4+len(H)+len(body)); return a
def nm(fn,names):
    ts,ops,i,o=load(fn); return [next(x for x in o if ts[x]['name']==n) for n in names]
if __name__=='__main__':
    # Präsenz: Logit direkt (Modell-Ausgabe Identity_1 ist evtl. Sigmoid)
    ts,ops,i,o=load('pose_landmark_full.tflite'); prod={x:p for p in ops for x in p['out']}
    q=nm('pose_landmark_full.tflite',['Identity','Identity_1','Identity_3']); print(prod[q[1]]['code'])
    if prod[q[1]]['code']==14: q[1]=prod[q[1]]['inp'][0]
    convert('pose_landmark_full.tflite',q,'punkte.bin',0)
    convert('pose_detection.tflite',nm('pose_detection.tflite',['Identity','Identity_1']),'person.bin',1)
