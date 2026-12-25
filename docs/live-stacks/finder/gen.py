# Tables with chip stacks and their answers.   gcc -O3 -march=native -ffast-math -shared -fPIC chips.c -o chips.so -lm
# usage: PHOTOS=folder python3 gen.py <seed> <count> <outdir>     (folder: a few hundred everyday photos, for what lies around the table)
import ctypes, numpy as np, cv2, sys, glob, json, os, time, math
L=ctypes.CDLL(os.path.join(os.path.dirname(os.path.abspath(__file__)),'chips.so')); F=ctypes.POINTER(ctypes.c_float)
CHIP=np.dtype([('x','f4'),('y','f4'),('z0','f4'),('rot','f4'),('gap','f4'),('ph','f4'),('r','f4'),('g','f4'),('b','f4'),('style','i4'),('seed','i4')])
STACK=np.dtype([('cx','f4'),('cy','f4'),('rad','f4'),('T','f4'),('R','f4'),('first','i4'),('n','i4')])
PRIM=np.dtype([('c','f4',3),('ax','f4',3),('ay','f4',3),('az','f4',3),('h','f4',3),('col','f4',3),('col2','f4',3),('spec','f4'),('kind','i4'),('chip','i4'),('tex','i4'),('seed','i4')])
LIGHT=np.dtype([('p','f4',3),('col','f4',3),('rad','f4')])
CAM=np.dtype([('o','f4',3),('rx','f4',3),('ry','f4',3),('rz','f4',3),('f','f4'),('cx','f4'),('cy','f4'),('lens','f4'),('focus','f4')])
lin=lambda h: np.array([((c/255+.055)/1.055)**2.4 if c/255>.04045 else c/255/12.92 for c in (int(h[i:i+2],16) for i in (0,2,4))],'f4')
WLO,WHI=19,128
NAMES=['white','red','cyan','blue','green','orange','yellow','brown','purple','pink','grey','black']
ANCH={'white':('F6F3EA','E6DCC4'),'red':('D8323C','B8302A'),'cyan':('45C9C4','2BA9BE'),'blue':('2A6E9E','2B5FC4'),'green':('3CC878','258A48'),'orange':('F08440','D96A22'),'yellow':('F5E28A','E2B020'),'brown':('9A5530','6E3A22'),'purple':('5E2C64','7C3F9E'),'pink':('EC92AC','CF5F94'),'grey':('B4BCC2','7F848C'),'black':('23252D','0B0B0F')}
def kelvin(t):  # rough colour of a lamp
    t=t/100; r=1 if t<=66 else 1.292936*(t-60)**-.1332; g=(.39008*math.log(t)-.63184) if t<=66 else 1.12989*(t-60)**-.0755; b=1 if t>=66 else (0 if t<=19 else .54321*math.log(t-10)-1.19625)
    return np.clip([r,g,b],.02,1)**2.2
