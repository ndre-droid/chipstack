# ChipStack — Handoff

Short on purpose. This file is the state **now** and the rules that still hold; everything
that happened before 2026-12-24, session by session, is in
[`docs/HANDOFF-ARCHIVE.md`](docs/HANDOFF-ARCHIVE.md) (200 kB — search it, do not read it).

## What it is
Poker home-game app: works out starting stacks from the chips the user really owns
(SLOWPLAY Nash ceramic, 1–5000, 39 mm, solid edges), runs the blind clock, the ledger and
settle-up, a season league, and a **big screen on a 65" LG OLED** next to the table. Cash and
tournament. German/English. Installable PWA plus a sideloaded Android APK (Galaxy Z Fold 8).

| | |
|---|---|
| Repo | https://github.com/ndre-droid/chipstack (public, lowercase) |
| Web app + TV | https://ndre-droid.github.io/chipstack/ — deploys from **`main` only** |
| APK | release tag `android-latest`, workflow "Build Android APK", **manual only** |
| Live sync | Firebase project `chipstack-live`, one Firestore document per 4-digit code |

## State (2026-12-31)
- `main` is live on Pages and in the APK `android-latest`: the phone counts stacks by itself, live,
  inside the app (25.12.), and reads mixed stacks chip by chip in any light (28.12.).
- He tried the version of 25.12. on the Fold with his own chips on 28.12. and sent three pictures.
  The number of chips was right in all seven stacks, the colours were not. The new version reads all
  69 chips in these pictures right; **it has not been over a real table yet**.
- **`feature/live-table` (31.12.) is NOT merged and waits for his yes.** The table one can touch, on
  the phone and on the TV, behind **one switch that is off** until he turns it on; the evening in fast
  forward; a few repairs that hold for both. Tested in a browser that draws in software, phone and TV
  together over a stand-in for the cloud. Nobody has had it on the Fold, the LG or the Xbox.

## The table one can touch (`feature/live-table`)
He asked to have the whole app looked at again and made fun to use (30.12.). What was wrong was not
the looks: the thing that happens most at the table took the most taps. On the folded phone a rebuy
was ⋯ → Rebuy → OK, a pot between two players was two stacks typed by hand.

**One gesture for everything: chips are pushed to where they go.** Case → player is a buy-in,
player → player a pot, player → case a cash-out, resting on a face and pulling changes seats, a tap
opens what the list has always had, with "Take a photo of the stacks" first.

What he said about it (30.12.): he likes it, **and wants to be able to switch it on and off with one
press, so that he can try it first. The whole old interface stays.** What the TV shows has to be what
the phone shows, also while money is being moved. And from a person at the table one has to get to a
photo of their stacks with the camera that is there already. So:

- **The switch** is `Settings.liveTable`: the pill "3D" beside "Players", the same thing under
  Settings and in the TV view. Per phone, never part of a preset, and it goes to the TV with the rest
  of `LiveData`. **Off, the phone and the wall are the ones on `main`, dot for dot** (compared picture by
  picture), apart from the repairs. Keep it that way: whatever is new asks for the switch first.
- With more than ten players, or where nothing can draw it, the old interface takes over by itself.

| What | Where |
|---|---|
| The table on the phone: fingers, plates, questions | `components/LiveTable.tsx`, `design/live-table.css` |
| The same table on the wall, cash and tournament, with and without a clock | `components/TvTableLive.tsx`, `lib/tableWall.ts` (pure, tested), `design/tv-table.css` |
| Who sits where with which chips: **one answer for both screens** | `table3d/useRound.ts`, `components/PlateText.tsx`, `lib/tablePrint.ts`, `lib/carryText.ts` |
| The chips that are still in the hand, for the wall (pure, tested) | `lib/tableHand.ts`, `lib/useHand.ts`, `pushHand` in `lib/liveSession.ts` |
| Tapped, photographed, entered | `PlayerRoster` (`photoOfOne`) → `CountRound only` → `PhotoRound only` → `LiveView alone` |
| The evening in fast forward (Cash tab) | `components/NightFilm.tsx`, `lib/nightFilm.ts` (pure, tested) |
| The picture: three.js, chips, felt, light | `table3d/scene.ts`, `parts.ts`, `textures.ts`, `looks.ts`; opened by `useTableScene.ts` |
| Where everything is, in table units and in pixels (pure, tested) | `lib/tableFit.ts` |
| Who gave chips to whom, from the ledger before and after (pure, tested) | `lib/chipFlows.ts` |
| How a chip flies, lands and wobbles (pure, tested) | `lib/chipMotion.ts` |
| An amount as piles of real chips (pure, tested) | `lib/chipPiles.ts`, `lib/tableStacks.ts` |

