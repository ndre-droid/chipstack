# gen.py once more, with the stacks people really have after a few pots: every colour on every other one.
# usage: PHOTOS=folder python3 mixed.py <seed> <count> <outdir>
import sys,os,json,time,math,numpy as np,cv2; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
REAL={'white':'F4F0E6','red':'DC3038','cyan':'4FA9B4','green':'3FB46A','orange':'F0743F','black':'26262B','purple':'5E2F5C','yellow':'EFD48C','brown':'B24C44'}
def seqs(rng,pool,plain):
    few=[str(x) for x in rng.choice(pool,int(rng.integers(2,min(6,len(pool))+1)),replace=False)]
    if rng.random()<.35 and 'red' in pool: few=list(dict.fromkeys(few+['red','orange']))
    def one(n):
        r=rng.random()
        if r<.30: return plain(n)
        if r<.62: return [str(x) for x in rng.choice(few,n)]
        out=[]
        while len(out)<n: out+=[str(rng.choice(few))]*int(rng.choice([1,1,1,2,2,3,4,6]))
        return out[:n]
    return one
src=open(os.path.join(HERE,'gen.py')).read()
src=src.replace("    his=['white'","    if rng.random()<.45:\n        for q_ in REAL: col[q_]=np.clip(lin(REAL[q_])*rng.uniform(.85,1.12)*np.exp(rng.normal(0,.06,3)),.002,.95)\n    his=['white'")
src=src.replace("    def seq(n):\n","    def plain(n):\n").replace("    def group(cx,cy,k,turn):","    seq=seqs(rng,pool,plain)\n    def group(cx,cy,k,turn):")
ns=dict(__name__='mix',__file__=os.path.abspath(__file__)); exec(compile(src,'mix','exec'),ns); ns['seqs']=seqs; ns['REAL']=REAL
if __name__=='__main__':
    seed,count,out=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3]; os.makedirs(out,exist_ok=True); P=ns['Pool'](np.random.default_rng(seed)); t0=time.time(); rec=open(f'{out}/{seed}.jsonl','a')
    for i in range(count):
        rng=np.random.default_rng(seed*100000+i); rgb,cls,ans,info=ns['scene'](rng,P); q=np.percentile(rgb,99.3)+1e-6; im=np.sqrt(np.clip(rgb/q,0,1)); name=f'{seed}_{i}'
        cv2.imwrite(f'{out}/{name}.jpg',(im[:,:,::-1]*255+.5).astype('u1'),[1,96,cv2.IMWRITE_JPEG_SAMPLING_FACTOR,cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444]); cv2.imwrite(f'{out}/{name}.png',cls); rec.write(json.dumps(dict(k=name,a=ans,**info))+'\n'); rec.flush()
        if i%400==399: P=ns['Pool'](rng); print(i+1,round(time.time()-t0),flush=True)
    print(count,'pictures',round(time.time()-t0,1),'s')
