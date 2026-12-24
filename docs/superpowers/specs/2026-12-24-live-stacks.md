# Live stacks: what a camera can and cannot do here (2026-12-24)

The wish: the big screen shows who has how much, without anybody typing. Tried twice
(OpenCV on the phone 31.07., Gemini with votes and geometry 01.–02.08.), deleted on
15.08. because the counts were confidently wrong by two or three chips.

## What was different this time
- The model never counts in the photo. Each stack becomes a **narrow, upright, enlarged
  strip** with a ruler beside it, and the model walks down the strip from seam to seam.
- The width of a stack gives the height of one chip (39 mm wide, 3.3 mm thick), so a missed
  or invented seam shows up as a gap of the wrong size.
- Two strips per stack, left and right of the middle. Same count twice = trusted, else a
  third look and a "please check".

## Measured
Photorealistic renders with known answers (`docs/live-stacks/scene.py`, Blender): random
tables and light, 1–22 chips, seven colours including black, mixed stacks, crooked piles.
Read blind by Claude Opus 5.6. 95 % intervals are Wilson.

| Camera | Stacks | Exact | Within one chip |
|---|---|---|---|
| Table height, 30–42 cm, sharp photo | 44 | **44** (92–100 %) | 44 |
| Table height from the middle of the table, frame out of a turning 4K video (12–22 px motion blur, soft focus, noise, JPEG 53–65) | 45 | **45** (92–100 %) | 45 |
| Fixed above the table, 0.7 m, 12 MP, read by the model | 28 of 32 readable | 13 = 46 % (30–64 %) | 26 = 93 % |
| Fixed above the table, 0.7 m, geometry only, no model | 62 of 72 readable | 44 = 71 % (59–81 %) | 56 = 90 % |
| Fixed above the table, 1.0 m, geometry only | 114 of 122 readable | 64 = 56 % (47–65 %) | 93 = 82 % |

Table height against above, exact counts: 89/89 against 13/28, Fisher p = 1.2e-11.

**Why above is worse:** the camera sees 4–8 px of each chip instead of 17–24, a chip that
sticks out hides the seam below it, and a stack behind another one cannot be seen at all.
No better model fixes that. One chip off on a 500 is 5 €.

**What these numbers do not say:** they are renders, not the real Nash set under the real
lamp. No hands, no glare, no fingerprints. The strip positions were set by hand from the
picture. The model read them in a long working session, not through the API at a fixed
setting. Real photos come next; a private test page for that exists ("Chip-Scanner").

## Built the same evening: one photo per player
Branch `feature/stacks-per-foto`. Not stage 2 below but the simpler thing the user asked for
("dass ich schnell ein Foto von den Stacks mache"): walk round the table, one photo each.

- **The whole chain once, blind, in the app itself** (`e2e` uses a stand-in, this did not): five
  of the sharp pictures above went through the running app, and Claude Opus 5.6 answered every
  question it asked, *including where the stacks stand*. 15 questions, 20 stacks, **20 exact**
  (84–100 %), sum right to the cent. Same renders as above, so this says the chain works, not
  that the hit rate is higher.
- The strips the app cuts are the ones that were measured: mean difference 0.5 of 255 per
  colour value, which is JPEG noise.
- **The sum check is new and does more than a fourth look would.** What everybody holds is known
  to the cent. If the looks disagree about a stack, every combination of what they said is tried
  against the total; exactly one that fits is the answer, two or none leave the question open.
- **Colour has three witnesses**, the two strips and the whole photo. On a strip under a warm
  lamp an orange 50 can pass for something else, and a wrong colour costs more than a chip.
- Cost with an API key, from the size of what is sent: about 6,400 tokens in per player
  (2.6 cents) and 5,000–10,000 out, mostly thinking (10–20 cents) with Opus 5.6. Half of that
  with Sonnet, under one cent with Haiku, neither tried. The app adds up the real figures from
  every answer. On the plan (page inside Claude) it costs usage, not money.

## Build it in this order
1. **Real chips first.** 20–30 stacks through the page or the app. Go on only at 90 % exact or
   better, with every miss flagged as "check". Both keep score, and only of counts that were
   proved: the sum was right, or somebody opened the photo and confirmed it.
2. **Turn-around scan in the app.** Phone in the middle of the table, one slow turn (about
   8 s) between two hands. The seams run sideways, so turning blurs *along* them. The
   gyroscope says which way the phone looks, the seating order says whose stack it is. Keep
   the sharpest frame per seat, cut the strips on the phone, send only strips.
   Result → `LEDGER_SET_CHIPS_MANY` for the players that are sure, the row opens for the rest.
   The known total (buy-ins minus cash-outs) is the check sum.
3. **Second phone in the middle on a slow turntable** (the dream): same code, running by
   itself. Compare each seat with its last picture on the device, count only stacks that
   changed and stand still for two turns. A difference between two states is a pot: who won
   it, from whom, how much. Costs table space, needs a power bank.
4. **Own small model on the phone**, trained on renders from `scene.py` plus the real photos
   from step 1, so that step 3 costs nothing per hand and works offline.

Not worth building: a camera on the ceiling as the only source. It may still say *that*
chips moved, which is enough to trigger step 3.

## Practical
- API key only on the host's phone (settings, device-local, never synced, never in the repo).
- Rough cost of one table of five with an API key and Opus 5.6: 0.6–1.2 $ (see above; the
  0.2–0.8 $ written here first was too low). Estimated, not measured.
- Never write a doubtful count silently. The old version lost the user's trust that way.
