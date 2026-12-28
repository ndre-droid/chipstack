# one player's stacks, given chip by chip: PHOTOS=folder python3 lineup.py <seed0> <count> <outdir> <size> <stack from the top> <stack from the top> …
import sys,os,json,numpy as np,cv2
argv=sys.argv; SEQ=argv[5:]; K=len(SEQ); S=int(argv[4]); sys.argv=[argv[0],'0','0',argv[3],'mixed']
NAME={'W':'white','R':'red','C':'cyan','G':'green','O':'orange','K':'black','P':'purple','Y':'yellow','B':'brown'}
here=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,here)
code=open(os.path.join(here,'exam.py')).read().split("if __name__=='__main__':")[0]
code=code.replace("ns=dict(__name__='mix'","src=src.replace('n=heights(rng); put(p[0],p[1],n,seq(n))','q_=next(FIX); put(p[0],p[1],len(q_),q_)').replace('k=int(rng.choice([1,1,2,2,3,3,4,5]))','k=%d'%K_); ns=dict(__name__='mix'")
g=dict(__name__='m2',__file__=os.path.join(here,'exam.py'),K_=K); exec(compile(code,'mixed2','exec'),g); ns=g['ns']; big=g['big']
ns["WLO"],ns["WHI"]=float(os.environ.get("LOW",".26"))*S,float(os.environ.get("HIGH",".31"))*S
os.makedirs(argv[3],exist_ok=True); P=ns['Pool'](np.random.default_rng(5)); rec=open(f'{argv[3]}/lineup.jsonl','a')
for seed in range(int(argv[1]),int(argv[1])+int(argv[2])):
    rng=np.random.default_rng(seed); ns['FIX']=iter([[NAME[c] for c in reversed(s)] for s in SEQ])
    try: rgb,cls,ans,info=ns['scene'](rng,P,S)
    except StopIteration: continue
    if len(ans)!=K or not all(a['vis']>.85 and a['full'] and a['inside'] for a in ans) or max(a['el'] for a in ans)>22: continue
    q=np.percentile(rgb,99.3)+1e-6; im=big.spoil(np.clip(rgb/q,0,1.5),rng); im.tofile(f'{argv[3]}/{seed}.rgb'); cv2.imwrite(f'{argv[3]}/{seed}.png',cv2.cvtColor(im,cv2.COLOR_RGB2BGR)); rec.write(json.dumps(dict(k=str(seed),s=S,a=ans,**info))+'\n'); rec.flush(); print(seed,[round(a['el']) for a in ans],flush=True)
