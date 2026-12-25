# The phone counts alone (2026-12-25)

Asked for in the night: get the best out of the new photo count, look at it from the user's
side and from the inside, and ask on the meta level whether the whole thing makes sense the way
it is. **It did not.** What was live until then:

> table → "Stacks" → the browser opens → Claude's page → one tap per player → wait → "Send to
> ChipStack" → "Open in the ChipStack app" → apply

Two changes of app, a sign-in, a usage limit, a connection, and a private page that only opens for
one account. All of that for one question, "where do the stacks stand and what colour are they".
The counting itself was already done by the phone (`lib/seamEye.ts`). So the one thing the phone
could not do had to be taught to it.

## What it is now
"Stacks" → the camera is on, in the app → point it at the stacks of whoever's name is on the
screen → numbers stand on the stacks → the phone buzzes, the stack is in the table and on the TV,
the next name comes up → after the last one the money on the table is the check, and the sheet
closes by itself. No button, no confirmation, one "Undo" for the whole round.

- **Nothing leaves the phone.** No connection, no account, no limit, no cost.
- **One player after a big pot** is the same thing: tap the face, count, close. Then one question
  is left: "Nahuel has €8.40 more. From whom?" One tap on a face, and both stacks are right without
  a second count (`lib/potMove.ts`). Chips do not come out of nowhere, so the table stays right to
  the cent. Only those who had that much in front of them are offered.
- **Never write a doubtful count silently** still holds. A stack is written down when it is
  beyond doubt on its own; what is not waits in the list, with its picture, or is settled by the sum.
- Claude is the second way now: the page on the plan as before, or an API key for a second
  opinion on stacks the phone is not sure of.

## How a look works
1. **Whole picture, small** (about 147,000 pixels): the network says where stacks are
   (`lib/stackFinder.ts`). Those around the middle that stand together are one player's. If it is
   not sure of any, or if a stack nearly fills the picture, it looks again at half the size.
2. **That group, closer** (a stack about 66 pixels wide): the same network again, for exactly
   where each stack begins and ends, how wide it is and what colour every chip has.
3. **In full detail** (a stack at most 200 pixels wide): `lib/seamEye.ts` counts the edges, as it did
   before, with weights of its own for the way the network points (`EYE` instead of `CLAUDE`).
4. **`lib/liveCount.ts` adds up the looks**: stacks are followed from picture to picture, what every
   look says is multiplied up. Looks at one stack after the other are not independent, so ten of
   them count like four, and for the colour, where the lamp makes the same mistake every time,
   like one and a half.
5. **`lib/chipOdds.ts`** holds everybody's stacks against the money on the table, as before.

### Colours were the harder half
Counting edges works in any light. Telling red from brown under a warm bulb does not, and most of
the doubt that was left was about colour. Four things help, and none of them is a better camera:
- **What can be there at all** (`lib/chipsTonight.ts`). The app has handed the chips out itself. A
  chip worth more than all the money on the table is as good as impossible, one that was never
  dealt is unlikely.
- **Where a colour changes is seen in the picture, into what is said by the network** (`chipLine` in
  `lib/phoneEye.ts`). The network blurs a single chip on top into the ones below it. Between two
  neighbouring chips the picture itself shows plainly whether they are the same.
- **Tonight's light** (`lib/chipLight.ts`). As soon as one stack is certain, it is what the others
  are held against: at first those in the same picture, then those of the players before, and once
  a round was right to the cent, everything in it, for the rest of the evening.
- **Nobody waits for it.** More looks do not settle a colour, so a stack is taken with that question
  open and marked, and the sum answers it at the end of the round. Whoever stands in front of the
  stack can answer it as well: two buttons, one tap, and it is known for the rest of the evening
  (`colourQuestion`). That matters for a single player after a pot, where no sum can help.

### What keeps it from being wrong without noticing
A count that is too low because something was not in the picture is the dangerous mistake: every
number on the screen is right and the sum is not. So nothing is taken by itself while
- a stack stands at the edge of the picture (there may be another one beside it),
- there are chips in the picture that belong to no stack (`strayChips`: a back row that peeps out
  above or between the stacks in front, a heap); on 577 normal tables that fires in 1 %,
- the picture is moving,
- a stack that was there a moment ago is not.
The screen says which of these it is. The button takes the count all the same, but then it is marked.

And what is in the picture but is somebody else's must not be counted either: the pot in the middle
of the table, the stacks on the other side. How far up in the picture a stack stands says how far
behind it is, once the angle is known (`ground` in `lib/stackFinder.ts`): 10 cm behind the front row is
still a back row, 30 cm is the pot. Before that rule the pot was counted as a fifth stack.

After a count the same stacks have to leave the picture before the next player can be counted.
Two neighbours' stacks can stand alike, though, and between them there is not always a moment of
empty table. So it is the chips that decide whether this is still the last player: other numbers,
other colours, or the same ones in another order are somebody else. Unless the phone has not
been turned since the last count (it feels that): then the last player has moved their chips. In
that case, and if exactly the same chips come back, only the people at the table can know whose
they are, and it asks for a tap.

## The network
277,000 numbers, 555 kB, about 25 ms a picture in WebAssembly on the machine it was made on.
CenterNet style: for every spot of 4 × 4 pixels, is this the middle, the top or the bottom of a
stack, where are the two ends from here, how wide, how many chips roughly, and what is it (12
colours, a top face, background). The colours have a branch of their own that sees the picture
itself and the picture as a whole, as logarithms, so that another lamp is only a shift; without
that branch it hardly learned them at all.

