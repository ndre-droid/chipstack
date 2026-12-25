# How the phone learned to see chip stacks

Everything `src/eye/finder.bin` is made of. Nobody's photos of chips are in here, on purpose: the
tables are drawn by `chips.c`, a small ray-caster of our own, and `gen.py` thinks them up.

```bash
pip install torch opencv-python numpy
gcc -O3 -march=native -ffast-math -shared -fPIC chips.c -o chips.so -lm

# 1. tables with answers (0.13 s each); PHOTOS is any folder with a few hundred everyday photos,
#    they are what lies around the table and what is reflected in the chips
PHOTOS=~/photos python3 gen.py 11 3500 data
PHOTOS=~/photos python3 gen.py 12 3500 data

# 2. teach it (about 1.3 s a step on two old cores) for so many hours, then write the numbers down
#    for the app. It was done in two lessons: what gen.py makes now is the second one (22 % chips
#    with spots on the edge, soft light, white tables, closer cameras; the first one had 10 % and
#    none of the rest). The second made it surer on real photos and worse at colours, so in the end
#    the colour branch alone learned from the first network again: distil.py, ten minutes.
DATA=data python3 train.py 100000 net.pt 3e-3 "" 1.6
DATA=data python3 train.py 100000 net2.pt 1.8e-3 net.pt 1.4
DATA=data python3 distil.py net2.pt net.pt final.pt 0.16
python3 export.py final.pt ../../../src/eye/finder.bin

# 3. the engine
cd ../../../src/eye && clang --target=wasm32 -O3 -nostdlib -fno-builtin -msimd128 \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--export=__heap_base -Wl,-z,stack-size=65536 \
  finder.c -o finder.wasm

# 4. the weights of the seam counter for the way this network points (EYE in src/lib/seamEye.ts):
#    larger pictures, the app's own code on them, and a softmax over the numbers it could be
PHOTOS=~/photos python3 big.py 72 1500 big
node --experimental-strip-types fitdump.ts ../../../src/eye/finder.bin big big.jsonl
python3 fit.py eye.txt big.jsonl
```

| File | What |
|---|---|
| `chips.c`, `gen.py` | the tables: chips 39 × 3.05–3.45 mm, matte edges, dark gaps, printed faces, 1–30 high, crooked, mixed; cards, glasses, hands, heaps; one to three lamps from 2300 to 6800 K; seen from 2° to 52° |
| `data.py` | what a phone does to a picture (white balance, blur, shake, noise, sharpening, JPEG), and the maps the network should answer with |
| `net.py`, `train.py`, `distil.py` | the network and its lessons |
| `export.py` | batch norms folded in, half precision, in the order `src/eye/finder.c` reads them |
| `big.py`, `fitdump.ts`, `fit.py`, `fit_table.py` | fitting the seam counter; `fit_table.py` also asks how far to believe it in a poor picture |

Real pictures can be added as soon as there are some: "Share this picture" in the app puts the
right numbers into the file name.
