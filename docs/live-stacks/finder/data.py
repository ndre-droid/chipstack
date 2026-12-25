# What the network is shown: the made-up tables, cut, turned and spoiled at random, and what it should say about them.
import cv2, json, glob, numpy as np, torch, math
cv2.setNumThreads(1); S=320; G=S//4
def spoil(im,rng):  # im: scene light 0..1 (linear, float32 RGB) -> what a phone makes of it, 8 bit
    m=im.reshape(-1,3).mean(0)+1e-5; g=(m[1]/m)**rng.uniform(0,1.15)*np.exp(rng.normal(0,.07,3)); im=im*g.astype('f4'); lum=im.mean(2); hi=np.percentile(lum[::4,::4],rng.uniform(85,99))+1e-4; im=im*np.float32(rng.uniform(.35,1.25)/hi)
    r=rng.random()
    if r<.55: im=cv2.GaussianBlur(im,(0,0),float(rng.uniform(.3,1.25)))
    elif r<.75: L=int(rng.integers(2,7)); a=rng.uniform(0,3.14); k=np.zeros((9,9),'f4'); cv2.line(k,(int(round(4-L/2*math.cos(a))),int(round(4-L/2*math.sin(a)))),(int(round(4+L/2*math.cos(a))),int(round(4+L/2*math.sin(a)))),1.); im=cv2.filter2D(im,-1,k/k.sum())
    veil=rng.uniform(0,.03) if rng.random()<.75 else rng.uniform(.03,.12); im=np.clip(im+np.float32(veil),0,1)
    nz=rng.uniform(0,.035)**1.0; n=rng.normal(0,1,(S,S,3)).astype('f4') if nz>.004 else 0
    if nz>.004 and rng.random()<.5: n=cv2.GaussianBlur(n,(0,0),.7)*1.8
    im=np.clip(im+n*np.sqrt(im+.004)*np.float32(nz*1.3),0,1)
    y=im**np.float32(1/rng.uniform(1.8,2.6)); c=rng.uniform(0,.7); y=y*(1-c)+(y*y*(3-2*y))*c; gr=y.mean(2,keepdims=True); y=gr+(y-gr)*np.float32(rng.uniform(.75,1.45))
    if rng.random()<.35: y=y+(y-cv2.GaussianBlur(y,(0,0),1.1))*np.float32(rng.uniform(.3,1.3))
    o=(np.clip(y,0,1)*255+.5).astype('u1')
    if rng.random()<.4: o=cv2.imdecode(cv2.imencode('.jpg',o,[1,int(rng.integers(35,92))])[1],1)
    return o
def load(rec,d,rng,aug=True):
    im=cv2.imread(f"{d}/{rec['k']}.jpg")[:,:,::-1]; cls=cv2.imread(f"{d}/{rec['k']}.png",0); H=im.shape[0]
    s=math.exp(rng.uniform(math.log(.72),math.log(1.35))); a=rng.normal(0,.05); fl=-1 if rng.random()<.5 else 1; c=(H/2+rng.uniform(-1,1)*max(0,H-S/s)/2+rng.normal(0,8),H/2+rng.uniform(-1,1)*max(0,H-S/s)/2+rng.normal(0,8))
    A=np.array([[s*math.cos(a)*fl,-s*math.sin(a)],[s*math.sin(a)*fl,s*math.cos(a)]]); b=np.array([S/2,S/2])-A@np.array(c); M=np.c_[A,b]
    im=cv2.warpAffine(im,M,(S,S),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT); cls=cv2.warpAffine(cls,M,(S,S),flags=cv2.INTER_NEAREST,borderMode=cv2.BORDER_CONSTANT,borderValue=0)
    x=spoil((im.astype('f4')/255)**2,rng); T=[]
    for q in rec['a']:
        t=A@np.array(q['t'])+b; o=A@np.array(q['b'])+b; T.append((t,o,q['w']*s,q['n'],q['vis'],q['inside']))
    return x,cls,T
def target(cls,T):
    heat=np.zeros((3,G,G),'f4'); neg=np.ones((G,G),'f4'); reg=np.zeros((10,G,G),'f4'); wt=np.zeros((10,G,G),'f4'); yy,xx=np.mgrid[0:G,0:G].astype('f4'); 
    for t,o,w,n,vis,inside in T:
        good=vis>=.55 and w>=13 and w<=165 and all(1<=q<S-1 for q in (*t,*o)); c=(t+o)/2
        if not good:
            if vis>.12:  # neither right nor wrong
                x0,x1=(min(t[0],o[0])-w/2)/4,(max(t[0],o[0])+w/2)/4; y0,y1=(min(t[1],o[1])-w*.4)/4,(max(t[1],o[1])+4)/4; neg[max(0,int(y0)):max(0,int(y1)+2),max(0,int(x0)):max(0,int(x1)+1)]=0
            continue
        sg=float(np.clip(w/4*.13,.75,2.2))
        for k,p in enumerate((c,t,o)): u=p/4-.5; g=np.exp(-((xx-u[0])**2+(yy-u[1])**2)/(2*sg*sg)); i=np.clip(np.round(u).astype(int),0,G-1); g[i[1],i[0]]=1; heat[k]=np.maximum(heat[k],g)
        u=c/4-.5; R=max(1,int(sg)); i=np.round(u).astype(int)
        for y in range(max(0,i[1]-R),min(G,i[1]+R+1)):
            for x in range(max(0,i[0]-R),min(G,i[0]+R+1)):
                e=math.exp(-((x-u[0])**2+(y-u[1])**2)/(2*sg*sg))
                if e>wt[0,y,x]: px,py=x*4+2,y*4+2; reg[0:4,y,x]=[(t[0]-px)/16,(t[1]-py)/16,(o[0]-px)/16,(o[1]-py)/16]; reg[4,y,x]=math.log(w/32); reg[9,y,x]=math.log(n); wt[0:5,y,x]=e; wt[9,y,x]=e*.4
        for k,p in ((5,t),(7,o)):
            u=p/4-.5; i=np.round(u).astype(int)
            for y in range(max(0,i[1]-1),min(G,i[1]+2)):
                for x in range(max(0,i[0]-1),min(G,i[0]+2)):
                    e=math.exp(-((x-u[0])**2+(y-u[1])**2)/2)
                    if e>wt[k,y,x]: reg[k,y,x]=u[0]-x; reg[k+1,y,x]=u[1]-y; wt[k:k+2,y,x]=e
    return heat,neg,reg,wt,cls[2::4,2::4]
class Set(torch.utils.data.IterableDataset):
    def __init__(s,d,seed=0,hold=0): s.d,s.seed,s.hold=d,seed,hold
    def recs(s): return [r for f in sorted(glob.glob(f'{s.d}/*.jsonl')) for r in map(json.loads,filter(lambda l:l.endswith('}\n'),open(f)))]
    def __iter__(s):
        w=torch.utils.data.get_worker_info(); rng=np.random.default_rng(s.seed*1000+(w.id if w else 0)); R=s.recs(); n=0
        while True:
            if n%3000==2999: R=s.recs()
            n+=1; r=R[int(rng.integers(len(R)))]
            try: x,c,T=load(r,s.d,rng)
            except Exception: continue
            h,ng,rg,wt,cl=target(c,T); yield torch.from_numpy(np.ascontiguousarray(x.transpose(2,0,1))),torch.from_numpy(h),torch.from_numpy(ng),torch.from_numpy(rg),torch.from_numpy(wt),torch.from_numpy(cl.astype('i8'))
