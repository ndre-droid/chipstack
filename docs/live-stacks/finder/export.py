# usage: python3 export.py net.pt ../../../src/eye/finder.bin      the order of the numbers is the order in src/eye/finder.c
# folds the batch norms into the convolutions and writes one flat list of numbers
import sys,os,torch,numpy as np; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from net import Net
def fold(c,b):
    s=b.weight/torch.sqrt(b.running_var+b.eps); return (c.weight*s[:,None,None,None]).detach().numpy(),(b.bias-b.running_mean*s).detach().numpy()
def pw(w,b,pad=None): # [out][in] -> [block][in][8]
    w=w.reshape(w.shape[0],-1); 
    if pad: w=np.pad(w,((0,pad-w.shape[0]),(0,0))); b=np.pad(b,(0,pad-b.shape[0]))
    return np.concatenate([w[o:o+8].T.reshape(-1) for o in range(0,w.shape[0],8)]+[b])
def dw(w,b): return np.concatenate([w[:,0].transpose(1,2,0).reshape(-1),b])
def flat(n):
    n.eval(); L=[]; w,b=fold(n.stem.c,n.stem.b); L.append(np.concatenate([w.transpose(2,3,1,0).reshape(-1),b])); D=lambda m:L.append(dw(*fold(m.c,m.b))); P=lambda m:L.append(pw(*fold(m.c,m.b)))
    def B(m): D(m.d);P(m.p)
    for d,bs in ((n.d1,n.b1),(n.d2,n.b2),(n.d3,n.b3),(n.d4,n.b4)): D(d.d);P(d.p);[B(x) for x in bs]
    L.append(pw(n.ctx.weight.detach().numpy(),n.ctx.bias.detach().numpy()))
    for u,l,t in ((n.u4,n.l3,n.t3),(n.u3,n.l2,n.t2),(n.u2,n.l1,n.t1)): P(u);P(l);B(t)
    P(n.h); L.append(pw(n.out.weight.detach().numpy(),n.out.bias.detach().numpy(),16)); P(n.k1); L.append(pw(n.k2.weight.detach().numpy(),n.k2.bias.detach().numpy(),16)); return np.concatenate(L).astype('f4')
if __name__=='__main__':
    n=Net(); n.load_state_dict(torch.load(sys.argv[1])); f=flat(n); f.astype('<f2').tofile(sys.argv[2]); print(len(f),'numbers')