Good to know:
- Nothing decides about money in there: every gesture ends in the handlers of `PlayerRoster`, a pot
  in `LEDGER_POT`. A pot is not a count, so `countedAt` stays. Somebody who has lost everything holds
  **0, which is not the same as `undefined`** (not counted).
- The wall has no layout of its own. `layWall` lays the table for a phone `k` times smaller and
  enlarges it, so whoever looks up finds everybody in the same direction.
- What has happened comes from the ledger. **What is still in the hand** is a document of its own,
  `sessions/NNNN-hand`: about six messages a second while a finger is down, one on its way at a time,
  never sent twice. "Where" is said in relation to the people (`toRound` / `fromRound`), because the
  two tables have different shapes. If it does not arrive, the wall shows the result as before.
- A photo, or a count by colour, leaves `pile` with the player: the table then shows exactly these
  chips. What moves afterwards is put on and taken off where it is drawn (`chipsSince`).
- It draws only while something moves, with as many dots as the device manages meanwhile
  (`lib/tablePace.ts`, measured) and all of them once it rests. One that is too slow at any size gets
  one picture per change. The way out for a television that stutters: TV → Effects → "3D table".
- Letters and everything a finger hits are HTML, placed by the same numbers as the picture. On the
  phone only the blinds are printed on the cloth.
- **The LG draws it too** (webOS 22 = Chromium 87, webOS 24 = 108; both checked with the real browser
  of that age, in software). Until now it could not: `static {}` in three.js stopped it, so every chip
  there was a flat drawing, and the app's emoji font (COLRv1, Chromium 98+) left most avatars
  **blank**. Hence `TV_TARGET` / `CSS_TARGET` in `vite.config.ts` and `tech()` on the font.
- `lib/drawGuard.ts`: a browser that has died twice while drawing is not asked again that night.
- An old Chromium to test the TV with comes out of an npm package: `chrome-aws-lambda@5.4.0` (87),
  `@sparticuz/chromium@108.0.3`; unpack `bin/*.br`, drive it with `puppeteer-core@5.4.1`, WebGL with
  `--use-gl=swiftshader` and the two `.so` files in a folder `swiftshader/` beside it.
- Phone and TV together without the cloud: replace `lib/liveSession` by something that talks to a
  small local server (a vite plugin with `resolveId`). A production build, not the dev server: there
  React opens the camera twice and it fails.
- Has left the table = `hasLeft` (`lib/left.ts`), nothing else. Money taken off used to count as
  leaving, so whoever cashed out and bought back in could not be counted and was "out" on the TV.

## Counting stacks with the camera
Built and thrown away twice (OpenCV 31.07., Gemini 01.–02.08., deleted 15.08.2026), asked for
again on 24.12.2026. Three documents, the newest first; do not bring the old code back:
- [`2026-12-28-mixed-stacks.md`](docs/superpowers/specs/2026-12-28-mixed-stacks.md) — colours,
  the button, what was measured, where it is weak
- [`2026-12-25-phone-counts-alone.md`](docs/superpowers/specs/2026-12-25-phone-counts-alone.md) —
  how the phone finds and counts stacks (what it says about counting without a button is over)
- [`2026-12-24-live-stacks.md`](docs/superpowers/specs/2026-12-24-live-stacks.md) — the night
  before: Claude points, the phone counts. History.

**The way it is meant to be:** button "Stacks" beside the heading "Players" → the camera is on and
counts already: outline, number, and beside every stack a ladder with one rung per chip in the
colour it is taken for → **press** → the picture stands still, the amount is there, or one question
about one chip (one tap, remembered for the evening) → it is in the table and on the TV, the next
name comes up → after the last one the sum is checked against the money on the table. One "Undo" for
the whole round. For a single player after a big pot: tap the face, press, close, and tap who the
chips came from (`lib/potMove.ts`): both stacks are right with one count.

**He does not want anything taken by itself** (28.12.2026: a mistake was in the table before he
could press). Counting before the button is fine, writing down is not.