class Pool:
    def __init__(s,rng):
        fs=[f for f in glob.glob(os.environ['PHOTOS']+'/*')]; s.ev=[]; s.tt=[]
        for f in rng.choice(fs,46,replace=False):
            im=cv2.imread(f); im=cv2.resize(im,(384,384),interpolation=cv2.INTER_AREA)[:,:,::-1].astype('f4')/255; s.ev.append(np.ascontiguousarray(im**2.2))
        for i in range(30): s.tt.append(s.table(rng,i))
    def table(s,rng,i):
        N=1024; k=rng.choice(['felt','felt','mat','wood','plain','photo','cloth','stone']); base=lin(rng.choice(['1E6B3A','0F4A2A','14181E','2B2F38','1D3B66','7A1B22','5A3B22','A9793F','D9C6A5','EDEBE6','8C8F92','3B2618','C08A52','12324A','4B2A5A','F6F4EF','F6F4EF','C9CBCD','E9DFCF','B9B2A6'])); 
        n=cv2.resize(rng.normal(0,1,(N//2,N//2)).astype('f4'),(N,N)); t=np.ones((N,N,3),'f4')*base
        if k=='photo': im=cv2.imread(rng.choice(glob.glob(os.environ['PHOTOS']+'/*'))); im=cv2.resize(im,(N,N))[:,:,::-1].astype('f4')/255; t=(im**2.2)*rng.uniform(.5,1)
        elif k=='wood':
            x=np.linspace(0,1,N,dtype='f4'); w=cv2.resize(rng.normal(0,1,(3,N//6)).astype('f4'),(N,N),interpolation=cv2.INTER_CUBIC); g=cv2.resize(rng.normal(0,1,(12,N)).astype('f4'),(N,N)); t=t*(1+.28*w[...,None]+.13*g[...,None])
            if rng.random()<.5:
                for q in range(0,N,int(rng.integers(90,260))): t[:,q:q+2]*=.35
        elif k=='stone': w=cv2.GaussianBlur(rng.normal(0,1,(N,N)).astype('f4'),(0,0),9); t=t*(1+1.6*w[...,None]+.12*n[...,None])
        else: t=t*(1+(.16 if k!='plain' else .03)*n[...,None])
        if k=='cloth':
            p=int(rng.integers(12,70)); c=lin(rng.choice(['FFFFFF','C03030','2040A0','303030','E0C080'])); m=((np.arange(N)//p)%2).astype('f4'); t=t*(1-.45*m[:,None,None])+c*.45*m[:,None,None]; t=t*(1-.45*m[None,:,None])+c*.45*m[None,:,None]
        if k=='mat' or rng.random()<.25:
            c=lin(rng.choice(['E8D9B5','FFFFFF','D9A441','C0C8D0']))*float(rng.uniform(.4,1)); m=np.zeros((N,N),'u1')
            for _ in range(int(rng.integers(2,12))):
                a=rng.integers(0,N,4).tolist(); th=int(rng.integers(1,6))
                if rng.random()<.5: cv2.line(m,(a[0],a[1]),(a[0],a[3]) if rng.random()<.5 else (a[2],a[1]),255,th,cv2.LINE_AA)
                elif rng.random()<.6: cv2.rectangle(m,(a[0],a[1]),(a[0]+60+a[2]//4,a[1]+60+a[3]//4),255,th,cv2.LINE_AA)
                else: cv2.putText(m,''.join(rng.choice(list('ABEHKOPS5689'),int(rng.integers(1,6)))),(a[0],a[1]),0,float(rng.uniform(1,5)),255,th,cv2.LINE_AA)
            m=(m.astype('f4')/255)[:,:,None]; t=t*(1-m)+c*m
        return np.ascontiguousarray(np.clip(t,.001,1).astype('f4'))
def frame(z,rng): z=z/np.linalg.norm(z); a=np.cross(z,[0,0,1.] if abs(z[2])<.9 else [1.,0,0]); a/=np.linalg.norm(a); b=np.cross(z,a); q=rng.uniform(0,6.28); return math.cos(q)*a+math.sin(q)*b,-math.sin(q)*a+math.cos(q)*b,z
def heights(rng):
    r=rng.random(); return int(rng.integers(1,4) if r<.2 else rng.integers(3,13) if r<.62 else rng.integers(10,23) if r<.95 else rng.integers(20,31))
def scene(rng,P,S=352):
    # one set of chips
    names=list(rng.permutation(NAMES)); col={k:np.clip((lin(ANCH[k][0])*(q:=rng.uniform(-.1,1.1))+lin(ANCH[k][1])*(1-q))*rng.uniform(.85,1.12)*np.exp(rng.normal(0,.05,3)),.002,.95) for k in NAMES}
    R=.0195; T=.039*rng.uniform(.0785,.0885); ratio=T/.0033
    his=['white','red','cyan','green','orange','black','purple','yellow','brown']; pool=his if rng.random()<.7 else NAMES
    st=int(rng.choice([2,2,3,3,1,4])) if rng.random()<.9 else 0; spots=rng.random()<.22; dseed=int(rng.integers(0,1000)); gap=rng.uniform(.04,.42); rough=rng.choice([.3,.6,1,1.8])
    chips=[];stacks=[];meta=[]
    def put(x,y,n,seq):
        first=len(chips); z=0; lean=rng.choice([0,0,0,.015,.035]); la=rng.uniform(0,6.28); off=0
        for i,c in enumerate(seq):
            j=rng.normal(0,.00035*rough,2)+(rng.uniform(-.002,.002,2) if rng.random()<.05*rough else 0); cc=col[c]*(1+rng.normal(0,.012))
            chips.append((x+j[0]+lean*z*math.cos(la),y+j[1]+lean*z*math.sin(la),z,rng.uniform(0,6.28),gap*rng.uniform(.5,1.5),rng.uniform(0,6.28),*cc,st+(10 if spots else 0),int(rng.integers(0,1<<20)))); z+=T
        c=np.array([(a[0],a[1]) for a in chips[first:]]); m=c.mean(0); stacks.append((m[0],m[1],R+np.abs(np.hypot(*(c-m).T)).max()+1e-4,T,R,first,n)); meta.append(seq)
    def seq(n):
        a=rng.choice(pool); 
        if n>2 and rng.random()<.27:
            k=int(rng.integers(1,min(n,6))); b=rng.choice([q for q in pool if q!=a]); s=[a]*(n-k)+[b]*k
            if k>2 and rng.random()<.3: c=rng.choice([q for q in pool if q!=b]); s=s[:-1]+[c]
            return s
        if n>5 and rng.random()<.04: return list(rng.choice(pool,n))
        return [a]*n
    def group(cx,cy,k,turn):
        pts=[]; sp=rng.uniform(.0392,.0402) if rng.random()<.45 else rng.uniform(.041,.07); lay=rng.choice(['row','row','row','two','hex'])
        for i in range(k):
            if lay=='row': p=((i-(k-1)/2)*sp,rng.normal(0,.003 if rng.random()<.6 else .012))
            elif lay=='two': p=((i//2-(k//2)/2+.25)*sp,(i%2)*sp*rng.uniform(1,1.15))
            else: r,q=divmod(i,3); p=((q-1+.5*(r%2))*sp,r*sp*.88)
            pts.append((cx+p[0]*math.cos(turn)-p[1]*math.sin(turn)+rng.normal(0,.0008),cy+p[0]*math.sin(turn)+p[1]*math.cos(turn)+rng.normal(0,.0008)))
        for p in pts:
            if all(math.hypot(p[0]-s[0],p[1]-s[1])>.0392 for s in stacks): n=heights(rng); put(p[0],p[1],n,seq(n))
    k=int(rng.choice([1,2,3,3,4,4,5,5,6,7])); group(0,0,k,rng.uniform(-.45,.45))
    for _ in range(int(rng.choice([0,0,0,1,1,2]))): a=rng.uniform(-1,1); d=rng.uniform(.25,.8); group(d*math.sin(a),d*math.cos(a),int(rng.integers(1,5)),rng.uniform(-1.5,1.5))
    pr=[]
    def free(x,y,r): return all(math.hypot(x-s[0],y-s[1])>r+.0205 for s in stacks)
    def prim(c,z,h,colr,col2=(1,1,1),spec=.1,kind=0,chip=0,tex=0,turn=None):
        a,b,z=frame(np.array(z,float),rng); 
        if turn is not None: a=np.array([math.cos(turn),math.sin(turn),0]); b=np.array([-math.sin(turn),math.cos(turn),0])
        pr.append((c,a,b,z,h,colr,col2,spec,kind,chip,tex,int(rng.integers(0,1<<20))))
    near=lambda s: (rng.normal(0,s),rng.normal(.02,s))
    for _ in range(int(rng.choice([0,0,1,2,2,5]))):  # cards
        x,y=near(.13); back=rng.random()<.4; r=.054
        if free(x,y,r*.75): prim((x,y,.0002+.0003*len(pr)),(rng.normal(0,.01),rng.normal(0,.01),1),(.0315,.044,.00016),lin(rng.choice(['A02028','203A80','303030'])) if back else lin('F4F2EE'),lin('F0E0D0') if back else lin(rng.choice(['C01820','101010'])),.12,1,0,2 if back else 1,rng.uniform(0,6.28))
    for _ in range(int(rng.choice([0,0,0,1,1,2]))):  # glass, can, bottle, dealer button
        x,y=near(.18); r=rng.uniform(.018,.042); h=rng.uniform(.02,.075); 
        if rng.random()<.25: r,h=rng.uniform(.022,.038),rng.uniform(.0015,.006)
        if free(x,y,r): prim((x,y,h),(0,0,1),(r,r,h),col[rng.choice(NAMES)]*rng.uniform(.4,1),col[rng.choice(NAMES)],rng.uniform(.05,.6),0,0,int(rng.integers(0,3)))
    if rng.random()<.2:
        x,y=near(.17); h=rng.uniform(.004,.03); a,b=rng.uniform(.03,.05),rng.uniform(.05,.085)
        if free(x,y,.075): prim((x,y,h),(0,0,1),(a,b,h),col[rng.choice(NAMES)]*rng.uniform(.2,1),(1,1,1),rng.uniform(.05,.5),1,0,int(rng.choice([0,3])),rng.uniform(0,6.28))
    if rng.random()<.22:  # a hand
        skin=lin(rng.choice(['E8B898','C98F6B','8A5A3C','F0C8A8'])); x,y=near(.10); a=rng.uniform(0,6.28); z=rng.uniform(.012,.06)
        for i in range(4): prim((x+i*.019*math.cos(a+1.57),y+i*.019*math.sin(a+1.57),z+rng.normal(0,.003)),(math.cos(a),math.sin(a),rng.uniform(-.4,.1)),(.0088,.0088,.03),skin,(1,1,1),.12,2)
        prim((x-.075*math.cos(a)+.028*math.cos(a+1.57),y-.075*math.sin(a)+.028*math.sin(a+1.57),z+.012),(math.cos(a),math.sin(a),.1),(.036,.036,.05),skin,(1,1,1),.1,2)
    if rng.random()<.3:  # a heap, or single chips that lean on something
        x,y=near(.12)
        for i in range(int(rng.choice([1,2,6,14]))):
            q=(x+rng.normal(0,.028),y+rng.normal(0,.028)); t=rng.uniform(.15,.9 if rng.random()<.4 else .35); a=rng.uniform(0,6.28)
            if free(*q,.016): prim((*q,.0025+R*math.sin(t)*.9),(math.sin(t)*math.cos(a),math.sin(t)*math.sin(a),math.cos(t)),(R,R,T/2),col[rng.choice(pool)],(1,1,1),.1,0,1,st)
    # light
    nl=int(rng.choice([1,1,2,3])); warm=rng.uniform(2300,6800); li=[]
    for i in range(nl):
        a=rng.uniform(0,6.28); r=rng.uniform(.1,1.4); z=rng.uniform(.45,2.); c=kelvin(np.clip(warm+rng.normal(0,500),2000,7500)); li.append(((r*math.cos(a),r*math.sin(a),z),c*rng.uniform(.4,1.6)*(z*z+r*r)*1.0,rng.uniform(.02,.35)))
    soft=rng.random()<.38   # a bright room or a big lamp: hardly any shadows
    if soft: li=[(p,c*rng.uniform(.25,.7),rng.uniform(.3,.7)) for p,c,_ in li]
    amb=kelvin(np.clip(warm+rng.normal(0,900),2200,9000))*(rng.uniform(.6,1.6) if soft else rng.uniform(.08,.5)); up=amb*rng.uniform(.8,1.5); dn=amb*rng.uniform(.25,.8)*np.array([1,.97,.93])
    # camera
    r=rng.random(); E=math.radians(rng.uniform(2,15) if r<.5 else rng.uniform(15,30) if r<.83 else rng.uniform(30,52)); D=math.exp(rng.uniform(math.log(.16),math.log(.75))); az=rng.uniform(-.5,.5); wpx=math.exp(rng.uniform(math.log(WLO),math.log(WHI))); f=wpx*D/.039
    tgt=np.array([rng.normal(0,.03),rng.normal(.01,.02),rng.uniform(.005,.045)]); o=tgt+D*np.array([math.cos(E)*math.sin(az),-math.cos(E)*math.cos(az),math.sin(E)]); o[2]=max(o[2],.004)
    z=tgt-o; z/=np.linalg.norm(z); x=np.cross(z,[0,0,1]); x/=np.linalg.norm(x); y=np.cross(z,x); ro=rng.normal(0,.05); rx=math.cos(ro)*x+math.sin(ro)*y; ry=-math.sin(ro)*x+math.cos(ro)*y
    # a piece of a larger frame: turn the camera away and shift the picture back
    sh=np.clip(rng.normal(0,.16,2),-.4,.4); z2=z-sh[0]*rx-sh[1]*ry; z2/=np.linalg.norm(z2); rx2=rx-z2*(rx@z2); rx2/=np.linalg.norm(rx2); ry2=np.cross(z2,rx2); p=np.array([(z@rx2)/(z@z2),(z@ry2)/(z@z2)])*f
    m=.1*S; cx=S/2-p[0]+rng.uniform(-m,m); cy=S/2-p[1]+rng.uniform(-m,m)
    cam=np.zeros(1,CAM); cam['o']=o; cam['rx']=rx2; cam['ry']=ry2; cam['rz']=z2; cam['f']=f; cam['cx']=cx; cam['cy']=cy; cam['lens']=rng.choice([0,.0008,.0016]); cam['focus']=D
    ch=np.array(chips,CHIP); sa=np.array(stacks,STACK); pa=np.array(pr,PRIM) if pr else np.zeros(1,PRIM); la=np.array(li,LIGHT)
    tt=P.tt[int(rng.integers(len(P.tt)))]; ev=P.ev[int(rng.integers(len(P.ev)))]; rgb=np.zeros((S,S,3),'f4'); ids=np.zeros((S,S,3),'i2'); gold=(lin(rng.choice(['F2CF8E','E8C060','F5E8D0','C8A050','303038']))*rng.uniform(.7,1)).astype('f4'); fl=ctypes.c_float
    L.render(S,S,4,int(rng.integers(1<<31)),cam.ctypes,ch.ctypes,sa.ctypes,len(sa),pa.ctypes,len(pr),la.ctypes,nl,np.concatenate([dn,up]).astype('f4').ctypes,gold.ctypes,dseed,tt.ctypes,tt.shape[0],fl(rng.uniform(.35,1.4)),fl(rng.random()),fl(rng.random()),fl(rng.uniform(0,6.28)),fl(rng.uniform(.3,1.6)),ev.ctypes,384,384,fl(float(amb.mean()*rng.uniform(1.,5))),rgb.ctypes,ids.ctypes)
    # answers
    def px(q): v=np.array(q)-o; return [float((v@rx2)/(v@z2)*f+cx),float((v@ry2)/(v@z2)*f+cy)]
    ans=[]
    for i,s in enumerate(stacks):
        c0=chips[s[5]]; c1=chips[s[5]+s[6]-1]; h=s[6]*T
        def front(c,zz): d=o[:2]-np.array(c[:2]); d/=np.linalg.norm(d); return px([c[0]+R*d[0],c[1]+R*d[1],zz])
        d=o[:2]-np.array(c1[:2]); d/=np.linalg.norm(d); a=px([c1[0]-R*d[1],c1[1]+R*d[0],h]); b=px([c1[0]+R*d[1],c1[1]-R*d[0],h]); w=math.hypot(a[0]-b[0],a[1]-b[1])
        t,bo=front(c1,h),front(c0,0); area=w*max(1,math.hypot(t[0]-bo[0],t[1]-bo[1])); side=(ids[:,:,0]==i)&(ids[:,:,2]==1); el=math.degrees(math.asin(np.clip((o[2]-h/2)/np.linalg.norm(o-np.array([c0[0],c0[1],h/2])),-1,1)))
        inside=all(-2<q[0]<S+2 and -2<q[1]<S+2 for q in (t,bo)); full=0<min(t[0],bo[0])-w/2 and max(t[0],bo[0])+w/2<S
        if side.sum()>8: ans.append(dict(t=t,b=bo,w=w,n=s[6],seq=[NAMES.index(q) for q in meta[i]],vis=float(side.sum()/area),inside=bool(inside),full=bool(full),el=el))
    cls=np.zeros((S,S),'u1'); sid,cid,part=ids[:,:,0],ids[:,:,1],ids[:,:,2]
    lut=np.zeros((len(stacks),40),'u1')
    for i,q in enumerate(meta): lut[i,:len(q)]=[NAMES.index(a)+1 for a in q]
    m=sid>=0; cls[m&(part==1)]=lut[sid[m&(part==1)],np.clip(cid[m&(part==1)],0,39)]; cls[m&(part==2)]=13; chipmask=np.array([p[9]==1 for p in pr]+[False]); m2=sid==-2; cls[m2]=np.where(chipmask[np.clip(cid[m2],0,len(pr))],14,0)
    return rgb,cls,ans,dict(ratio=float(ratio),E=math.degrees(E),D=D,wpx=wpx)
if __name__=='__main__':
    seed,count,out=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3]; os.makedirs(out,exist_ok=True); P=Pool(np.random.default_rng(seed)); t0=time.time(); rec=open(f'{out}/{seed}.jsonl','a')
    for i in range(count):
        rng=np.random.default_rng(seed*100000+i); rgb,cls,ans,info=scene(rng,P); q=np.percentile(rgb,99.3)+1e-6; im=np.sqrt(np.clip(rgb/q,0,1)); name=f'{seed}_{i}'
        cv2.imwrite(f'{out}/{name}.jpg',(im[:,:,::-1]*255+.5).astype('u1'),[1,96,cv2.IMWRITE_JPEG_SAMPLING_FACTOR,cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444]); cv2.imwrite(f'{out}/{name}.png',cls); rec.write(json.dumps(dict(k=name,a=ans,**info))+'\n'); rec.flush()
        if i%400==399:  P=Pool(rng)
    print(count,'pictures',round(time.time()-t0,1),'s')
