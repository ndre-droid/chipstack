"""Fits the weights in src/lib/seamEye.ts.      pip install numpy opencv-python

usage: python3 train.py <folder>...     folders written by "scene.py side" (<seed>.png, truth_*.json)
Every photo is used four times: as rendered, and three times the way a phone at a poker table
would see it. The positions get the mistakes that Claude's answers have. Prints how often
photos it has NOT learned from are counted right, and the block for seamEye.ts.
Real photos can be added as soon as there are some: same names, same truth file.
"""
import sys, glob, json, collections
import cv2, numpy as np
from multiprocessing import Pool
from eye import photo, NAMES

FOCAL=1878.   # of the pictures scene.py renders, in pixels (26 mm, 2600 wide)

def photos(folders):
    """file -> [(chips from the bottom to the top, where the stack stands)]"""
    out=collections.OrderedDict()
    for d in folders:
        for f in sorted(glob.glob(f'{d}/truth_*.json')):
            for k,v in json.load(open(f)).items():
                if 'at' in v: out[f'{d}/{k}.png']=list(zip(v['stacks'],v['at']))
    return out
def worse(im,rng,much=1.):
    """what a phone at a poker table does to a picture"""
    f=im.astype(np.float32); f*=rng.uniform(.55,1.25); f*=np.array([rng.uniform(.8,1.1),1,rng.uniform(.9,1.2)],np.float32)
    if rng.random()<.7:
        k=int(rng.integers(1,2+int(7*much))); K=np.zeros((k,k),np.float32); cv2.line(K,(0,int(rng.integers(0,k))),(k-1,int(rng.integers(0,k))),1); K/=K.sum(); f=cv2.filter2D(f,-1,K)
    f=cv2.GaussianBlur(f,(0,0),rng.uniform(.4,.4+1.6*much)); n=rng.uniform(1,1+8*much); f+=rng.normal(0,n,f.shape).astype(np.float32); f+=cv2.GaussianBlur(rng.normal(0,1,f.shape).astype(np.float32),(0,0),1.2)*n
    ok,b=cv2.imencode('.jpg',np.clip(f,0,255).astype(np.uint8),[cv2.IMWRITE_JPEG_QUALITY,int(rng.integers(55,95))]); return cv2.imdecode(b,1)
def jitter(a,st,rng,ratio=1.):
    """what Claude's answer looks like, from 40 stacks measured blind on 24 Dec 2026: top .15 too low, sd .30; bottom .13 too high, sd .12; width sd 1.5 %"""
    n=len(st); h=abs(a['bottom'][1]-a['top'][1])/n; o=dict(a); t=rng.normal(.10,.2) if rng.random()<.85 else rng.uniform(.4,.85); b=rng.normal(-.13,.13); w=rng.normal(1,.016)
    o['top']=[a['top'][0]+rng.normal(0,.03)*a['width'],a['top'][1]+t*h]; o['bottom']=[a['bottom'][0]+rng.normal(0,.03)*a['width'],a['bottom'][1]+b*h]; o['width']=a['width']*w*ratio
    o['n']=max(1,int(round((n-t+b)*rng.normal(1,.03)+rng.normal(.1,.3)))) if n>6 else (n if rng.random()<.85 else max(1,n+(1 if rng.random()<.25 else -1))); o['runs']=1+sum(a!=b for a,b in zip(st[:-1],st[1:])); return o

def look(a):
    f,stacks,seed=a; rng=np.random.default_rng(seed); im=cv2.imread(f)
    if im is None: return []
    if seed%4: im=worse(im,rng,[.4,.7,1.][seed%3])
    ratio=rng.normal(1,.03)   # real chips are not exactly 39 x 3.3 mm
    out,_=photo(im,[jitter(at,st,rng,ratio) for st,at in stacks],FOCAL)
    return [(f,len(st),[(c[0],np.r_[c[1],c[2]]) for c in found]) for (st,_),(found,_) in zip(stacks,out)]

def fit(X,M,Y,l2=.02,steps=400):
    """softmax over the candidates of a stack, linear in the evidence (Adam)"""
    w=np.zeros(X.shape[2]); m=np.zeros_like(w); v=np.zeros_like(w); n=len(Y)
    for t in range(1,steps+1):
        s=X@w+M; s-=s.max(1,keepdims=True); p=np.exp(s); p/=p.sum(1,keepdims=True)
        g=((p[:,:,None]*X).sum(1)-X[np.arange(n),Y]).mean(0)+l2*w; m=.9*m+.1*g; v=.99*v+.01*g*g
        w-=.05*(m/(1-.9**t))/(np.sqrt(v/(1-.99**t))+1e-8)
    return w

if __name__=='__main__':
    P=photos(sys.argv[1:]); jobs=[(f,s,1000*q+j) for q in range(4) for j,(f,s) in enumerate(P.items())]
    with Pool() as pool: R=[r for q in pool.imap(look,jobs,chunksize=2) for r in q]
    R=[r for r in R if any(n==r[1] for n,_ in r[2])]; K=max(len(r[2]) for r in R); D=1+len(NAMES)
    X=np.zeros((len(R),K,D)); M=np.full((len(R),K),-1e9); Y=np.zeros(len(R),int)
    for i,(_,n,c) in enumerate(R): x=np.array([v for _,v in c]); X[i,:len(c)]=x-x.mean(0); M[i,:len(c)]=0; Y[i]=[k for k,_ in c].index(n)
    sd=X[M==0].std(0)+1e-9; X/=sd; names=sorted(P); fold=np.array([names.index(r[0])%5 for r in R]); hit=np.zeros(len(R),bool); sure=np.zeros(len(R))
    for k in range(5):
        w=fit(X[fold!=k],M[fold!=k],Y[fold!=k]); s=X[fold==k]@w+M[fold==k]; p=np.exp(s-s.max(1,keepdims=True)); p/=p.sum(1,keepdims=True); hit[fold==k]=p.argmax(1)==Y[fold==k]; sure[fold==k]=p.max(1)
    print(f'{len(P)} photos, {len(R)} stacks: {100*hit.mean():.1f} % right in photos it has not seen'); [print(f'  at least {t:.0%} sure: {100*(sure>=t).mean():.0f} % of them, {100*hit[sure>=t].mean():.1f} % right') for t in (.5,.8,.9,.95,.98)]
    w=fit(X,M,Y)/sd; print('export const WEIGHTS: readonly number[] = ['); [print('  '+', '.join(f'{v:.4g}' for v in w[i:i+8])+',') for i in range(0,D,8)]; print('];')
