# The network: CenterNet style, one map a quarter of the size of the picture.
import torch, torch.nn as nn, torch.nn.functional as F
HEAT,REG,CLS=3,10,14   # centre, top, bottom | to top, to bottom (4), log width, offsets of top and bottom (4), log count | background, 12 colours, face
class PW(nn.Module):
    def __init__(s,a,b,relu=True): super().__init__(); s.c=nn.Conv2d(a,b,1,bias=False); s.b=nn.BatchNorm2d(b); s.r=relu
    def forward(s,x): x=s.b(s.c(x)); return F.relu(x) if s.r else x
class DW(nn.Module):
    def __init__(s,a,k=3,st=1): super().__init__(); s.c=nn.Conv2d(a,a,k,st,k//2,groups=a,bias=False); s.b=nn.BatchNorm2d(a)
    def forward(s,x): return F.relu(s.b(s.c(x)))
class Block(nn.Module):
    def __init__(s,a,k=3): super().__init__(); s.d=DW(a,k); s.p=PW(a,a,False)
    def forward(s,x): return F.relu(x+s.p(s.d(x)))
class Down(nn.Module):
    def __init__(s,a,b,k=3): super().__init__(); s.d=DW(a,k,2); s.p=PW(a,b)
    def forward(s,x): return s.p(s.d(x))
class Stem(nn.Module):
    def __init__(s,b): super().__init__(); s.c=nn.Conv2d(3,b,3,2,1,bias=False); s.b=nn.BatchNorm2d(b)
    def forward(s,x): return F.relu(s.b(s.c(x)))
class Trunk(nn.Module):
    def __init__(s,c=(16,32,64,112,160),u=(64,64,40),n=(2,3,4,3)):
        super().__init__(); s.stem=Stem(c[0]); s.d1=Down(c[0],c[1]); s.b1=nn.Sequential(*[Block(c[1]) for _ in range(n[0])]); s.d2=Down(c[1],c[2]); s.b2=nn.Sequential(*[Block(c[2],5 if i else 3) for i in range(n[1])])
        s.d3=Down(c[2],c[3]); s.b3=nn.Sequential(*[Block(c[3],5) for _ in range(n[2])]); s.d4=Down(c[3],c[4]); s.b4=nn.Sequential(*[Block(c[4],5) for _ in range(n[3])]); s.ctx=nn.Linear(c[4],c[4])
        s.u4=PW(c[4],u[0],False); s.l3=PW(c[3],u[0],False); s.t3=Block(u[0],5); s.u3=PW(u[0],u[1],False); s.l2=PW(c[2],u[1],False); s.t2=Block(u[1],5); s.u2=PW(u[1],u[2],False); s.l1=PW(c[1],u[2],False); s.t1=Block(u[2],5); s.h=PW(u[2],u[2]+8); s.out=nn.Conv2d(u[2]+8,HEAT+REG+CLS,1)
        nn.init.constant_(s.out.bias[:HEAT],-3.5)
    def forward(s,x):
        a=s.b1(s.d1(s.stem(x))); b=s.b2(s.d2(a)); c=s.b3(s.d3(b)); d=s.b4(s.d4(c)); d=F.relu(d+s.ctx(d.mean((2,3)))[:,:,None,None])
        up=lambda q: F.interpolate(q,scale_factor=2,mode='nearest')
        c=s.t3(F.relu(up(s.u4(d))+s.l3(c))); b=s.t2(F.relu(up(s.u3(c))+s.l2(b))); a=s.t1(F.relu(up(s.u2(b))+s.l1(a))); return s.out(s.h(a))

KH=40
class Net(Trunk):
    # the colours get a branch of their own that sees the picture itself: what a cell looks like, and what the whole picture looks like
    def __init__(s):
        super().__init__(); s.out=nn.Conv2d(48,HEAT+REG,1); s.k1=PW(48+6,KH); s.k2=nn.Conv2d(KH,CLS,1); nn.init.constant_(s.out.bias[:HEAT],-3.5)
    def forward(s,x):
        a=s.b1(s.d1(s.stem(x))); b=s.b2(s.d2(a)); c=s.b3(s.d3(b)); d=s.b4(s.d4(c)); d=F.relu(d+s.ctx(d.mean((2,3)))[:,:,None,None])
        up=lambda q: F.interpolate(q,scale_factor=2,mode='nearest')
        c=s.t3(F.relu(up(s.u4(d))+s.l3(c))); b=s.t2(F.relu(up(s.u3(c))+s.l2(b))); a=s.t1(F.relu(up(s.u2(b))+s.l1(a))); h=s.h(a)
        l=torch.log(F.avg_pool2d(x,4)*.5+.53); g=l.mean((2,3),keepdim=True).expand_as(l)
        return torch.cat([s.out(h),s.k2(s.k1(torch.cat([h,l,g],1)))],1)
def warm(n,path):
    sd=torch.load(path); 
    if 'k1.c.weight' in sd: n.load_state_dict(sd); return n
    sd['out.weight']=sd['out.weight'][:HEAT+REG]; sd['out.bias']=sd['out.bias'][:HEAT+REG]; miss=n.load_state_dict(sd,strict=False); print('new:',[k for k in miss.missing_keys if 'num' not in k]); return n
