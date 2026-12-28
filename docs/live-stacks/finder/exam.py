# Mixed stacks of the real set, rendered and spoiled the way a phone does it.
# The exam: 640 pixels, and never learned from. exam.ts lets the app look at them.
# usage: PHOTOS=folder python3 exam.py <seed> <count> <outdir> [mixed|plain|both]
import sys,os,json,time,math,numpy as np,cv2; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import gen as genb, big
genb.WLO,genb.WHI=70,205; S=640
# what the chips of the SLOWPLAY Nash set look like in neutral light: edge colours off the maker's photo of the case, and the faces
REAL={'white':'F4F0E6','red':'DC3038','cyan':'4FA9B4','green':'3FB46A','orange':'F0743F','black':'26262B','purple':'5E2F5C','yellow':'EFD48C','brown':'B24C44'}
names=['white','red','cyan','green','orange','black','purple','yellow','brown']
def seqs(rng):
    pool=list(rng.choice(['white','red','cyan','green','orange','black'],int(rng.integers(3,6)),replace=False)) 
    if rng.random()<.45: pool=list(set(pool)|{'red','orange'})
    if rng.random()<.2: pool.append(str(rng.choice(['purple','yellow','brown'])))
    def one(n):
        r=rng.random()
        if KIND=='plain' or (KIND=='both' and rng.random()<.4): return [str(rng.choice(pool))]*n
        if r<.45: return [str(x) for x in rng.choice(pool,n)]
        out=[]; 
        while len(out)<n: out+= [str(rng.choice(pool))]*int(rng.choice([1,1,2,3,4,5]))
        return out[:n]
    return one
KIND=sys.argv[4] if len(sys.argv)>4 else 'mixed'
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'gen.py')).read()
# the same table maker, with other stacks: `seq` and the colours come from here
src=src.replace("    names=list(rng.permutation(NAMES)); col=","    MIX=seqs(rng); names=list(rng.permutation(NAMES)); col=").replace("    def seq(n):\n        a=rng.choice(pool); ","    def seq(n):\n        return MIX(n)\n        a=rng.choice(pool); ")
src=src.replace("    his=['white'","    for q_ in REAL: col[q_]=np.clip(lin(REAL[q_])*rng.uniform(.88,1.1)*np.exp(rng.normal(0,.05,3)),.002,.95)\n    his=['white'")
src=src.replace("k=int(rng.choice([1,2,3,3,4,4,5,5,6,7])); group(0,0,k","k=int(rng.choice([1,1,2,2,3,3,4,5])); group(0,0,k").replace("for _ in range(int(rng.choice([0,0,0,1,1,2]))): a=rng.uniform(-1,1); d=rng.uniform(.25,.8)","for _ in range(0): a=rng.uniform(-1,1); d=rng.uniform(.25,.8)")
src=src.replace("spots=rng.random()<.22","spots=False").replace("st=int(rng.choice([2,2,3,3,1,4])) if rng.random()<.9 else 0","st=int(rng.choice([2,3,3]))")
ns=dict(__name__='mix',__file__=os.path.abspath(__file__)); exec(compile(src,'mix','exec'),ns); ns['seqs']=seqs; ns['REAL']=REAL; ns['WLO'],ns['WHI']=70,205
if __name__=='__main__':
    seed,count,out=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3]; os.makedirs(out,exist_ok=True); P=ns['Pool'](np.random.default_rng(seed)); rec=open(f'{out}/{seed}.jsonl','w'); t0=time.time(); made=0; i=0
    while made<count:
        rng=np.random.default_rng(seed*100000+i); i+=1; rgb,cls,ans,info=ns['scene'](rng,P,S)
        if not ans or not all(a['vis']>.8 and a['full'] and a['inside'] for a in ans) or max(a['el'] for a in ans)>36 or max(a['n'] for a in ans)>22: continue
        q=np.percentile(rgb,99.3)+1e-6; im=big.spoil(np.clip(rgb/q,0,1.5),rng); name=f'{seed}_{i}'; cv2.cvtColor(im,cv2.COLOR_RGB2BGR,im) if 0 else None; im.tofile(f'{out}/{name}.rgb'); rec.write(json.dumps(dict(k=name,s=S,a=ans,**info))+'\n'); rec.flush(); made+=1
        if i%300==299: P=ns['Pool'](rng)
    print(made,'pictures of',i,'tried',round(time.time()-t0,1),'s')
