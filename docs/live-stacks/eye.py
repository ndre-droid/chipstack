"""The twin of src/lib/seamEye.ts, for fitting its weights: counts the chips of a stack in a photo.

Straighten the stack until its seams are level (that gives the angle), try every number of
chips (dynamic programming over the spacing), list what speaks for the best few. The two
must stay the same step by step; train.py checks nothing but this one.
"""
import numpy as np, cv2
RATIO=11.8; V=14; NC=35; COLS=np.linspace(-0.40,0.40,NC); G=7; M=2.4; K0=RATIO/2/.95
ANG=np.radians(np.arange(0,47,2.)); SL=np.array([-.6,-.4,-.2,0,.2,.4,.6]); LAMS=(1.,.4)
def patch(img,s):
    """upright copy of the stack: V rows per chip (as high as it would look dead level), NC columns over 80 % of its width; every cell is the mean of a few points"""
    H,W=img.shape[:2]; a=np.array([s['top'][0]/1000*W,s['top'][1]/1000*H]); b=np.array([s['bottom'][0]/1000*W,s['bottom'][1]/1000*H]); w=s['width']/1000*W
    d=b-a; L=np.hypot(*d); t=w/RATIO*0.95
    if L<2: d=np.array([0,t]); L=t
    u=d/L; r=np.array([u[1],-u[0]]); n=int(round((L/t+2*M)*V)); v=(np.arange(n)/V-M)*t; P=0; dx=(COLS[1]-COLS[0])*w; dy=t/V
    for oy in (-.25,.25):
        for ox in (-.25,.25):
            vv=v+oy*dy; cc=COLS*w+ox*dx; X=a[0]+u[0]*vv[:,None]+r[0]*cc[None]; Y=a[1]+u[1]*vv[:,None]+r[1]*cc[None]
            P=P+cv2.remap(img,X.astype(np.float32),Y.astype(np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).astype(np.float32)/4
    return P, L/t, w
Q=COLS*2; BOW=1-np.sqrt(np.maximum(0,1-Q*Q))
def view(n,em,k):
    """angle of view, size and expected height of a chip at every row; em: angle at the middle, k: chip height / distance"""
    u=(np.arange(n)-(n-1)/2)/V; e=np.clip(em+u*.95*k,-.3,1.3); sc=1/np.maximum(.5,1+u*.95*k*np.tan(em)); return e,sc,np.cos(e)/.95*sc
def unbend(P,em,k,sl):
    n,c=P.shape[:2]; e,sc,_=view(n,em,k); b=K0*np.sin(e)*sc; rows=np.arange(n)[:,None]; y=rows+(-b[:,None]*BOW[None]+sl*Q[None])*V
    i=np.clip(np.floor(y).astype(int),0,n-2); f=np.clip(y-i,0,1)[:,:,None]; j=np.arange(c)[None]; return P[i,j]*(1-f)+P[i+1,j]*f
KER=np.array([1,2,3,2,1.])/9
def energy(P):
    p=P.mean(1); g=np.zeros_like(p); g[1:-1]=(p[2:]-p[:-2])/2; return np.convolve(np.sqrt((g**2).sum(1)),KER,'same')
def energy2(P,q=2):
    c=P.shape[1]//G; e=np.stack([energy(P[:,i*c:(i+1)*c]) for i in range(G)]); return np.sort(e,0)[q]
def level(P,k):
    """score of every angle (and its best slope): how sharp the seams get when the stack is straightened that way"""
    lo=int(M*V); out=np.zeros((len(LAMS),len(ANG))); sl=np.zeros_like(out)
    for a,lam in enumerate(LAMS):
        for i,em in enumerate(ANG):
            for s in SL:
                e=energy(unbend(P,em,k*lam,s)); q=e[lo:-lo] if len(e)>2*lo+4 else e; v=float((q**2).mean())
                if v>out[a,i]: out[a,i]=v; sl[a,i]=s
    return out,sl
def signals(U,sp):
    e=energy2(U,2); N=len(e); k=int(1.6*V); m=np.convolve(np.pad(e,(k,k),'edge'),np.ones(2*k+1)/(2*k+1),'valid'); r=np.minimum(e/np.maximum(m,1e-3+.15*np.median(m)),2.6)-1
    h=float(np.mean(sp))*V; p=U.mean(1); c=np.cumsum(np.vstack([np.zeros((1,3)),np.pad(p,((30,30),(0,0)),'edge')]),0); i=np.arange(N)+30; a=max(2,int(.55*h)); g=max(1,int(.12*h))
    s=np.sqrt((((c[i-g]-c[i-g-a])/a-(c[i+g+1+a]-c[i+g+1])/a)**2).sum(1)); lo,hi=int(M*V),int(N-M*V)+1; st=np.clip(s/(np.percentile(s[lo:hi],75)+4),0,2.5)-1
    return r,st,p
FS=np.linspace(.88,1.12,13)
def lineups(U,n0,sp,wt=1.6,wb=3.0,lam=15.,ws=1.0,ct=-.15,cb=.13):
    """the best way to read the stack as k chips, for every k and every chip height"""
    r,st,p=signals(U,sp); N=len(r); top=M*V; bot=N-M*V; rows=np.arange(N); pt=-wt*((rows-top)/V-ct)**2+ws*st; pb=-wb*((rows-bot)/V-cb)**2+ws*st; K=min(45,int(n0/.62)+3); val=np.full((len(FS),K+1),-1e9); line={}
    for fi,f in enumerate(FS):
        h=sp*f*V; ds=np.arange(max(3,int(np.floor(.76*h.min()))),int(np.ceil(1.24*h.max()))+1); cur=r+pt; back=[]
        # the chip that ends at row y with height d had its middle at y-d/2
        mid=np.clip(rows[None]-ds[:,None]//2,0,N-1); hh=h[mid]; pen=-lam*((ds[:,None]-hh)/hh)**2; pen[np.abs(ds[:,None]/hh-1)>.26]=-1e9
        for kk in range(1,K+1):
            c=np.full((len(ds),N),-1e9)
            for i,d in enumerate(ds): c[i,d:]=cur[:-d]+pen[i,d:]
            a=c.argmax(0); cur=np.maximum(c[a,rows]+r,-1e9); back.append(ds[a]); sc=cur+pb; v=int(sc.argmax()); val[fi,kk]=float(sc[v])
            if sc[v]>-1e6:
                L=[v]
                for q in range(kk-1,-1,-1): L.append(L[-1]-int(back[q][L[-1]]))
                line[fi,kk]=L[::-1]
    c=U.shape[1]//G; Gs=np.stack([energy(U[:,i*c:(i+1)*c]) for i in range(G)]); return val,line,dict(r=r,st=st,p=p,top=top,bot=bot,N=N,U=U,sp=sp,G=Gs,gm=Gs[:,int(top):int(bot)+1].mean()+1e-3)
NAMES=['seams','weak','uneven','height','top','bottom','steptop','stepbot','rtop','rbot','above','below','n','topabs','botabs','face','len','first','last','topbest','botbest','topall','botall','near','topd','botd','same','less','more','nosplit','odd','farrim','rimabove']
def feats(L,d,f,guess,runs=1):
    r,st,p,U,N=d['r'],d['st'],d['p'],d['U'],d['N']; L=np.array(L); n=len(L)-1; dl=np.diff(L); hb=dl.mean(); inner=r[L[1:-1]] if n>1 else np.array([]); ex=d['sp'][((L[1:]+L[:-1])//2)]*V; rel=dl/ex; rm=rel.mean()
    def seg(a,b):
        a,b=int(max(0,round(a))),int(min(N,round(b))); return np.median(p[a:b],0) if b>a else p[min(max(a,0),N-1)]
    q=.18*hb; c1=seg(L[0]+q,L[1]-q); up=seg(L[0]-hb+q,L[0]-q); cn=seg(L[-2]+q,L[-1]-q); dn=seg(L[-1]+q,L[-1]+hb-q); s0=np.abs(p[int(d['top']):int(d['bot'])+1].std(0)).sum()+6; dist=lambda x,y: float(np.linalg.norm(x-y)/s0)
    c2=seg(L[1]+q,L[2]-q) if n>1 else c1; cm=seg(L[-3]+q,L[-2]-q) if n>1 else cn
    def bow(a,b): a,b=int(max(0,round(a))),int(min(N,round(b))); x=U[a:b].mean((0,2)) if b>a else np.zeros(U.shape[1])+1; c=len(x)//2; return (x[c-4:c+5].mean()-(x[:5].mean()+x[-5:].mean())/2)/(x.mean()+5)
    w=int(1.25*hb); best=lambda y: st[y]-st[max(0,y-w):y+w+1].max(); G2=d['G']; low=lambda y: float(np.minimum(G2[:,max(0,y-1):y+2].max(1)/d['gm'],3).min())
    return np.array([inner.sum(),(inner<.1).sum(),((rel/rm-1)**2).sum()*10,((rm/f-1)/.03)**2,((L[0]-d['top'])/V)**2,((L[-1]-d['bot'])/V)**2,st[L[0]],st[L[-1]],r[L[0]],r[L[-1]],dist(up,c1),dist(dn,cn),n,abs(L[0]-d['top'])/V,abs(L[-1]-d['bot'])/V,bow(L[0]+q,L[1]-q)-bow(L[0]-hb+q,L[0]-q),n*abs(rm/f-1),dist(c1,c2),dist(cn,cm),best(L[0]),best(L[-1]),low(L[0]),low(L[-1]),abs((L[-1]-L[0])/(d['bot']-d['top'])-1)*n,(L[0]-d['top'])/V,(L[-1]-d['bot'])/V,float(n==guess),max(0,guess-n),max(0,n-guess),*colours(U,L,runs),*rims(L[0],d)],float)
QG=np.array([Q[i*5:(i+1)*5].mean() for i in range(G)]); BG=1-np.sqrt(1-QG**2)
def rims(y,d):
    """the far rim of the top face curves the other way: does the first line do that, and is there one where the far rim has to be?"""
    Gs,gm,N,b=d['G'],d['gm'],d['N'],d['bend']; at=lambda r: np.array([min(3,Gs[g,max(0,min(N-1,int(round(x))-1)):max(1,min(N,int(round(x))+2))].max()/gm) for g,x in enumerate(r)]).mean()
    curve=lambda c: c+2*b[max(0,min(N-1,int(round(c))))]*BG*V
    up=y-2*b[y]*V; return at(curve(y))-at(np.full(G,y)), at(curve(up)) if up>=1 else 1.
def colours(U,L,runs):
    """what the colours say: a stack with several of them has to show a border between them, one with a single colour must not"""
    n=len(L)-1; c=[]
    for a,b in zip(L[:-1],L[1:]):
        h=b-a; i=int(round(a+.22*h)); x=U[i:max(i+1,int(round(b-.22*h))),6:-6].reshape(-1,3); c.append(np.median(x,0))
    c=np.array(c,float); t=c.sum(1,keepdims=True)+30; c=np.c_[c/t*3,np.log(t/3)*.25]; k=max(2,runs)
    if n<k: return (1.,0.) if runs>1 else (0.,0.)
    S=np.vstack([np.zeros(4),np.cumsum(c,0)]); Q=np.r_[0,np.cumsum((c**2).sum(1))]; cost=lambda i,j: Q[j]-Q[i]-((S[j]-S[i])**2).sum()/(j-i)
    D=np.full((k+1,n+1),np.inf); B=np.zeros((k+1,n+1),int); D[0,0]=0
    for g in range(1,k+1):
        for j in range(g,n+1):
            v=[D[g-1,i]+cost(i,j) for i in range(g-1,j)]; m=int(np.argmin(v)); D[g,j]=v[m]; B[g,j]=m+g-1
    cut=[n]
    for g in range(k,0,-1): cut.append(B[g,cut[-1]])
    cut=cut[::-1]; mean=[c[a:b].mean(0) for a,b in zip(cut[:-1],cut[1:])]; far=min(np.linalg.norm(a-b) for a,b in zip(mean[:-1],mean[1:]))
    return (max(0,.45-far)/.45,0.) if runs>1 else (0.,min(1,max(0,far-.15)))
def photo(img,stacks,fpx,keep=6):
    """all stacks of one photo: they were seen from the same height, so the angle is found together"""
    A=[]
    for s in stacks:
        P,n0,w=patch(img,s); k=w/(RATIO*fpx); o,sl=level(P,k); A.append((P,n0,k,o,sl))
    # angle at the table, for every stack and every angle of the grid
    grid=np.radians(np.arange(0,60,1.)); tot=np.zeros((len(LAMS),len(grid)))
    for P,n0,k,o,sl in A:
        for a,lam in enumerate(LAMS):
            base=ANG+n0/2*.95*k*lam; tot[a]+=np.interp(grid,base,np.log(o[a]/o.max()+1e-6),left=-3,right=-3)*min(1,.4+n0/8)
    a,g=np.unravel_index(tot.argmax(),tot.shape); out=[]
    for P,n0,k,o,sl in A:
        kl=k*LAMS[a]; mid=grid[g]-n0/2*.95*kl; sc=np.log(o[a]/o[a].max()+1e-6)*min(1,.4+n0/8)*3-((ANG-mid)/np.radians(3.))**2/2; i=int(sc.argmax()); em=ANG[i]
        if 0<i<len(ANG)-1:
            y0,y1,y2=sc[i-1:i+2]; q=y0-2*y1+y2; em=em+(.5*(y0-y2)/q if q<0 else 0)*(ANG[1]-ANG[0])
        U=unbend(P,em,kl,sl[a,i]); sp=view(len(P),em,kl)[2]; val,line,d=lineups(U,n0,sp); e_,sc_,_=view(len(P),em,kl); d.update(em=em,sl=sl[a,i],k=kl,n0=n0,bend=K0*np.sin(e_)*sc_); out.append((val,line,d))
    # one kind of chip on the table: every stack has to be read with the same chip height
    F=-((FS-1)/.05)**2/2+sum(np.maximum(v.max(1)-v.max(),-6.) for v,_,_ in out); fi=int(F.argmax()); f=FS[fi]
    if 0<fi<len(FS)-1: y0,y1,y2=F[fi-1:fi+2]; q=y0-2*y1+y2; f+=(.5*(y0-y2)/q if q<0 else 0)*(FS[1]-FS[0])
    res=[]
    for (val,line,d),s in zip(out,stacks):
        w=val-(((FS-f)/.025)**2/2)[:,None]; b=w.argmax(0); od=sorted([k for k in range(1,val.shape[1]) if w[b[k],k]>-1e6],key=lambda k:-w[b[k],k])[:keep]
        g0=s.get('n') or od[0]; res.append(([(k,w[b[k],k],feats(line[b[k],k],d,f,g0,s.get('runs',1)),line[b[k],k],FS[b[k]]) for k in od],d))
    return res,(LAMS[a],np.degrees(grid[g]),f)
