# weights for the seam counter, and how far they can be believed in this picture: python3 fit2.py out.txt a.jsonl b.jsonl ...
import sys,json,numpy as np; from fit import fit,load,tens,show
from scipy.optimize import minimize
def gains(R,S,M):  # what tells a clear picture from a hopeless one, seen from the best candidate
    k=(S+M).argmax(1); f=np.zeros((len(R),4)); f[:,0]=1
    for i,r in enumerate(R):
        c=r['c'][int(k[i])]; n=c[0]; e=c[2:]; f[i,1]=e[1]/(n-1) if n>1 else 0; f[i,2]=np.log(max(1.5,r['w']/11.8)/10); f[i,3]=n==1
    return f
def nll(g,F,S,M,Y,W):
    t=np.exp(np.clip(F@g,-3,2))[:,None]; s=S*t+M; s=s-s.max(1,keepdims=True); p=np.exp(s); p/=p.sum(1,keepdims=True); return -(W*np.log(p[np.arange(len(Y)),Y]+1e-9)).sum()/W.sum()+.002*(g[1:]**2).sum()
def prob(S,M,F,g): t=np.exp(np.clip(F@g,-3,2))[:,None]; s=S*t+M; p=np.exp(s-s.max(1,keepdims=True)); return p/p.sum(1,keepdims=True)
L=[(f,load(f)) for f in sys.argv[2:]]; R=[r for _,q in L for r in q]; src=np.concatenate([[i]*len(q) for i,(_,q) in enumerate(L)]); X,M,Y=tens(R); keep=Y>=0
W=np.array([(1. if r['el']<34 else .4)*(1. if r['vis']>.85 else .4)*(1. if r['w']>=75 else .4) for r in R]); W*=np.array([1.6 if 'blend' in L[s][0] else 1. for s in src]); sd=X[M==0].std(0)+1e-9; Z=X/sd; ks=[r['k'].split('_')[0]+('' if 'blend' in L[s][0] else '_'+r['k'].split('_')[1]) for r,s in zip(R,src)]; u={k:i for i,k in enumerate(sorted(set(ks)))}; fold=np.array([u[k]%5 for k in ks]); P=np.zeros(M.shape); S0=np.zeros(M.shape)
for k in range(5): tr=(fold!=k)&keep; w=fit(Z[tr],M[tr],Y[tr],W[tr],l2=.01); S0[fold==k]=Z[fold==k]@w
F=gains(R,S0,M)
for k in range(5): tr=(fold!=k)&keep; g=minimize(nll,np.zeros(4),args=(F[tr],S0[tr],M[tr],Y[tr],W[tr]),method='Powell').x; P[fold==k]=prob(S0[fold==k],M[fold==k],F[fold==k],g)
for i,(f,q) in enumerate(L): z=src==i; pr=np.array([[*[c[1] for c in r['c'][:6]],*[0]*(6-len(r['c'][:6]))] for r in q]); show('as it is now, '+f,q,pr,Y[z]); show('new, unseen, '+f,q,P[z],Y[z])
w=fit(Z[keep],M[keep],Y[keep],W[keep],l2=.01); S=Z@w; F=gains(R,S,M); g=minimize(nll,np.zeros(4),args=(F[keep],S[keep],M[keep],Y[keep],W[keep]),method='Powell').x; print('gain',np.round(g,3)); w=w/sd
open(sys.argv[1],'w').write('    '+'\n    '.join(', '.join(f'{v:.4g}' for v in w[i:i+8])+',' for i in range(0,len(w),8))+'\n  gain: ['+', '.join(f'{v:.3g}' for v in g)+'],')
