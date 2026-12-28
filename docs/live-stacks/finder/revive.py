# finder.bin back into a network that can go on learning: python3 revive.py finder.bin out.pt <folder with tables>
# The numbers in the app have their batch norms folded in. Unfolded again with the means and spreads that the
# layers really have on the pictures it will learn from, it answers exactly as before and learns like a normal one.
import sys,torch,numpy as np
from net import Net; from data import Set
n=Net(); n.eval(); f=torch.from_numpy(np.fromfile(sys.argv[1],'<f2').astype('f4')); at=0
def take(k):
    global at; v=f[at:at+k]; at+=k; return v
def conv(c,b):   # as export.py's w.transpose(2,3,1,0)
    o,i,h,w=c.weight.shape; c.weight.data=take(o*i*h*w).reshape(h,w,i,o).permute(3,2,0,1).contiguous(); b.bias.data=take(o).clone(); one(b)
def one(b): b.weight.data.fill_(1); b.running_mean.fill_(0); b.running_var.fill_(1-b.eps)
def dw(m): a,_,h,w=m.c.weight.shape; m.c.weight.data=take(a*h*w).reshape(h,w,a).permute(2,0,1)[:,None].contiguous(); m.b.bias.data=take(a).clone(); one(m.b)
def blocks(o,i,pad=None):
    p=pad or o; w=torch.empty(p,i)
    for q in range(0,p,8): w[q:q+8]=take(i*8).reshape(i,8).T
    return w[:o].contiguous(),take(p)[:o].clone()
def pw(m): o,i=m.c.weight.shape[:2]; w,b=blocks(o,i); m.c.weight.data=w[:,:,None,None].contiguous(); m.b.bias.data=b; one(m.b)
def B(m): dw(m.d); pw(m.p)
with torch.no_grad():
    conv(n.stem.c,n.stem.b)
    for d,bs in ((n.d1,n.b1),(n.d2,n.b2),(n.d3,n.b3),(n.d4,n.b4)):
        dw(d.d); pw(d.p); [B(x) for x in bs]
    w,b=blocks(*n.ctx.weight.shape); n.ctx.weight.data=w; n.ctx.bias.data=b
    for u,l,t in ((n.u4,n.l3,n.t3),(n.u3,n.l2,n.t2),(n.u2,n.l1,n.t1)): pw(u); pw(l); B(t)
    pw(n.h); w,b=blocks(n.out.weight.shape[0],n.out.weight.shape[1],16); n.out.weight.data=w[:,:,None,None].contiguous(); n.out.bias.data=b
    pw(n.k1); w,b=blocks(n.k2.weight.shape[0],n.k2.weight.shape[1],16); n.k2.weight.data=w[:,:,None,None].contiguous(); n.k2.bias.data=b
assert at==len(f),(at,len(f)); print(at,'numbers read')
# what every layer puts out before its norm, on pictures like the ones to come
it=iter(Set(sys.argv[3],seed=3)); X=torch.stack([next(it)[0] for _ in range(48)]).float()/127.5-1
with torch.no_grad(): y0=n(X[:4]).clone()
BN=[m for m in n.modules() if isinstance(m,torch.nn.BatchNorm2d)]; S={}
hs=[m.register_forward_hook(lambda m,i,o: S.__setitem__(m,(i[0].mean((0,2,3)),i[0].var((0,2,3))))) for m in BN]
with torch.no_grad(): n(X)
[h.remove() for h in hs]
with torch.no_grad():
    for m in BN: mu,v=S[m]; m.running_mean.copy_(mu); m.running_var.copy_(v); m.weight.copy_(torch.sqrt(v+m.eps)); m.bias.add_(mu)
    y1=n(X[:4]); print('same answer as before: largest difference',float((y0-y1).abs().max()),'of',float(y0.abs().max()))
torch.save(n.state_dict(),sys.argv[2])
