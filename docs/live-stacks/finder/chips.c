// Tables with chip stacks, quick and with every answer known. gcc -O3 -march=native -ffast-math -shared -fPIC chips.c -o chips.so -lm
#include <math.h>
#include <stdint.h>
#include <string.h>
typedef struct { float x,y,z; } V;
static inline V v3(float a,float b,float c){V r={a,b,c};return r;}
static inline V add(V a,V b){return v3(a.x+b.x,a.y+b.y,a.z+b.z);}
static inline V sub(V a,V b){return v3(a.x-b.x,a.y-b.y,a.z-b.z);}
static inline V mul(V a,float s){return v3(a.x*s,a.y*s,a.z*s);}
static inline V had(V a,V b){return v3(a.x*b.x,a.y*b.y,a.z*b.z);}
static inline float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
static inline V norm(V a){return mul(a,1/sqrtf(dot(a,a)+1e-20f));}
static inline V cross(V a,V b){return v3(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);}
static inline float mix(float a,float b,float t){return a+(b-a)*t;}
static inline float clamp01(float x){return x<0?0:x>1?1:x;}
static inline float sstep(float a,float b,float x){float t=clamp01((x-a)/(b-a));return t*t*(3-2*t);}
static inline uint32_t hashu(uint32_t x){x^=x>>16;x*=0x7feb352du;x^=x>>15;x*=0x846ca68bu;x^=x>>16;return x;}
static inline float h01(uint32_t x){return hashu(x)*(1/4294967296.f);}
typedef struct { uint32_t s; } Rng;
static inline float rnd(Rng*r){uint32_t x=r->s;x^=x<<13;x^=x>>17;x^=x<<5;r->s=x;return x*(1/4294967296.f);}

/* one chip of an upright stack */
typedef struct { float x,y,z0,rot,gap,ph,r,g,b; int32_t style,seed; } Chip;           // 11
typedef struct { float cx,cy,rad,T,R; int32_t first,n; } Stack;                          // 7 (upright, z from 0)
/* anything else: kind 0 oriented cylinder (loose chip if chip=1), 1 box, 2 capsule */
typedef struct { float c[3],ax[3],ay[3],az[3],h[3],col[3],col2[3],spec; int32_t kind,chip,tex,seed; } Prim; // 23
typedef struct { float p[3],col[3],rad; } Light;
typedef struct { float o[3],rx[3],ry[3],rz[3]; float f,cx,cy,lens,focus; } Cam;            // x right, y down, z forward
typedef struct { V p,n,alb; float t,spec; int stack,chip,part; } Hit;

static const float *TT; static int TW; static float TS,TX,TY,TA_c,TA_s,FEXT; static const float *EV; static int EW,EH; static float EVk;
static const Chip*CH; static const Stack*ST; static int NS; static const Prim*PR; static int NP; static const Light*LI; static int NL; static float AMB[6]; static int DECO; static float GOLD[3];