Every look: small picture → network finds stacks (`stackFinder`) → closer → `seamEye` counts the
edges and measures the colour of every chip → `liveCount` adds up looks → `chipNames` finds the lamp
under which all chips in the picture are chips of the set at once → `chipOdds` weighs all of them
with the money. What is not sure is asked, or waits in the list with its picture.

| What | Where |
|---|---|
| The live camera, the button, the question | `components/LiveView.tsx`, `lib/camera.ts` |
| What is drawn on the stacks: outline, number, ladder, spotlight | `components/StackMarks.tsx` |
| One look at one player (pure, tested) | `lib/phoneEye.ts` |
| The network: reading it, stray chips (pure, tested) | `lib/stackFinder.ts`; engine `src/eye/finder.c` → `finder.wasm`, weights `finder.bin` |
| How it was taught, and the exam | `docs/live-stacks/finder/` (own ray-caster, no photos of anybody's chips) |
| The worker, and the way to it | `src/eye/eye.worker.ts`, `lib/eye.ts` |
| Counting the edges, measuring the colours (pure, tested) | `lib/seamEye.ts`; its weights come from `docs/live-stacks/train.py` |
| **Which chips are these?** All of them in one light (pure, tested) | `lib/chipNames.ts` |
| Many looks, one count; is this still the last player? (pure, tested) | `lib/liveCount.ts` |
| Which colours can be there, and what they look like tonight (pure, tested) | `lib/chipsTonight.ts`, `lib/chipLight.ts` |
| What to believe: looks, colours, money (pure, tested) | `lib/chipOdds.ts` |
| The round: who is counted, what is asked, score | `lib/scanSession.ts`, `lib/scanRun.ts` |
| The list and the check screen | `components/PhotoCount.tsx`, `design/photo.css` |
| In the app: writes counts down | `components/PhotoRound.tsx` |
| The chips of the set for the eye (pure, tested) | `lib/chipScan.ts`; pixels of the strips `lib/chipStrip.ts` |
| Android's settings, the camera app | `lib/outside.ts`, `OutsidePlugin.java` |

Claude and the API key are no longer a way to count (removed 28.12.2026: he wants one mode, the newest). The
private page "Chip-Scanner" in his Claude account still exists and nothing leads to it. If the camera
is refused, the phone's camera app takes the picture and the same eye counts it.

Traps:
- **His photos never go into the repo**, it is public. `chipNames.test.ts` holds the 69 chips as
  numbers only.
- `EDGES` in `lib/chipNames.ts` is keyed by the colours of the preset. Red, orange, green and black were
  measured on his chips, white, turquoise, purple, yellow and brown are off the maker's photographs and
  are believed less (`MAKER`). Another set, or another colour in the preset, falls back to the drawn
  colour and is believed least (`DRAWN`): it works, and asks more.
- The pictures the browser tests count (`e2e/fixtures`) have to show the real edge colours, not the
  ones the app draws: with those orange is read as yellow, and surely so.
- `lib/seamEye.ts` and `docs/live-stacks/eye.py` are twins in what they count: change one, change the
  other, fit again. `finder.bin` belongs to exactly one `finder.wasm`: the order of the numbers is the
  order in `finder.c`. The focal length `seamEye` wants is in **pixels of the picture it gets**.
- Only the player's own row may be counted: a pot 30 cm behind it stands right above it in the picture
  and was counted along until `ground` in `stackFinder.ts` (tables with a pot and with two rows: render
  them, `docs/live-stacks/scene.py`, whenever that rule is touched).
- The app has the CAMERA permission since 25.12.2026 (Capacitor asks for it when the page calls
  `getUserMedia`); with it declared, Android demands it for the system camera too, so once it is
  refused only the app settings help, and `LiveView` says so. It is not one of the four permissions
  Play Protect blocks sideloaded apps for (SMS read/receive, notification listener, accessibility).
- Android hides the camera app and the browser from an app that does not name them in `<queries>`.
  Capacitor never deletes the pictures it takes, `MainActivity.sweepPhotos` does.

## Decisions that stand — ask before touching any of these
- **Never push to `main`, deploy or build the APK without an explicit yes.** Work on a branch,
  show pictures, then `git merge --ff-only`.
- **No notification listener, ever.** Play Protect blocks the sideloaded APK
  (2026-12-10 and 2026-12-12). The music bubble stays as it is on `main`.
- **Firestore rules are written but not deployed, on purpose** ("niemand wird versuchen den Code
  zu knacken"). Do not deploy them on your own initiative; order of steps in the archive.
- **Silent app.** Sound from the TV takes over the Sonos.
- Never read or print anything under `keystore/`. Changing the key costs one reinstall — the
  user decides.
- `androidScheme` / `hostname` in `capacitor.config.ts` stay pinned: changing them empties the
  app's storage on every phone.
- Turned down, do not offer again: rolling countdown digits, two equal columns on the Fold,
  tabletop/book posture layouts, a crown for the leader, the Sci-Fi radar, a dealing assistant,
  stacks above 100 chips and share-as-image in the optimizer.
- The TV link card stays on the phone. Only the host's phone runs the app during a night.
- Stacks are allowed to be roughly right; **anything that stops the game to count is wrong**.

## Run, check, ship
```bash
npm install
npm run dev            # :5173
npx tsc -b && npm test && npx oxlint
npm run build          # dist/
npm run test:e2e       # Playwright, needs a browser
```
- Feature branch → push → (after a yes) `git merge --ff-only` into `main` → Pages deploys itself.
- APK: `gh workflow run "Build Android APK" --ref <branch>`.
- After a deploy the service worker still shows the old build once — reload twice before judging.

## Traps
- **The TV may be Chromium 87** (webOS 22): no container query units, no `:has()`, no `:is()`, no
  `color-mix` in anything the TV needs. `useFitRows` and data attributes do that job.
- TV font sizes are written by a fitter in `TvMode.tsx`. Anything that changes a row's height
  while it measures can bring the old endless loop back. The e2e test "every name is whole and
  the list comes to rest" catches the cut names; the loop itself only showed up on a *paired*
  TV (LG user agent, dpr 2) with a mocked `liveSession` chunk — 5 of 98 random tables.
- GitHub's test runner has no graphics card and draws the 1080p big screen in software; on a slow
  evening that took longer than five seconds and kept a good build offline. So the tests wait
  longer there, and only there (`playwright.config.ts`).
- Never send `undefined` to Firestore (`ignoreUndefinedProperties` stays on; `getDb()` is the
  only place an instance is made).
- `.tv-bg-video` is `z-index: 0`, never −1.
- `lib/clockLogic.ts` is pure and shared: the TV owns the countdown in a live session, the phone
  only sends commands.
- Lists that `migrate()` lets through must be filtered: one malformed record used to black out
  every start.
- A sheet that measures something physical (the chip ruler) is never centred like a dialog.

## Where things are
| Area | Files |
|---|---|
| Big screen | `screens/TvMode.tsx`, `components/Tv*.tsx`, `design/tv*.css`, `lib/tvLayout.ts` |
| Phone tabs | `screens/{Plan,Chips,Table,Cash,Optimizer,Settings}Screen.tsx` |
| Players, stacks | `components/PlayerRoster.tsx`, `CountStack.tsx`, `StackShareRound.tsx`, `ChipRuler.tsx` |
| Chip maths | `lib/distribution.ts`, `chipOptimizer.ts`, `planning.ts`, `stackShare.ts` |
| Money | `lib/settle.ts`, `payouts.ts`, `money.ts`, `leagueStats.ts`, `awards.ts` |
| Live sync | `lib/liveSession.ts`, `liveData.ts`, `useLiveHostSync.ts`, `firebase.ts` |
| Clock | `lib/clockLogic.ts`, `localClock.ts`, `useHostClock.ts` |
| Fold layouts | `lib/windowLayout.ts`, `components/Support.tsx`, `design/shell.css` |
| Text | `lib/i18n.ts` (every key in both languages) |

## Open
0. `feature/live-table`: his yes, then the Fold (does it run smoothly, does the case get in the way of
   scrolling?), the LG and the Xbox, and how far behind the wall is with a real connection.
1. Look at `main` on the LG and on the Fold.
2. Live count: his next evening with the mixed stacks. The line under the list says how many of the
   proved stacks the phone had right with HIS chips. "Share this picture" in a player's stacks
   sends the photo with the right numbers and what the phone saw in the file name: that is
   training data (`docs/live-stacks/finder/`), and a photo with white, turquoise, purple, yellow or
   brown chips turns a colour of the maker's into a measured one (`EDGES`).
3. Signing: move the key into a GitHub secret. Costs one uninstall + reinstall (export a backup
   first), so the user decides when.
4. `targetSdk` 34 → 35 needs an edge-to-edge pass first (see the archive).
