# The exam at the size a phone's camera delivers: 1280 pixels, a stack 200 to 300 of them wide, one to three
# mixed stacks of 4 to 16 chips each. PHOTOS=folder python3 camera.py <outdir> [seed]; the one of 28.12.2026 is 77.
import subprocess,random,sys,os
out=sys.argv[1]; seed=int(sys.argv[2]) if len(sys.argv)>2 else 77; random.seed(seed); jobs=[]; here=os.path.dirname(os.path.abspath(__file__))
for k in range(80):
    pal=random.sample('RGOKCW',random.randint(2,5)) if k%2 else list('ROGK')
    st=[''.join(random.choice(pal) for _ in range(random.randint(4,16))) for _ in range(random.choice([1,2,2,3]))]
    jobs.append((3000+20*k+100000*(seed-77),st))
env=dict(os.environ,LOW='.15',HIGH='.24')
for i in range(0,len(jobs),2):
    for p in [subprocess.Popen(['timeout','60','python3',os.path.join(here,'lineup.py'),str(s),'5',out,'1280',*st],stdout=subprocess.DEVNULL,env=env) for s,st in jobs[i:i+2]]: p.wait()
