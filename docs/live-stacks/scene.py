# Photorealistic test photos of ceramic chip stacks (39 x 3.3 mm, solid colours, rounded edge).
# usage: OUTDIR=out python3 scene.py side|pan|top <seed> <n>      (pip install bpy)
#   side: photo of one player's stacks. LOW=1.5 HIGH=11 (degrees) for a phone held low; without
#         them a mix from 8 to 42. This is what train.py learns from.
#   pan:  from the middle of the table   top: from above (TOPH=0.7 metres)
# writes <seed>.png plus truth_<seed>.json with the real counts, and for "side" where every
# stack stands in the picture (0..1000 on both axes) and where its seams are
import bpy, sys, math, random, json, os
from mathutils import Vector
MODE, SEED, N = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
OUT = os.environ.get('OUTDIR') or MODE
os.makedirs(OUT, exist_ok=True)
LOW, HIGH = os.environ.get('LOW'), os.environ.get('HIGH')
R, T = 0.0195, 0.0033
COL = {1:'ECE4D0',5:'C0392B',10:'31B6C9',25:'2E9E52',50:'E0782B',100:'0C0C10',500:'7A3D9C',1000:'E4B41F',5000:'9A5228'}
def lin(h):
    v=[int(h[i:i+2],16)/255 for i in (0,2,4)]; return tuple(((c+0.055)/1.055)**2.4 if c>0.04045 else c/12.92 for c in v)+(1,)
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s=bpy.context.scene; s.render.engine='CYCLES'; s.cycles.device='CPU'; s.cycles.use_denoising=True
    try: s.cycles.denoiser='OPENIMAGEDENOISE'
    except Exception: pass
    s.view_settings.view_transform='AgX' if 'AgX' in [i.name for i in bpy.types.ColorManagedViewSettings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
    s.cycles.max_bounces=2; s.render.image_settings.file_format='PNG'; return s
def node_mat(name,color,rough,noise=0,scale=200,color2=None,bump=0):
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; b=nt.nodes['Principled BSDF']; b.inputs['Roughness'].default_value=rough
    if noise or bump:
        tx=nt.nodes.new('ShaderNodeTexNoise'); tx.inputs['Scale'].default_value=scale; tx.inputs['Detail'].default_value=6
        co=nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(co.outputs['Object'],tx.inputs['Vector'])
        if noise:
            mix=nt.nodes.new('ShaderNodeMix'); mix.data_type='RGBA'; mix.inputs[6].default_value=color; mix.inputs[7].default_value=color2 or color
            nt.links.new(tx.outputs[0],mix.inputs[0]); nt.links.new(mix.outputs[2],b.inputs['Base Color'])
        else: b.inputs['Base Color'].default_value=color
        if bump:
            bp=nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=bump; bp.inputs['Distance'].default_value=0.0004
            nt.links.new(tx.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs['Normal'],b.inputs['Normal'])
    else: b.inputs['Base Color'].default_value=color
    return m
_mesh={}
def chip_mesh(v):
    if v in _mesh: return _mesh[v]
    bpy.ops.mesh.primitive_cylinder_add(vertices=96,radius=R,depth=T); o=bpy.context.object
    md=o.modifiers.new('b','BEVEL'); md.width=0.0005; md.segments=3; md.limit_method='ANGLE'; bpy.ops.object.modifier_apply(modifier='b')
    bpy.ops.object.shade_auto_smooth(angle=0.6) if hasattr(bpy.ops.object,'shade_auto_smooth') else bpy.ops.object.shade_smooth()
    me=o.data; me.materials.append(node_mat(f'chip{v}',lin(COL[v]),0.42,bump=0.05,scale=900)); bpy.data.objects.remove(o); _mesh[v]=me
    return me
_deco={}
def face(v,x,y,z,rot,light):
    # generic printed face: thin ring + value; not the maker's artwork
    gold=(0.72,0.5,0.18,1) if v in (100,500,5000) else ((0.05,0.05,0.05,1) if v in (1,1000) else (0.95,0.9,0.8,1))
    if v not in _deco: _deco[v]=node_mat(f'ink{v}',gold,0.5)
    for rad,w in ((0.0165,0.0005),(0.0118,0.0004)):
        bpy.ops.mesh.primitive_torus_add(major_radius=rad,minor_radius=w/2,major_segments=72,minor_segments=6,location=(x,y,z)); o=bpy.context.object; o.scale.z=0.12; o.data.materials.append(_deco[v])
    cu=bpy.data.curves.new('t','FONT'); cu.body=str(v); cu.size=0.0125 if v<100 else (0.0098 if v<1000 else 0.0078); cu.align_x='CENTER'; cu.align_y='CENTER'; cu.extrude=0.00004
    o=bpy.data.objects.new('t',cu); o.location=(x,y,z+0.00003); o.rotation_euler=(0,0,rot); o.data.materials.append(_deco[v]); bpy.context.collection.objects.link(o)
LAST=[]
def stack(seq,x,y,rng,messy=1.0,lean=0.0,la=0.0):
    z=0; ox=oy=0; LAST.append([])
    for i,v in enumerate(seq):
        j=rng.gauss(0,0.00035*messy); k=rng.gauss(0,0.00035*messy)
        if rng.random()<0.06*messy: j+=rng.choice([-1,1])*rng.uniform(0.0008,0.002)
        t=T*rng.gauss(1,0.008)
        o=bpy.data.objects.new('c',chip_mesh(v)); o.scale=(1,1,t/T); cx=x+j+lean*z*math.cos(la); cy=y+k+lean*z*math.sin(la)
        o.location=(cx,cy,z+t/2); o.rotation_euler=(0,0,rng.uniform(0,6.28)); bpy.context.collection.objects.link(o); z+=t; LAST[-1].append((cx,cy,z-t,z))
    face(seq[-1],cx,cy,z,rng.uniform(0,6.28),1)
    return z
def light(rng,h=1.6):
    w=bpy.data.worlds.new('w'); bpy.context.scene.world=w; w.use_nodes=True; e=rng.uniform(0.08,0.35); w.node_tree.nodes['Background'].inputs[0].default_value=(1,0.86,0.7,1); w.node_tree.nodes['Background'].inputs[1].default_value=e
    for k in range(rng.choice([1,2,2,3])):
        l=bpy.data.lights.new('l','AREA'); l.energy=rng.uniform(10,26); l.size=rng.uniform(0.15,0.6); t=rng.uniform(0,1); l.color=(1,0.78+0.2*t,0.55+0.42*t)
        o=bpy.data.objects.new('l',l); o.location=(rng.uniform(-1.3,1.3),rng.uniform(-1.3,1.3),rng.uniform(h,h+0.7)); o.rotation_euler=(Vector((0,0,0))-o.location).to_track_quat('-Z','Y').to_euler(); bpy.context.collection.objects.link(o)
def table(rng,size=2.4):
    bpy.ops.mesh.primitive_plane_add(size=size); o=bpy.context.object
    k=rng.choice(['felt','darkfelt','wood','woodlight'])
    if k=='felt': m=node_mat('t',(0.012,0.10,0.05,1),0.95,1,1500,(0.02,0.16,0.08,1),0.6)
    elif k=='darkfelt': m=node_mat('t',(0.012,0.014,0.018,1),0.95,1,1500,(0.03,0.034,0.04,1),0.6)
    elif k=='wood': m=node_mat('t',(0.10,0.045,0.02,1),0.45,1,14,(0.22,0.11,0.05,1),0.15)
    else: m=node_mat('t',(0.42,0.27,0.14,1),0.5,1,14,(0.58,0.40,0.24,1),0.15)
    o.data.materials.append(m); return k
def proj_box(pts,o,w,h,pad=0.012):
    from bpy_extras.object_utils import world_to_camera_view as w2c
    bpy.context.view_layer.update(); q=[w2c(bpy.context.scene,o,Vector(p)) for p in pts]; x=[c.x for c in q]; y=[c.y for c in q]
    return max(0,min(x)-pad),min(1,max(x)+pad),max(0,min(y)-pad),min(1,max(y)+pad)
def border(b):
    r=bpy.context.scene.render; r.use_border=True; r.use_crop_to_border=True; r.border_min_x,r.border_max_x,r.border_min_y,r.border_max_y=b
def cam(loc,target,feq,w,h,fstop=None,roll=0):
    c=bpy.data.cameras.new('c'); c.sensor_width=9.8; c.lens=feq/36*9.8; c.clip_start=0.01; o=bpy.data.objects.new('c',c); o.location=loc
    o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); o.rotation_euler.rotate_axis('Z',roll); bpy.context.collection.objects.link(o)
    if fstop: c.dof.use_dof=True; c.dof.focus_distance=(Vector(target)-Vector(loc)).length; c.dof.aperture_fstop=fstop
    s=bpy.context.scene; s.camera=o; s.render.resolution_x=w; s.render.resolution_y=h; s.render.resolution_percentage=100; return o

