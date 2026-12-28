# usage: DATA=folder python3 train.py <most steps> <out.pt> <learning rate> [start.pt] [hours]     (pip install torch opencv-python)
import sys,os,time,math,copy; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import torch, torch.nn.functional as F
from net import HEAT,REG,Net,warm; from data import Set
STEPS=int(sys.argv[1]); OUT=sys.argv[2]; B=16; LR=float(sys.argv[3]) if len(sys.argv)>3 else 3e-3; INIT=sys.argv[4] if len(sys.argv)>4 else None
torch.set_num_threads(2); n=Net(); 
if INIT: warm(n,INIT)
ema=copy.deepcopy(n).eval(); [p.requires_grad_(False) for p in ema.parameters()]
dec=[p for p in n.parameters() if p.ndim>1]; oth=[p for p in n.parameters() if p.ndim<=1]; opt=torch.optim.AdamW([dict(params=dec,weight_decay=2e-4),dict(params=oth,weight_decay=0)],lr=LR,betas=(.9,.98))
T0=time.time(); TE=T0+3600*float(sys.argv[5] if len(sys.argv)>5 else 3)  # so many hours, whatever the machine makes of them
sch=torch.optim.lr_scheduler.LambdaLR(opt,lambda s: min(1,(s+1)/60)*(.5+.5*math.cos(math.pi*min(1,max(0,time.time()-T0)/(TE-T0))))+.01)
dl=iter(torch.utils.data.DataLoader(Set(os.environ.get('DATA','data'),seed=int(os.environ.get("SEED","1"))),batch_size=B,num_workers=1,prefetch_factor=4)); t0=time.time(); av=[0]*7
def loss(y,h,ng,rg,wt,cl):
    p=torch.sigmoid(y[:,:HEAT].float()).clamp(1e-4,1-1e-4); pos=(h>.9999).float(); np=pos.sum().clamp(min=1); neg=(1-h)**4*(1-pos)*ng[:,None]
    lh=-(pos*(1-p)**2*torch.log(p)+neg*p**2*torch.log(1-p)).sum()/np; r=y[:,HEAT:HEAT+REG]; l1=F.smooth_l1_loss(r,rg,reduction='none',beta=.05)*wt
    lr=l1[:,:4].sum()/wt[:,:4].sum().clamp(min=1)*4; lw=l1[:,4].sum()/wt[:,4].sum().clamp(min=1); lo=l1[:,5:9].sum()/wt[:,5:9].sum().clamp(min=1)*4; ln=l1[:,9].sum()/wt[:,9].sum().clamp(min=1)
    ig=cl==14; cl=cl.clone(); cl[ig]=-100; w=torch.ones(14); w[0]=.15; w[13]=.35; lc=F.cross_entropy(y[:,HEAT+REG:],cl,weight=w,ignore_index=-100)
    chip=(cl>=1)&(cl<=12); ac=(y[:,HEAT+REG+1:HEAT+REG+13].argmax(1)[chip]==cl[chip]-1).float().mean() if chip.any() else torch.tensor(0.)
    return lh+1.2*lr+2.*lw+.6*lo+.3*ln+1.3*lc,(lh,lr,lw,lo,ln,lc,ac)
for s in range(1,STEPS+1):
    if time.time()>TE: torch.save(ema.state_dict(),OUT); print('time is up',s); break
    x,h,ng,rg,wt,cl=next(dl); y=n(x.float()/127.5-1); l,parts=loss(y,h,ng,rg,wt,cl); opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(n.parameters(),5.); opt.step(); sch.step()
    k=min(.998,(1+s)/(20+s))
    with torch.no_grad():
        for a,b in zip(ema.state_dict().values(),n.state_dict().values()):
            if a.dtype.is_floating_point: a.mul_(k).add_(b,alpha=1-k)
            else: a.copy_(b)
    av=[a*.97+float(b)*.03 if s>1 else float(b) for a,b in zip(av,parts)]
    if s%50==0 or s==5: print(s,f'{time.time()-t0:.0f}s','heat %.3f pos %.4f width %.4f off %.4f n %.3f col %.3f right %.3f'%tuple(av),flush=True)
    if s%250==0 or s==STEPS: torch.save(ema.state_dict(),OUT+'.tmp'); os.replace(OUT+'.tmp',OUT)