static void tex(const float*t,int w,int h,float u,float v,float*o){
  u=u-floorf(u);v=v-floorf(v);float x=u*w-.5f,y=v*h-.5f;int x0=floorf(x),y0=floorf(y);float fx=x-x0,fy=y-y0;int x1=(x0+1)%w,y1=(y0+1)%h;x0=(x0+w)%w;y0=(y0+h)%h;
  const float*a=t+3*(y0*w+x0),*b=t+3*(y0*w+x1),*c=t+3*(y1*w+x0),*d=t+3*(y1*w+x1);
  for(int i=0;i<3;i++)o[i]=mix(mix(a[i],b[i],fx),mix(c[i],d[i],fx),fy);
}
/* upright cylinder at (cx,cy): returns t, part 1 side, 2 cap */
static inline float upcyl(V o,V d,float cx,float cy,float R,float z0,float z1,int*part){
  float ox=o.x-cx,oy=o.y-cy,a=d.x*d.x+d.y*d.y,b=ox*d.x+oy*d.y,c=ox*ox+oy*oy-R*R,D=b*b-a*c;
  if(D<=0||a<1e-12f)return 1e9f; float s=sqrtf(D),t0=(-b-s)/a,t1=(-b+s)/a;
  float iz=fabsf(d.z)>1e-9f?1/d.z:1e9f,za=(z0-o.z)*iz,zb=(z1-o.z)*iz,zn=za<zb?za:zb,zf=za<zb?zb:za;
  float n=t0>zn?t0:zn,f=t1<zf?t1:zf; if(n>=f||n<1e-5f)return 1e9f; *part=t0>zn?1:2; return n;
}
static float deco(float x,float y,int style,int seed){ // printed lines on the face, 0..1; x,y in radii
  float r=sqrtf(x*x+y*y),m=0; int k=style%5;
  if(k==0)return 0;
  if(k==1){float a=.55f+.3f*h01(seed),b=.3f+.2f*h01(seed+1);m=fmaxf(1-sstep(.018f,.035f,fabsf(r-a)),1-sstep(.014f,.03f,fabsf(r-b)));if(fabsf(x)<.28f&&fabsf(y)<.12f&&h01((int)(x*14+40)+97*(int)(y*14+40)+seed)<.5f)m=1;return m;}
  if(k==4){float a=atan2f(y,x)*(4/3.14159f);a-=floorf(a);if(r>.72f&&a<.5f)return 1;return 1-sstep(.015f,.03f,fabsf(r-.5f));}
  // lines that run to the rim: a star polygon, a ring, a frame, a plate in the middle
  int N=k==2?8:6+seed%5,sk=k==2?3:2+(seed>>3)%2; float lw=.022f+.012f*h01(seed+5);
  for(int i=0;i<N;i++){float a0=6.28318f*i/N,a1=6.28318f*(i+sk)/N,x0=cosf(a0),y0=sinf(a0),dx=cosf(a1)-x0,dy=sinf(a1)-y0,l=1/sqrtf(dx*dx+dy*dy);float e=fabsf((x-x0)*dy-(y-y0)*dx)*l;if(e<lw*1.6f)m=fmaxf(m,1-sstep(lw,lw*1.6f,e));}
  float q=.66f; m=fmaxf(m,1-sstep(lw,lw*1.6f,fabsf(r-q)));
  float mx=fmaxf(fabsf(x),fabsf(y)); m=fmaxf(m,1-sstep(lw,lw*1.6f,fabsf(mx-.7f)));
  if(r<.6f){float z=fmodf((fabsf(x)+fabsf(y)*1.3f)*18,1.f);if(r>.3f&&z<.35f)m=fmaxf(m,.8f);} 
  if(fabsf(x)<.5f&&fabsf(y)<.13f){m=(fabsf(y)>.11f||fabsf(x)>.48f)?1:0;if(fabsf(y)<.06f&&h01((int)(x*22+40)*31+seed)<.5f)m=1;}
  return m;
}
static void chipskin(Hit*H,float phi,float u,float T,float R,const Chip*c,int isTop,int isBottom,V side,V up){ // side of a chip
  float cz=.15f,k=0; V n=side; float d=fminf(u,1-u)*T*1000; // mm to the next seam
  if(u>1-cz)k=(u-1+cz)/cz;else if(u<cz)k=-(cz-u)/cz; k*=1.05f; n=norm(add(mul(side,cosf(k)),mul(up,sinf(k)))); H->n=n;
  float w=c->gap*(.35f+.65f*(.5f+.5f*sinf(phi+c->ph)))*(.8f+.4f*sinf(3*phi+c->ph*2)); int open=(u>.5f&&isTop); // top corner of the top chip has no gap
  float dark=open?1:.07f+.93f*sstep(w*.35f,w+.10f,d); V a=v3(c->r,c->g,c->b);
  int st=c->style; 
  if((st/10)%2){ // chips with coloured blocks on the edge
    float q=phi*(4+c->seed%5)/6.28318f; q-=floorf(q); if(q<.4f)a=(c->seed>>4)&1?v3(.8f,.78f,.7f):v3(.05f,.06f,.1f);
  } else if(d<.55f&&st%5>=2){ // printed lines that end on the corner
    float q=phi*16/6.28318f; int i=floorf(q); q=fabsf(q-i-.5f)*6.28318f/16*R*1000; if(q<1.1f&&h01(c->seed*131+i*7+(u>.5f))<.45f)a=v3(GOLD[0],GOLD[1],GOLD[2]);
  }
  float sc=1+.05f*sinf(phi*7+c->seed)+.03f*(h01((int)(phi*60)+c->seed*977)-.5f); H->alb=mul(a,dark*sc);
}
static int trace(V o,V d,float tmax,Hit*H,int any){
  float best=tmax; int hs=-1,hc=-1,hp=0,pr=-1; 
  for(int s=0;s<NS;s++){const Stack*S=ST+s;int p;float h=S->n*S->T;
    float ox=o.x-S->cx,oy=o.y-S->cy,a=d.x*d.x+d.y*d.y+1e-12f,b=ox*d.x+oy*d.y,c=ox*ox+oy*oy-S->rad*S->rad,D=b*b-a*c; if(D<=0)continue;
    float sq=sqrtf(D),t0=(-b-sq)/a,t1=(-b+sq)/a; float iz=fabsf(d.z)>1e-9f?1/d.z:1e9f,za=-o.z*iz,zb=(h-o.z)*iz; if(za>zb){float q=za;za=zb;zb=q;} if(za>t0)t0=za; if(zb<t1)t1=zb; if(t0<0)t0=0; if(t0>=t1||t0>=best)continue;
    float zA=o.z+t0*d.z,zB=o.z+t1*d.z; int i0=floorf(fminf(zA,zB)/S->T-.01f),i1=floorf(fmaxf(zA,zB)/S->T+.01f); if(i0<0)i0=0; if(i1>S->n-1)i1=S->n-1;
    for(int i=i0;i<=i1;i++){const Chip*c=CH+S->first+i; float t=upcyl(o,d,c->x,c->y,S->R,c->z0,c->z0+S->T,&p); if(t<best){best=t;hs=s;hc=i;hp=p;pr=-1;if(any)return 1;}}
  }
  for(int q=0;q<NP;q++){const Prim*P=PR+q; V rel=sub(o,v3(P->c[0],P->c[1],P->c[2])); V X=v3(P->ax[0],P->ax[1],P->ax[2]),Y=v3(P->ay[0],P->ay[1],P->ay[2]),Z=v3(P->az[0],P->az[1],P->az[2]);
    float bb=dot(rel,d),rr=P->h[0]*P->h[0]+P->h[1]*P->h[1]+P->h[2]*P->h[2]; if(P->kind==2)rr=(P->h[0]+P->h[2])*(P->h[0]+P->h[2]); if(dot(rel,rel)-bb*bb>rr)continue;
    V lo=v3(dot(rel,X),dot(rel,Y),dot(rel,Z)),ld=v3(dot(d,X),dot(d,Y),dot(d,Z)); int p=1; float t=1e9f;
    if(P->kind==0)t=upcyl(lo,ld,0,0,P->h[0],-P->h[2],P->h[2],&p);
    else if(P->kind==1){float n=-1e9f,f=1e9f;float*L=&lo.x,*M=&ld.x;for(int i=0;i<3;i++){float iv=fabsf(M[i])>1e-9f?1/M[i]:1e9f,a=(-P->h[i]-L[i])*iv,b=(P->h[i]-L[i])*iv;if(a>b){float w=a;a=b;b=w;}if(a>n){n=a;p=3+i;}if(b<f)f=b;}if(n<f&&n>1e-5f)t=n;}
    else {float r=P->h[0],hz=P->h[2]; t=upcyl(lo,ld,0,0,r,-hz,hz,&p); if(p==2)t=1e9f; for(int s=-1;s<=1;s+=2){V c=sub(lo,v3(0,0,s*hz));float b=dot(c,ld),D=b*b-dot(c,c)+r*r;if(D>0){float q2=-b-sqrtf(D);if(q2>1e-5f&&q2<t){t=q2;p=s<0?6:7;}}}}
    if(t<best){best=t;pr=q;hp=p;hs=-1;if(any)return 1;}
  }
  float tt=1e9f; if(d.z<-1e-6f){tt=-o.z/d.z; V p=add(o,mul(d,tt)); if(fabsf(p.x)>FEXT||fabsf(p.y)>FEXT*.8f+.2f)tt=1e9f;}
  if(any)return tt>1e-4f&&tt<best;
  if(tt<best&&tt>1e-5f){H->t=tt;H->p=add(o,mul(d,tt));H->n=v3(0,0,1);H->stack=-1;H->chip=0;H->part=0;float c[3];float x=H->p.x*TA_c-H->p.y*TA_s,y=H->p.x*TA_s+H->p.y*TA_c;tex(TT,TW,TW,x/TS+TX,y/TS+TY,c);float g=.9f+.2f*h01((int)(H->p.x*4000)+7919*(int)(H->p.y*4000));H->alb=v3(c[0]*g,c[1]*g,c[2]*g);H->spec=.03f;return 1;}
  if(best>=tmax)return 0;
  H->t=best;H->p=add(o,mul(d,best));H->spec=.10f;
  if(hs>=0){const Stack*S=ST+hs;const Chip*c=CH+S->first+hc;H->stack=hs;H->chip=hc;H->part=hp;float lx=H->p.x-c->x,ly=H->p.y-c->y;
    if(hp==1){V sd=v3(lx/S->R,ly/S->R,0);chipskin(H,atan2f(ly,lx)-c->rot+12.566f,clamp01((H->p.z-c->z0)/S->T),S->T,S->R,c,hc==S->n-1,hc==0,sd,v3(0,0,1));}
    else {H->n=v3(0,0,d.z<0?1:-1);float cs=cosf(c->rot),sn=sinf(c->rot),x=(lx*cs+ly*sn)/S->R,y=(-lx*sn+ly*cs)/S->R,m=deco(x,y,c->style%5==0?0:c->style,c->seed%7+DECO);if(x*x+y*y>.965f)H->n=norm(v3(lx/S->R*.6f,ly/S->R*.6f,1));H->alb=v3(mix(c->r,GOLD[0],m),mix(c->g,GOLD[1],m),mix(c->b,GOLD[2],m));}
    return 1;}
  const Prim*P=PR+pr; V X=v3(P->ax[0],P->ax[1],P->ax[2]),Y=v3(P->ay[0],P->ay[1],P->ay[2]),Z=v3(P->az[0],P->az[1],P->az[2]);V rel=sub(H->p,v3(P->c[0],P->c[1],P->c[2]));V l=v3(dot(rel,X),dot(rel,Y),dot(rel,Z));
  H->stack=-2;H->chip=pr;H->part=0;H->spec=P->spec;V a=v3(P->col[0],P->col[1],P->col[2]);
  if(P->kind==0){ if(P->chip){Chip c={0,0,0,0,.12f,0,P->col[0],P->col[1],P->col[2],P->tex,P->seed};if(hp==1){V sd=add(mul(X,l.x/P->h[0]),mul(Y,l.y/P->h[0]));chipskin(H,atan2f(l.y,l.x)+12.566f,clamp01(l.z/(2*P->h[2])+.5f),2*P->h[2],P->h[0],&c,0,0,sd,Z);return 1;}float m=deco(l.x/P->h[0],l.y/P->h[0],P->tex,P->seed%7+DECO);a=v3(mix(a.x,GOLD[0],m),mix(a.y,GOLD[1],m),mix(a.z,GOLD[2],m));}
    H->n=hp==1?add(mul(X,l.x/P->h[0]),mul(Y,l.y/P->h[0])):mul(Z,l.z>0?1:-1);
    if(!P->chip&&P->tex==1&&hp==1){float s=sinf(l.z*900+P->seed);if(s>.2f)a=v3(P->col2[0],P->col2[1],P->col2[2]);} // bands: something ribbed that is not a stack
    if(!P->chip&&P->tex==2&&hp==1){if(fabsf(l.z)<P->h[2]*.5f)a=v3(P->col2[0],P->col2[1],P->col2[2]);}
  } else if(P->kind==1){int i=hp-3;V N=i==0?X:i==1?Y:Z;float s=i==0?l.x:i==1?l.y:l.z;H->n=mul(N,s>0?1:-1);
    if(P->tex==1&&i==2){float x=l.x/P->h[0],y=l.y/P->h[1];int gx=floorf((x+1)*3.5f),gy=floorf((y+1)*4.5f);float fx=(x+1)*3.5f-gx-.5f,fy=(y+1)*4.5f-gy-.5f;if(h01(gx*13+gy*57+P->seed)<.4f&&fx*fx+fy*fy<.09f)a=v3(P->col2[0],P->col2[1],P->col2[2]);}
    if(P->tex==2&&i==2){float x=l.x/P->h[0]*9,y=l.y/P->h[1]*12;if(((int)floorf(x+y)+(int)floorf(x-y+50))&1)a=v3(P->col2[0],P->col2[1],P->col2[2]);}
    if(P->tex==3&&i!=2){float s2=sinf(l.z*2600);a=mul(a,.75f+.25f*s2);}
  } else {if(hp==1)H->n=add(mul(X,l.x/P->h[0]),mul(Y,l.y/P->h[0]));else{float s=hp==6?-1:1;V c=sub(l,v3(0,0,s*P->h[2]));H->n=norm(add(add(mul(X,c.x),mul(Y,c.y)),mul(Z,c.z)));}}
  H->alb=a;return 1;
}
static V shade(V o,V d,Rng*r,int*sid,int*cid,int*part){
  Hit H; if(!trace(o,d,1e8f,&H,0)){*sid=-3;*cid=0;*part=0;float az=atan2f(d.x,d.y)/6.28318f*2.2f+.5f,el=.5f-d.z*1.1f;float c[3];tex(EV,EW,EH,az,el<0.01f?0.01f:el>.99f?.99f:el,c);return v3(c[0]*EVk,c[1]*EVk,c[2]*EVk);}
  *sid=H.stack;*cid=H.chip;*part=H.part; V n=H.n; if(dot(n,d)>0)n=mul(n,-1); V p=add(H.p,mul(n,2e-5f)); 
  // ambient, with one ray that finds out whether there is something close by
  float u1=rnd(r),u2=6.28318f*rnd(r),s1=sqrtf(u1),c1=sqrtf(1-u1); V T=norm(fabsf(n.z)<.9f?cross(n,v3(0,0,1)):cross(n,v3(1,0,0))),B=cross(n,T); V w=add(add(mul(T,s1*cosf(u2)),mul(B,s1*sinf(u2))),mul(n,c1)); Hit A; float ao=trace(p,w,.09f,&A,1)?.18f:1.f;
  float g=.5f+.5f*n.z; V amb=v3(mix(AMB[0],AMB[3],g),mix(AMB[1],AMB[4],g),mix(AMB[2],AMB[5],g)); V c=had(H.alb,mul(amb,ao));
  int k=(int)(rnd(r)*NL); if(k>=NL)k=NL-1; const Light*L=LI+k; float a1=rnd(r)*2-1,a2=6.28318f*rnd(r),q=sqrtf(1-a1*a1); V lp=v3(L->p[0]+L->rad*q*cosf(a2),L->p[1]+L->rad*q*sinf(a2),L->p[2]+L->rad*a1); V l=sub(lp,p); float dl=sqrtf(dot(l,l)); l=mul(l,1/dl); float nl=dot(n,l);
  if(nl>0){Hit S;if(!trace(p,l,dl,&S,1)){float e=NL/(dl*dl)*nl; V hv=norm(sub(l,d)); float nh=fmaxf(0,dot(n,hv)),sp=H.spec*(1+3*powf(1-fmaxf(0,-dot(d,n)),4))*powf(nh,28)*2.2f; V lc=v3(L->col[0],L->col[1],L->col[2]); c=add(c,mul(had(add(H.alb,v3(sp,sp,sp)),lc),e));}}
  return c;
}
/* out: rgb linear float w*h*3; ids int16 w*h*3 (stack, chip, part) of the middle sample */
void render(int w,int h,int spp,uint32_t seed,const Cam*C,const Chip*ch,const Stack*st,int ns,const Prim*pr,int np,const Light*li,int nl,const float*amb,const float*gold,int decoseed,
            const float*tt,int tw,float ts,float tx,float ty,float ta,float fext,const float*ev,int ew,int eh,float evk,float*rgb,int16_t*ids){
  CH=ch;ST=st;NS=ns;PR=pr;NP=np;LI=li;NL=nl;memcpy(AMB,amb,24);memcpy(GOLD,gold,12);DECO=decoseed;TT=tt;TW=tw;TS=ts;TX=tx;TY=ty;TA_c=cosf(ta);TA_s=sinf(ta);FEXT=fext;EV=ev;EW=ew;EH=eh;EVk=evk;
  V O=v3(C->o[0],C->o[1],C->o[2]),X=v3(C->rx[0],C->rx[1],C->rx[2]),Y=v3(C->ry[0],C->ry[1],C->ry[2]),Z=v3(C->rz[0],C->rz[1],C->rz[2]); int sq=spp==1?1:spp<=4?2:3;
  for(int y=0;y<h;y++)for(int x=0;x<w;x++){Rng r={hashu(seed+y*7919u*31u+x*101u)|1};V s=v3(0,0,0);int a,b,c;
    for(int k=0;k<sq*sq;k++){float px=x+(k%sq+rnd(&r))/sq,py=y+(k/sq+rnd(&r))/sq; V d=add(add(mul(X,(px-C->cx)/C->f),mul(Y,(py-C->cy)/C->f)),Z); V o=O; if(C->lens>0){float q=C->lens*sqrtf(rnd(&r)),e=6.28318f*rnd(&r);V off=add(mul(X,q*cosf(e)),mul(Y,q*sinf(e)));V fp=add(O,mul(d,C->focus));o=add(O,off);d=sub(fp,o);} V q=shade(o,norm(d),&r,&a,&b,&c); float m=fmaxf(q.x,fmaxf(q.y,q.z)); if(m>4)q=mul(q,4/m); s=add(s,q); if(k==0){ids[3*(y*w+x)]=a;ids[3*(y*w+x)+1]=b;ids[3*(y*w+x)+2]=c;}}
    float f=1.f/(sq*sq); rgb[3*(y*w+x)]=s.x*f;rgb[3*(y*w+x)+1]=s.y*f;rgb[3*(y*w+x)+2]=s.z*f;}
}