def where(o,w,h,b,st):
    """front line of a stack in the cropped picture, 0..1000 on both axes, plus every seam on it"""
    from bpy_extras.object_utils import world_to_camera_view as w2c
    bpy.context.view_layer.update(); cx,cy,_=o.location; x0,x1,y0,y1=b
    def p(x,y,z):
        q=w2c(bpy.context.scene,o,Vector((x,y,z))); return ((q.x-x0)/(x1-x0)*1000,(1-(q.y-y0)/(y1-y0))*1000)
    def front(c,z):
        dx,dy=cx-c[0],cy-c[1]; L=math.hypot(dx,dy); return p(c[0]+R*dx/L,c[1]+R*dy/L,z)
    t=st[-1]; dx,dy=cx-t[0],cy-t[1]; L=math.hypot(dx,dy); a=p(t[0]-R*dy/L,t[1]+R*dx/L,t[3]); c=p(t[0]+R*dy/L,t[1]-R*dx/L,t[3])
    return dict(top=front(t,t[3]),bottom=front(st[0],0),width=abs(a[0]-c[0]),lines=[front(k,k[2])[1] for k in st][::-1])
truth={}
def pts_of(x,y,h):
    return [(x+R*math.cos(a)*1.1,y+R*math.sin(a)*1.1,z) for a in [i*math.pi/6 for i in range(12)] for z in (0,h)]