It was taught on made-up tables only (`docs/live-stacks/finder/`): a small ray-caster of our own
draws stacks of every height, colour and crookedness under one to three lamps, with cards, glasses,
hands and heaps of loose chips, on felt, wood, cloth and stone, and then everything is done to the
picture that a phone in a dim room does to it.

The engine is 200 lines of C (`src/eye/finder.c`), compiled to WebAssembly with SIMD. No library.
It runs in a worker, so the screen stays smooth. Getting the pixels of a 4K picture is as much work
as looking at it, and whether the graphics chip or main memory is faster at that differs from phone
to phone: the worker times both on the first few looks and keeps the better one.

## Measured
Nothing was taught on real photos; there are too few of them, and they are the test. Only the
choice between two finished networks was made by looking at them (see below).

| What | Pictures | Result |
|---|---|---|
| counting the edges, these very chips | 5 stacks in the maker's own photos, pointed at by hand | 5 of 5 exact (6, 10, 10, 18, 22), and 97 of 100 with the photos spoiled in all kinds of ways |
| the same, other chips, a game at home in the evening | 2 stacks | 2 of 2 exact (13, 13) |
| the whole chain, nobody points, one look | the maker's photos, 6 stacks that stand free | 5 of 6 exact (10, 22, 18, 10, 1). The sixth, white chips on a white table, is not found, but the app notices that chips are left over and does not take the count. Of the stacks that are half hidden or cut off none was claimed to be sure |
| the same | the game at home (other chips, white spots on the edge) | green 13 exact; red 13 taken together with the stack behind it, not sure (0.7) |
| finding stacks | 389 rendered tables from another renderer (Blender), 1,599 stacks | all of them, nothing else; top and bottom within 0.25 and 0.3 of a chip in 95 % of cases |
| their colour | 1,302 of one colour | 98.2 % right before the money or the other stacks are asked; most of the rest is red taken for brown |
| one look, number of chips | the same tables, spoiled, none of them used for fitting | 88.7 % exact, 98.6 % within one chip; 93 % below 10 degrees, 76 % above 32 |
| what it says it is sure of (0.95 and up) | the same | 99.3 % right |
| colour of a stack beside another one of its colour | 532 | 80 % by itself, 97 % held against the other one |
| the whole chain, live, on purpose too hard | 60 short films of rendered tables: shaking, noise, wrong white balance, nine colours, no sum to check against | 49 were counted by themselves, 41 of them right in every stack. Of the 8 wrong ones 7 had a question mark on a stack; one was a chip off without anybody noticing |
| a round of five players in the browser | two rendered tables with 24 and 25 stacks, a shaking and swinging camera; the second one five times in a row | every stack exact every time, sum right to the cent, 13 to 20 s on two slow cores without a graphics chip |
| with a pot 30 cm behind and nine stacks on the other side | 2 rendered tables, 11 and 17 degrees | all eight stacks exact, nothing of the rest counted |
| held crooked | one of these tables turned by 8, 15 and 22 degrees | exact at 8 and 15; at 22 one stack is not found, and it says so |
| a dim room | the same table with noise, blur and a sixth of the light | all five stacks right, one of them not sure (0.64) |

**What it cannot do:** see through a stack. A back row that is lower than the stacks in front of it
is hidden from the angle that is best for counting, and on one of three tables made to test this
nothing gave it away. Then only the sum notices that money is missing, not whose. The picture shown
the first time says "side by side" for that reason.

What that does not say: how it does on a phone nobody has held yet, over a cloth nobody has
photographed, under the lamp above this table. The renders are clean, the seven real stacks are
photographed better than a phone does it in the evening. The list under the count keeps score, and
"Share this picture" is there for the ones it gets wrong.

It was taught twice: first on 6,900 tables, then on 6,400 more with spotted edges, soft light, white
tables and closer cameras. The second lesson made it surer on real photos (0.67, 0.64, 0.58 instead of
0.50, 0.43, 0.56 on the game at home) and worse at colours (94.5 %), so the colour branch alone was
taught once more by the first network (`distil.py`), which gave it back 98.2 %.

A network trained for three hours on two processor cores is a small network. Its positions are good
to a tenth of a chip, but on real photos it is less sure of itself (0.5 to 0.8) than on rendered ones
(0.95), so there is a gap. More photos from real evenings are worth more than more training on made-up ones.


## What stands around it
- **CAMERA permission** in the APK, since a page inside the app needs it for a live picture. It is
  not one of the four permissions Play Protect blocks sideloaded apps for (read SMS, receive SMS,
  notification listener, accessibility;
  https://developers.google.com/android/play-protect/warning-dev-guidance).
- **The screen stays on.** A whole round is a minute without a touch, and it would go dark in the
  middle of it. The app tells Android itself (`keepOn` in `OutsidePlugin.java`); whether the web view
  grants a page a wake lock could not be made sure of.
- **The main lens.** A phone has several cameras on its back and a page is not always given the
  main one. `lib/camera.ts` looks which one it got and changes over once if need be.
- A counting round that is written down stack by stack is still one point in every trend line
  and one line in the story of the night (`since` in `LEDGER_SET_CHIPS_MANY`).

## Next, if the first evenings are good
1. **Real chips decide.** The score under the list counts only what was proved. Below 95 % exact:
   collect pictures ("Share this picture" in a player's stacks), look at what goes wrong.
2. **The second phone.** The dream was a camera that watches all evening. A phone on a small
   stand sees one or two players, not a table: a chip has to be about 10 pixels high, which with a
   4K picture is a distance of 0.9 m at most, and the lens sees 70 degrees. What it would take is the
   live view with a "stay with this player" mode on a phone that is paired like the TV is, writing
   counts through the session. Everything it needs to see is there now; nothing costs per look.
