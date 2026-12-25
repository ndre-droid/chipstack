# weights for the seam counter from what fitdump.ts wrote: python3 fit.py out.ts a.jsonl b.jsonl ... [--test c.jsonl]
import sys,json,numpy as np
def fit(X,M,Y,W,l2=.02,steps=500):
    w=np.zeros(X.shape[2]); m=np.zeros_like(w); v=np.zeros_like(w); n=W.sum()
    for t in range(1,steps+1):
        s=X@w+M; s-=s.max(1,keepdims=True); p=np.exp(s); p/=p.sum(1,keepdims=True); g=(((p[:,:,None]*X).sum(1)-X[np.arange(len(Y)),Y])*W[:,None]).sum(0)/n+l2*w; m=.9*m+.1*g; v=.99*v+.01*g*g; w-=.05*(m/(1-.9**t))/(np.sqrt(v/(1-.99**t))+1e-8)
    return w
def load(f): return [json.loads(l) for l in open(f)]
def tens(R):
    K=6; D=len(R[0]['c'][0])-2; X=np.zeros((len(R),K,D)); M=np.full((len(R),K),-1e9); Y=np.zeros(len(R),int)
    for i,r in enumerate(R): x=np.array([c[2:] for c in r['c'][:K]],float); X[i,:len(x)]=x-x.mean(0); M[i,:len(x)]=0; q=[k for k,c in enumerate(r['c'][:K]) if c[0]==r['n']]; Y[i]=q[0] if q else -1
    return X,M,Y
def show(name,R,p,Y):
    ok=np.where(Y>=0,p.argmax(1)==Y,False); s=p.max(1); el=np.array([r['el'] for r in R]); n=np.array([r['n'] for r in R]); near=np.array([abs(r['c'][int(k)][0]-r['n'])<=1 for r,k in zip(R,p.argmax(1))])
    print(f'{name}: {len(R)} stacks, {100*ok.mean():.1f} % right, within one {100*near.mean():.1f} %, not even considered {100*(Y<0).mean():.1f} %'); print('   by angle '+'  '.join(f'{a}-{b}: {100*ok[(el>=a)&(el<b)].mean():.1f} ({((el>=a)&(el<b)).sum()})' for a,b in ((0,10),(10,20),(20,32),(32,60)) if ((el>=a)&(el<b)).any())); print('   by height '+'  '.join(f'{a}-{b}: {100*ok[(n>=a)&(n<=b)].mean():.1f}' for a,b in ((1,2),(3,6),(7,12),(13,20),(21,40)) if ((n>=a)&(n<=b)).any())); print('   sure of it: '+'  '.join(f'>={t}: {100*(s>=t).mean():.0f} % of them, {100*ok[s>=t].mean():.1f} % right' for t in (.8,.9,.95,.98,.99)))
if __name__=='__main__':
    A=sys.argv[2:]; T=[]; 
    if '--test' in A: i=A.index('--test'); T=A[i+1:]; A=A[:i]
    L=[(f,load(f)) for f in A]; 
    for f,R in L+[(t,load(t)) for t in T]: X,M,Y=tens(R); p=np.array([[*[c[1] for c in r['c'][:6]],*[0]*(6-len(r['c'][:6]))] for r in R]); show('as it is now, '+f.split('/')[-1],R,p,Y); dt=np.array([r['dt'] for r in R]); db=np.array([r['db'] for r in R]); dw=np.array([r['dw'] for r in R]); print(f'   positions (chips): top {np.median(dt):+.3f} sd {1.483*np.median(abs(dt-np.median(dt))):.3f}, bottom {np.median(db):+.3f} sd {1.483*np.median(abs(db-np.median(db))):.3f}, width {np.median(dw):+.3f} sd {1.483*np.median(abs(dw-np.median(dw))):.3f}')
    R=[r for _,q in L for r in q]; src=np.concatenate([[i]*len(q) for i,(_,q) in enumerate(L)]); X,M,Y=tens(R); keep=Y>=0; W=np.array([1. if r['el']<34 else .35 for r in R]); cnt=np.bincount(src); W*= (len(R)/len(cnt)/cnt)[src]**.5; sd=X[M==0].std(0)+1e-9; Z=X/sd; ks=[r['k'] for r in R]; u=sorted(set(ks)); fold=np.array([u.index(k)%5 for k in ks]); P=np.zeros(M.shape)
    for k in range(5): tr=(fold!=k)&keep; w=fit(Z[tr],M[tr],Y[tr],W[tr]); s=Z[fold==k]@w+M[fold==k]; p=np.exp(s-s.max(1,keepdims=True)); P[fold==k]=p/p.sum(1,keepdims=True)
    for i,(f,_) in enumerate(L): z=src==i; show('new weights, unseen, '+f.split('/')[-1],[r for r,q in zip(R,z) if q],P[z],Y[z])
    w=fit(Z[keep],M[keep],Y[keep],W[keep])/sd
    for t in T: Q=load(t); X,M,Y=tens(Q); s=X@w+M; p=np.exp(s-s.max(1,keepdims=True)); show('new weights, test only, '+t.split('/')[-1],Q,p/p.sum(1,keepdims=True),Y)
    open(sys.argv[1],'w').write('\n'.join('    '+', '.join(f'{v:.4g}' for v in w[i:i+8])+',' for i in range(0,len(w),8)))
