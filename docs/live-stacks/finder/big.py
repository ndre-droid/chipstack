# Larger pictures, spoiled the way a phone does it, for the weights of the seam counter: PHOTOS=folder python3 big.py <seed> <count> <outdir>
import sys,os,json,time,math,numpy as np,cv2; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import gen as genb
genb.WLO,genb.WHI=62,215; S=640
def spoil(im,rng):
    m=im.reshape(-1,3).mean(0)+1e-5; g=(m[1]/m)**rng.uniform(0,1.15)*np.exp(rng.normal(0,.05,3)); im=im*g.astype('f4'); lum=im.mean(2); hi=np.percentile(lum[::4,::4],rng.uniform(88,99))+1e-4; im=im*np.float32(rng.uniform(.4,1.25)/hi)
    r=rng.random()
    if r<.6: im=cv2.GaussianBlur(im,(0,0),float(rng.uniform(.4,2.0)))
    elif r<.85: L=rng.uniform(1.5,8); a=rng.uniform(0,3.14); k=np.zeros((13,13),'f4'); cv2.line(k,(int(round(6-L/2*math.cos(a))),int(round(6-L/2*math.sin(a)))),(int(round(6+L/2*math.cos(a))),int(round(6+L/2*math.sin(a)))),1.,1,cv2.LINE_AA); im=cv2.filter2D(im,-1,k/k.sum()); im=cv2.GaussianBlur(im,(0,0),.6)
    im=np.clip(im+np.float32(rng.uniform(0,.03)),0,1); nz=rng.uniform(0,.05); n=rng.normal(0,1,im.shape).astype('f4')
    if rng.random()<.6: n=cv2.GaussianBlur(n,(0,0),float(rng.uniform(.6,1.1)))*1.9
    im=np.clip(im+n*np.sqrt(im+.004)*np.float32(nz),0,1); y=im**np.float32(1/rng.uniform(1.9,2.5)); c=rng.uniform(0,.6); y=y*(1-c)+(y*y*(3-2*y))*c; gr=y.mean(2,keepdims=True); y=gr+(y-gr)*np.float32(rng.uniform(.8,1.35))
    if rng.random()<.5: y=y+(y-cv2.GaussianBlur(y,(0,0),1.3))*np.float32(rng.uniform(.3,1.4))
    o=(np.clip(y,0,1)*255+.5).astype('u1')
    if rng.random()<.35: o=cv2.imdecode(cv2.imencode('.jpg',o,[1,int(rng.integers(50,95))])[1],1)
    return o
if __name__=='__main__':
    seed,count,out=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3]; os.makedirs(out,exist_ok=True); P=genb.Pool(np.random.default_rng(seed)); rec=open(f'{out}/{seed}.jsonl','a'); t0=time.time(); made=0; i=0
    while made<count:
        rng=np.random.default_rng(seed*100000+i); i+=1; rgb,cls,ans,info=genb.scene(rng,P,S); good=[a for a in ans if a['vis']>.6 and a['full'] and a['inside']]
        if not good: continue
        q=np.percentile(rgb,99.3)+1e-6; im=spoil(np.clip(rgb/q,0,1.5),rng); name=f'{seed}_{i}'; im.tofile(f'{out}/{name}.rgb'); rec.write(json.dumps(dict(k=name,s=S,a=ans,**info))+'\n'); rec.flush(); made+=1
        if i%300==299: P=genb.Pool(rng)
    print(made,'pictures',round(time.time()-t0,1),'s')
