# only the colour branch of STUDENT learns to say what TEACHER says: python3 distil.py student.pt teacher.pt out.pt <hours>
import sys,os,time,math,copy; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import torch, torch.nn.functional as F
from net import HEAT,REG,Net,warm; from data import Set
S,T,OUT=sys.argv[1:4]; TE=time.time()+3600*float(sys.argv[4]); torch.set_num_threads(2)
n=Net(); warm(n,S); t=Net(); warm(t,T); n.eval(); t.eval(); [p.requires_grad_(False) for p in list(n.parameters())+list(t.parameters())]
ps=[p for q in (n.k1,n.k2) for p in q.parameters()]; [p.requires_grad_(True) for p in ps]; n.k1.train()
opt=torch.optim.AdamW(ps,lr=4e-3,betas=(.9,.98),weight_decay=1e-4); T0=time.time()
def trunk(s,x):
    a=s.b1(s.d1(s.stem(x))); b=s.b2(s.d2(a)); c=s.b3(s.d3(b)); d=s.b4(s.d4(c)); d=F.relu(d+s.ctx(d.mean((2,3)))[:,:,None,None])
    up=lambda q: F.interpolate(q,scale_factor=2,mode='nearest')
    c=s.t3(F.relu(up(s.u4(d))+s.l3(c))); b=s.t2(F.relu(up(s.u3(c))+s.l2(b))); a=s.t1(F.relu(up(s.u2(b))+s.l1(a))); h=s.h(a)
    l=torch.log(F.avg_pool2d(x,4)*.5+.53); g=l.mean((2,3),keepdim=True).expand_as(l); return torch.cat([h,l,g],1)
k_ema=copy.deepcopy(torch.nn.ModuleList([n.k1,n.k2])).eval()
dl=iter(torch.utils.data.DataLoader(Set(os.environ.get('DATA','data'),seed=77),batch_size=16,num_workers=1,prefetch_factor=4)); av=None; s=0
while time.time()<TE:
    s+=1; q=(time.time()-T0)/(TE-T0); [g.update(lr=4e-3*min(1,s/30)*(.5+.5*math.cos(math.pi*min(1,q)))+4e-5) for g in opt.param_groups]
    x,h,ng,rg,wt,cl=next(dl); x=x.float()/127.5-1
    with torch.no_grad(): f=trunk(n,x); want=t.k2(t.k1(trunk(t,x)))
    y=n.k2(n.k1(f)); ig=cl==14; cl=cl.clone(); cl[ig]=-100; w=torch.full(cl.shape,.12); w[(cl>=1)&(cl<=12)]=1; w[cl==13]=.3; w[ig]=.1
    ld=(-(F.softmax(want,1)*F.log_softmax(y,1)).sum(1)*w).sum()/w.sum(); cw=torch.ones(14); cw[0]=.15; cw[13]=.35; lc=F.cross_entropy(y,cl,weight=cw,ignore_index=-100); L=ld+.15*lc
    opt.zero_grad(); L.backward(); torch.nn.utils.clip_grad_norm_(ps,5.); opt.step(); k=min(.99,(1+s)/(20+s))
    with torch.no_grad():
        for a,b in zip(k_ema.state_dict().values(),torch.nn.ModuleList([n.k1,n.k2]).state_dict().values()):
            a.mul_(k).add_(b,alpha=1-k) if a.dtype.is_floating_point else a.copy_(b)
    z=[float(ld),float(lc)]; av=z if av is None else [a*.97+b*.03 for a,b in zip(av,z)]
    if s%25==0: print(s,f'{time.time()-T0:.0f}s teacher %.4f labels %.4f'%tuple(av),flush=True)
sd=n.state_dict(); 
for i,nm in enumerate(('k1','k2')):
    for k,v in k_ema[i].state_dict().items(): sd[f'{nm}.{k}']=v
torch.save(sd,OUT); print('done',s)