for n in range(N):
    seed=SEED+n; rng=random.Random(seed); _mesh.clear(); _deco.clear(); s=reset(); tk=table(rng); light(rng); pts=[]
    if MODE=='side':
        k=rng.choice([3,4,4,5]); vals=sorted(rng.sample([5,10,25,50,100,500,1000],k)); rec=[]; x=-(k-1)*0.0235
        for i,v in enumerate(vals):
            c=rng.choice([rng.randint(1,6),rng.randint(5,14),rng.randint(5,14),rng.randint(12,22)]); seq=[v]*c
            if rng.random()<0.2 and c>3: v2=rng.choice([q for q in (5,25,100,500) if q!=v]); m=rng.randint(1,3); seq=[v]*(c-m)+[v2]*m
            px,py=x+rng.uniform(-0.0015,0.0015),rng.uniform(-0.012,0.012)
            z=stack(seq,px,py,rng,messy=rng.choice([0.7,1,1.6]),lean=rng.choice([0,0,0.02,0.04]),la=rng.uniform(0,6.28)); rec.append(seq); pts+=pts_of(px,py,z); x+=0.047 if rng.random()<0.6 else 0.041
        ang=math.radians(rng.uniform(float(LOW),float(HIGH)) if LOW and HIGH else rng.choice([rng.uniform(8,18),rng.uniform(18,32),rng.uniform(18,32),rng.uniform(32,42)])); d=rng.uniform(0.28,0.50); az=rng.uniform(-0.35,0.35); tz=0.022
        o=cam((d*math.cos(ang)*math.sin(az),-d*math.cos(ang)*math.cos(az),tz+d*math.sin(ang)),(0,0,tz),26,2600,1950,1.8,rng.uniform(-0.08,0.08)); s.cycles.samples=6
        bx=proj_box(pts,o,2600,1950,rng.uniform(0.01,0.06)); border(bx); s.render.filepath=f'{OUT}/{seed}.png'; bpy.ops.render.render(write_still=True)
        rec=dict(stacks=rec,at=[where(o,2600,1950,bx,st) for st in LAST],ang=round(math.degrees(ang)),dist=round(d,3)); LAST.clear()
    elif MODE=='pan':
        k=rng.choice([3,4,4,5]); vals=rng.sample([5,10,25,50,100,500,1000],k); rec=[]; D0=rng.uniform(0.40,0.55); gap=0.0400 if rng.random()<0.5 else 0.045; x=-(k-1)*gap/2
        for i,v in enumerate(vals):
            c=rng.choice([rng.randint(1,6),rng.randint(5,14),rng.randint(5,14),rng.randint(12,22)]); seq=[v]*c
            if rng.random()<0.2 and c>3: v2=rng.choice([q for q in (5,25,100,500) if q!=v]); m=rng.randint(1,3); seq=[v]*(c-m)+[v2]*m
            px,py=x+rng.uniform(-0.001,0.001),D0+rng.uniform(-0.015,0.015)
            z=stack(seq,px,py,rng,messy=rng.choice([0.7,1,1.6]),lean=rng.choice([0,0,0.02,0.04]),la=rng.uniform(0,6.28)); rec.append(seq); pts+=pts_of(px,py,z); x+=gap
        hc=rng.uniform(0.11,0.17); o=cam((0,0,hc),(rng.uniform(-0.05,0.05),D0,0.03),24,3840,2160,1.8,rng.uniform(-0.05,0.05)); s.cycles.samples=12
        border(proj_box(pts,o,3840,2160)); s.render.filepath=f'{OUT}/{seed}.png'; bpy.ops.render.render(write_still=True); rec=dict(stacks=rec,dist=D0)
    else:
        H=float(os.environ.get('TOPH','1.0')); rec=[]; seats=[(-0.42,0.30),(0.0,0.33),(0.42,0.30),(0.42,-0.30),(0.0,-0.33),(-0.42,-0.30)]; boxes=[]
        for si,(sx,sy) in enumerate(seats):
            k=rng.choice([3,4,4,5]); vals=rng.sample([5,10,25,50,100,500],k); gap=0.0395 if rng.random()<0.5 else 0.044; pl=[]; pp=[]
            for i,v in enumerate(vals):
                c=rng.choice([rng.randint(1,6),rng.randint(5,14),rng.randint(5,14),rng.randint(12,20)]); row=i//3; colm=i%3
                px=sx+(colm-1)*gap+rng.uniform(-0.0008,0.0008); py=sy-math.copysign(1,sy)*row*gap+rng.uniform(-0.0008,0.0008)
                z=stack([v]*c,px,py,rng,messy=1,lean=rng.choice([0,0,0.015]),la=rng.uniform(0,6.28)); pl.append(dict(v=v,n=c,x=px,y=py)); pp+=pts_of(px,py,z)
            rec.append(pl); boxes.append(pp)
        o=cam((0.004,-0.006,H) if H>0.95 else (0.0003,-0.007,H),(0.0,0.0,0.0),23,4000,3000,1.8,0.01); s.cycles.samples=10
        for si,pp in enumerate(boxes):
            b=proj_box(pp,o,4000,3000,0.008); border(b); s.render.filepath=f'{OUT}/{seed}_{si}.png'; bpy.ops.render.render(write_still=True); rec[si]=dict(box=b,stacks=rec[si])
        truth[seed]=dict(table=tk,seats=rec,K=[[c for c in r] for r in o.matrix_world])
    if MODE=='side': truth[seed]=dict(table=tk,**rec)
    if MODE=='pan': truth[seed]=dict(table=tk,**rec)
    json.dump(truth,open(f'{OUT}/truth_{SEED}.json','w')); print('RENDERED',MODE,seed,round(__import__('time').time()),flush=True)
