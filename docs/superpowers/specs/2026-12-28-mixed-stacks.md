# Mixed stacks, any light, and nothing is taken by itself (2026-12-28)

He tried the live count with his own chips and sent three screenshots. In his words: stacks of one
colour work; as soon as the chips are mixed in one stack the app is lost, above all with orange
and red; on one picture many orange chips were counted as yellow ones, 10 euros each instead of
50 cents; and it took the picture before he could press the button, mistake included. Counting may
start before the button, taking the count may not.

## What was wrong, looked up in his pictures
The chips were counted once more by eye, chip by chip, 69 in 7 stacks. It adds up: the second and
the third picture show the same 27 chips, the first one the same without the 12 red ones.

| Picture | The app said | It was |
|---|---|---|
| one mixed stack | 26.80 € | 8.25 € |
| two mixed stacks side by side | 18.55 € | 8.85 €. He thought this one was right. It was not |
| the same chips, black, green, and red with orange in four stacks | 4.80 € | 8.85 € |

**The number of chips was right in all seven stacks. Every mistake was a colour.** The counter of the
edges looks at the stack in full detail. The colours came from the network that finds the stacks,
and in the picture it gets, a chip is about six pixels high. One green chip between two orange ones
runs together into yellow there, one black between orange ones into red or brown. A stack of one
colour has nothing to run together with, which is why those worked.

## How colours are read now
1. **Every chip by itself, in full detail.** Where the counter puts the edges, the colour of each
   chip is measured between them (`paint` in `lib/seamEye.ts`).
2. **All chips in the picture together** (`lib/chipNames.ts`, his idea). One colour alone says little: a
   red chip under a warm bulb is brown, an orange one that is too bright is yellow. So every lamp
   there could be is tried out: the colour of the light, haze, how strongly the phone colours its
   pictures, how bright it is. Under the right one all chips in the picture are chips of the set at the
   same time. What tells red from orange is the difference between them, and that stays.
3. **What the chips really look like.** The app compared them with the colours it draws them in,
   which were chosen for the screen. Now there is a table of the real edges: red, orange, green and
   black measured on his photos, the other five taken off the maker's photographs and believed less.
4. **The network is the second witness**, no longer the only one. It is heard where several chips of
   one colour lie on each other, which is what it can see.
5. **Two clearly different kinds in one picture are not the same chip.** Obvious to a person, and it
   settles many red and orange cases by itself.
6. **The money on the table**, as before (`lib/chipOdds.ts`, `lib/chipsTonight.ts`).

The network had never seen such stacks either: 8,000 new tables with every colour on every other
one were added to its lessons (`docs/live-stacks/finder/`, third lesson).

## Nothing is taken before the button is pressed
- The camera counts all the time and shows it: outlines, the number, and beside every stack a
  **ladder**, one rung per chip in the colour the app takes it for. A wrong chip is seen before
  anything is written down.
- Only the button takes the count. The picture stands still, the amount is below it.
- Pressed before the looks are enough, it looks on for at most 1.2 seconds and decides then.
- What it is not sure of is **one question on the picture itself**: that chip is lit up, two or three
  suggestions, all other colours as small dots below. One tap. What was said about a colour holds for
  the rest of the evening, from the darkest to the brightest chip it was said about.
- Nobody has to answer. "Later" puts the stack into the list, and the sum at the end may settle it.

This replaces what `2026-12-25-phone-counts-alone.md` says about counting without a button.

## One way to take a picture
The page inside Claude, the way over an API key, the links there and back and the second viewfinder
are gone: nine files, and everything that hung on them. If the camera is refused, the phone's own camera app takes the picture and the
same eye counts it. The private page "Chip-Scanner" in his Claude account was left alone; nothing
leads there any more.

## Measured
Old is `386bf3c`, what was live on 25.12. "Whole stack" means every chip right, number and colours.

| What | Old | New |
|---|---|---|
| his three photos, colour of the chips | many wrong, see above | 69 of 69 |
| his three photos, number of chips, several looks | 7 of 7 stacks | 7 of 7, one of them 8 or 9 and it would ask |
| his photos put under six other lights (warm, candles, daylight, cold blue, a third as bright, 2.4 times as bright), everything from finding to naming | not run | 41 of 42 stacks right, 27 it was sure of and all of those right |
| his two stacks rendered in 11 lights, 22 stacks, whole stack | 4 | 19 |
| **the exam**: 260 rendered tables, harder than a real evening, nobody had looked at them before, one look | | |
| – number of chips | 306 of 463 (66 %) | 347 of 467 (74 %) |
| – colour of a chip, where the number is right | 2,108 of 2,788 (76 %) | 3,176 of 3,295 (96 %) |
| – whole stack | 115 of 463 (25 %) | 289 of 467 (62 %) |
| – sure of itself | 32 (7 %), 26 of them right | 203 (43 %), 164 of them right (81 %) |
| – five looks instead of one | not run | whole stack 299 of 474 (63 %), sure of 256 (54 %), 206 of them right (80 %) |

The same 454 stacks, old against new: 24.7 → 62.6 % whole stacks, +37.9 points (95 % interval ±4.9);
184 only the new one had right, 12 only the old one (McNemar, p ≈ 10⁻⁴⁰).

**What that does not say.** His photos were taken out of screenshots, with the old app's drawing on them
painted over; they are not what the camera sees. The colours of four chips were measured on the same
photos they are tested on. So they were read once more with nothing but the maker's colours: 69 of 69
as photographed and under seven other lamps as well. Nobody has held the new version over a real
table yet.

## Tried and left out
- Fitting the weights of the edge counter again to the new network: no gain.
- Measuring the colour only on the part of the chip that is in the light: slightly worse.
- A wider range of haze, for a smudged lens: did not help there, cost a quarter more time.

## Where it is still weak
- **The number of chips in a very mixed stack** is the weaker half now. The ends are the reason: in the
  hard tables the network is more than half a chip off in a quarter of them, most often with a white
  chip on top in bright light.
- **"Sure" is right four times out of five on the hard tables**, with no money to check against, and more
  looks do not change that. Where it is wrong it is mostly one chip off. Worst are stacks that something
  stands in front of (64 % on the practice tables) and looking down steeply, above 32 degrees (56 %, only 9
  stacks). That is why the ladder is there and why nothing is taken without the button.
- Purple and black, green and turquoise, in light that has little of the colour they differ in.
- **A smudged lens.** With a veil of 5 % over the whole picture red and orange turn to purple. It was not
  sure of any of those stacks, but it did not know why either.
- A single colour alone in the picture in strange light. There is nothing to compare it with.

## Next
His next evening decides. "Share this picture" sends the photo with the right numbers in its name; real
photos of the five chips that were not in these three (white, turquoise, purple, yellow, brown) would
turn the maker's colours into measured ones.
