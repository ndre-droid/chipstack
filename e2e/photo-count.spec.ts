import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Counting the table with the camera.
 *
 * A camera is pointed at the stacks, and the phone finds and counts them all by itself - for
 * real, with the network that ships. Somebody presses the button, and only then is it written
 * down. Then the ways around it, for a device that has no camera to give or cannot look.
 *
 * The pictures are rendered ones (docs/live-stacks): `stacks` is a single turquoise chip, 14
 * orange ones, 18 black under 1 purple; `round` is 12 turquoise ones, 10 green, 5 orange,
 * 5 purple; `white` are 6 white ones under a blue lamp; `mixed` are two stacks from a real evening (28.12.2026), chip by chip as they
 * stood there, that the app of that day took for something else altogether.
 */
const picture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}.jpg`, import.meta.url));
const PHOTO = picture('stacks');
const WORTH = 10 + 14 * 50 + 18 * 100 + 500; // 3010 points, €30.10
const HELD = 12 * 10 + 10 * 25 + 5 * 50 + 5 * 500; // 3120 points, €31.20
// KKOOGOGOGOKOOOO and RORRKORORROKR
const MIXED = 3 * 100 + 9 * 50 + 3 * 25 + 7 * 5 + 4 * 50 + 2 * 100; // 1260 points, €12.60

/** everybody starts on a stack nobody would count, so that a number that did not move shows */
const OLD = 777;
const player = (id: string, name: string, buyIn: number) => ({ id, name, emoji: '🦊', buyIn, cashOut: 0, chips: OLD });
async function seat(page: Page, ledger: object[], more: object = {}) {
  await page.addInitScript(({ people, extra }) => {
    if (localStorage.getItem('chipstack.state.v1')) return;
    localStorage.setItem('chipstack.state.v1', JSON.stringify({
      settings: { language: 'en', gameMode: 'cash', unitValue: 0.01, currency: '€', onboardedAt: 1, ...extra },
      session: { playerCount: people.length, buyIn: 100 },
      ledger: people,
    }));
    localStorage.setItem('chipstack.view', 'table');
  }, { people: ledger, extra: more });
}
/** The stacks as they are saved — which the app does a moment after they change. */
const expectStacks = (page: Page, want: number[]) =>
  expect
    .poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger as { chips: number }[]).map((p) => p.chips)))
    .toEqual(want);
/** a browser from before the phone could look for itself */
const blind = (page: Page) => page.addInitScript(() => { delete (window as { OffscreenCanvas?: unknown }).OffscreenCanvas; });
/** There is no camera here, so the button falls back to the phone's own: a file input. */
async function snap(page: Page, name: string, photo = PHOTO) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: `Photo: ${name}` }).click()]);
  await chooser.setFiles(photo);
}
/** ... after it has said that there is no camera */
async function openList(page: Page) {
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  await expect(page.getByText('The camera does not open')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'List and other ways' }).click();
}

/**
 * A camera that is carried round the table: whoever's name is on the screen, their stacks
 * swing into the picture. Ben has the same chips as Ann, only the other way round.
 */
interface Scene { name: string; w: number; h: number; table: string }
const ROUND: Scene = { name: 'round', w: 780, h: 316, table: '#c2ab87' }; // with room beside them, or it asks for some
const WHITE_IN_BLUE_LIGHT: Scene = { name: 'white', w: 560, h: 428, table: '#54442f' };
const STACKS_OF_THAT_EVENING: Scene = { name: 'mixed', w: 800, h: 539, table: '#2a3d49' };
async function carryCamera(page: Page, scene = ROUND) {
  await page.addInitScript(({ src, w, h, table }) => {
    const c = document.createElement('canvas');
    c.width = 1080;
    c.height = 1920;
    const g = c.getContext('2d')!;
    const img = new Image();
    img.src = src;
    let name = '';
    let since = 0;
    const draw = () => {
      const now = document.querySelector('.lv .vf-who b')?.textContent ?? '';
      if (now !== name) { name = now; since = performance.now(); }
      const t = performance.now();
      const way = Math.max(0, 1 - (t - since) / 2000); // slowly: the runner has to see it move
      g.fillStyle = table;
      g.fillRect(0, 0, c.width, c.height);
      if (img.complete && name) {
        g.save();
        g.translate(540 + way * 1500 + 4 * Math.sin(t / 300), 800 + 3 * Math.sin(t / 470));
        if (name.includes('Ben')) g.scale(-1, 1);
        g.drawImage(img, -w / 2, -h / 2, w, h);
        g.restore();
      }
      requestAnimationFrame(draw);
    };
    draw();
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(20);
  }, { ...scene, src: `data:image/jpeg;base64,${readFileSync(picture(scene.name)).toString('base64')}` });
}
/** The colours of these chips are known from the round before (lib/chipLight). */
const seenBefore = (page: Page) =>
  page.addInitScript(() => localStorage.setItem('chipstack.scan.light', JSON.stringify({
    at: Date.now(),
    v: 2,
    known: [{ color: 'cyan', paint: [59, 95, 96] }, { color: 'green', paint: [54, 108, 68] }, { color: 'orange', paint: [134, 75, 52] }, { color: 'purple', paint: [67, 51, 61] }],
  })));
/** Point, see, press: what is on the screen is written down now, and not a moment earlier. */
async function press(page: Page, name: string) {
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await expect(camera.getByText('Is it right? Then press the button')).toBeVisible({ timeout: 80_000 });
  await camera.getByRole('button', { name: `Take it: ${name}` }).click();
}

test('the phone counts while it is pointed at the stacks, and writes nothing down until the button is pressed', async ({ page }) => {
  test.slow(); // the runner looks at a picture for as long as a phone looks at five
  await seenBefore(page);
  await seat(page, [player('a', 'Ann', HELD / 100), player('b', 'Ben', HELD / 100)]);
  await carryCamera(page);
  const asked: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://localhost') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) asked.push(r.url()); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await expect(camera).toContainText('1 of 2');
  await expect(camera.getByText('Is it right? Then press the button')).toBeVisible({ timeout: 80_000 });
  await expect(camera.locator('.lv-sum')).toHaveText('€31.20');
  // it is as sure as it will ever be, and still waits for somebody to say so
  await page.waitForTimeout(5000);
  await expect(camera).toContainText('1 of 2');
  await expectStacks(page, [OLD, OLD]);

  await camera.getByRole('button', { name: 'Take it: Ann' }).click();
  await expect(camera.getByRole('button', { name: 'Ann: €31.20' })).toBeVisible();
  await expect(camera).toContainText('2 of 2');
  await expectStacks(page, [HELD, OLD]); // the big screen has Ann's already
  await press(page, 'Ben');
  await expect(camera.getByText('The sum is right to the cent.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectStacks(page, [HELD, HELD]);
  // one point in the trail for the whole round
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger as { chipHistory: unknown[] }[]).map((p) => p.chipHistory.length))).toEqual([1, 1]);
  await expect(page.getByText('All counted, right to the cent')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectStacks(page, [OLD, OLD]);
  expect(asked).toEqual([]); // no picture has left the phone
});

test('stacks of many colours: every chip has its mark, and the money is right', async ({ page }) => {
  test.slow();
  await seat(page, [player('a', 'Ann', 50), player('b', 'Ben', 50)]);
  await carryCamera(page, STACKS_OF_THAT_EVENING);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await expect(camera.locator('.lv-sum')).toHaveText('€12.60', { timeout: 80_000 });
  // beside each stack a ladder with one rung for every chip (and one rectangle to lie on)
  await expect(camera.locator('.lv-ladder').first().locator('rect')).toHaveCount(16);
  await expect(camera.locator('.lv-ladder').last().locator('rect')).toHaveCount(14);
  await press(page, 'Ann');
  await expect(camera.getByRole('button', { name: 'Ann: €12.60' })).toBeVisible();
  await camera.getByRole('button', { name: 'Close' }).click();
  await expectStacks(page, [MIXED, OLD]);
});

test('a colour nobody can tell in this light: one tap, and it is known for the rest of the evening', async ({ page }) => {
  test.slow();
  await seat(page, [player('a', 'Ann', 50), player('b', 'Ben', 50), player('c', 'Cem', 50)]);
  await carryCamera(page, WHITE_IN_BLUE_LIGHT);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await press(page, 'Ann');
  const asks = camera.getByRole('heading', { name: /Which colour/ });
  await expect(asks).toBeVisible();
  await page.waitForTimeout(1500); // it waits for an answer, and the table does as well
  await expectStacks(page, [OLD, OLD, OLD]);
  for (let i = 0; i < 3 && (await asks.isVisible()); i++) await camera.locator('.lv-ask').getByRole('button', { name: 'White' }).click();
  await expect(camera.getByRole('button', { name: 'Ann: €0.06' })).toBeVisible();
  // the next one has chips like that as well
  await press(page, 'Ben');
  await expect(camera.getByRole('button', { name: 'Ben: €0.06' })).toBeVisible();
  await expect(camera).toContainText('3 of 3');
  await camera.getByRole('button', { name: 'Close' }).click();
  await expectStacks(page, [6, 6, OLD]);
});

test('pressed right away: it holds still for a moment and looks properly first', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [player('a', 'Ann', HELD / 100), player('b', 'Ben', 50)]);
  await carryCamera(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await camera.getByRole('button', { name: 'Ann', exact: true }).waitFor();
  await page.waitForTimeout(2200); // the stacks have swung into the picture
  await camera.getByRole('button', { name: 'Take it: Ann' }).click({ timeout: 80_000 });
  await expect(camera.getByRole('button', { name: 'Ann: €31.20' })).toBeVisible({ timeout: 80_000 });
  await camera.getByRole('button', { name: 'Close' }).click();
  await expectStacks(page, [HELD, OLD]);
});

test('one player after a big pot: count, close, done', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [player('a', 'Ann', 50), player('b', 'Ben', 50), player('c', 'Cem', 50)]);
  await carryCamera(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await camera.getByRole('button', { name: 'Ben', exact: true }).click();
  await press(page, 'Ben');
  await expect(camera.getByRole('button', { name: 'Ben: €31.20' })).toBeVisible();
  await camera.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('1 stack counted')).toBeVisible();
  await expectStacks(page, [OLD, HELD, OLD]);
});

test('a big pot: count the winner, tap who it came from', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [{ ...player('a', 'Ann', 50), chips: 4000 }, { ...player('b', 'Ben', 50), chips: 2000 }, { ...player('c', 'Cem', 50), chips: 900 }]);
  await carryCamera(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await camera.getByRole('button', { name: 'Ben', exact: true }).click();
  await press(page, 'Ben');
  await expect(camera.getByRole('button', { name: 'Ben: €31.20' })).toBeVisible();
  await camera.getByRole('button', { name: 'Close' }).click();
  const asks = page.getByRole('status').filter({ hasText: 'Ben has €11.20 more. From whom?' });
  await expect(asks.getByRole('button', { name: /Cem/ })).toHaveCount(0); // he did not have that much
  await asks.getByRole('button', { name: /Ann/ }).click();
  await expect(page.getByText('€11.20 from Ann to Ben')).toBeVisible();
  await expectStacks(page, [4000 - 1120, HELD, 900]);
  // both of them are one moment: one point in the trail, and one way back
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger as { chipHistory: unknown[] }[]).map((q) => q.chipHistory.length))).toEqual([1, 1, 1]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectStacks(page, [4000, 2000, 900]);
});

test('tapped at the 3D table: a photo of these stacks and nobody else\'s, and these very chips lie there', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [{ ...player('a', 'Ann', 50), chips: 5000 }, player('b', 'Ben', 40)], { liveTable: true });
  await carryCamera(page);
  await page.goto('/');
  test.skip(!(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))), 'no WebGL here');
  await expect(page.locator('.lt[data-ready]')).toBeVisible({ timeout: 25_000 });
  await page.locator('.lt-plate', { hasText: 'Ben' }).click();
  await page.getByRole('button', { name: 'Take a photo of the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await expect(camera).toContainText('Just these stacks');
  await expect(camera.getByRole('button', { name: 'Ann' })).toHaveCount(0);
  await press(page, 'Ben');
  // counted, entered, and the camera is gone without another tap
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 20_000 });
  await expectStacks(page, [5000, HELD]);
  const pile = () => page.evaluate(() => (JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger as { pile?: object[] }[])[1].pile);
  expect(await pile()).toEqual([{ value: 10, n: 12 }, { value: 25, n: 10 }, { value: 50, n: 5 }, { value: 500, n: 5 }]);
  // a stack that has grown came from somebody
  await page.locator('.lt-note').getByRole('button', { name: /Ann/ }).click();
  await expectStacks(page, [5000 - (HELD - OLD), HELD]);
  await page.locator('.lt-note').getByRole('button', { name: 'Undo' }).click();
  await expectStacks(page, [5000, OLD]);
  expect(await pile()).toBeUndefined();
});

test('the last one does not have to be counted: the rest is theirs, with one tap', async ({ page }) => {
  test.slow();
  await seenBefore(page);
  await seat(page, [player('a', 'Ann', HELD / 100), player('b', 'Ben', 12.4)]);
  await carryCamera(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera for the stacks' });
  await press(page, 'Ann');
  await camera.getByRole('button', { name: 'Rest: €12.40' }).click();
  await expect(camera.getByText('The sum is right to the cent.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectStacks(page, [HELD, 1240]);
});

test('no camera: photos from the camera app and the gallery are counted on the phone as well', async ({ page }) => {
  test.slow();
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', MIXED / 100), player('c', 'Cem', 5)]);
  await page.goto('/');
  await openList(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Photos from the gallery/ }).click()]);
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles([PHOTO]);
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€30.10', { timeout: 60_000 });
  await snap(page, 'Ben', picture('mixed'));
  await expect(page.getByRole('button', { name: /Ben/ })).toContainText('€12.60', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Photo: Cem' })).toBeVisible();
  // every stack can be looked at, with one row for every colour in it
  await page.getByRole('button', { name: /Ben/ }).click();
  await expect(page.getByRole('dialog', { name: 'Ben' }).getByRole('button', { name: /^Colour of stack/ })).toHaveCount(6);
  await page.getByRole('button', { name: 'That is right' }).click();
  await page.getByRole('button', { name: /Ann/ }).click();
  await page.getByRole('button', { name: 'That is right' }).click();
  await expectStacks(page, [WORTH, MIXED, OLD]);
});

test('a gap is named, and a number can be corrected', async ({ page }) => {
  test.slow();
  await seat(page, [player('a', 'Ann', (WORTH + 25) / 100)]);
  await page.goto('/');
  await openList(page);
  await snap(page, 'Ann');
  await expect(page.getByText('€0.25 missing.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('That is exactly 1 × Green (25).')).toBeVisible();

  // one green chip was lying behind the stacks
  await page.getByRole('button', { name: /Ann/ }).click();
  await page.getByRole('button', { name: 'Add a stack' }).click();
  await page.getByRole('button', { name: 'Green 25' }).click();
  await page.getByRole('button', { name: 'That is right' }).click();
  await expect(page.getByText('The sum is right to the cent.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expectStacks(page, [WORTH + 25]);
});

test('photos go on being counted while the game goes on', async ({ page }) => {
  test.slow();
  await seat(page, [player('a', 'Ann', WORTH / 100), player('b', 'Ben', 20)]);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/finder-[^/]*\.bin$/, async (route) => { await held; await route.continue(); });
  await page.goto('/');
  await openList(page);
  await snap(page, 'Ann');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('0 of 1 counted')).toBeVisible();
  release();
  await expect(page.getByText('Counted, not finished yet')).toBeVisible({ timeout: 60_000 });
  await page.getByText('Counted, not finished yet').click();
  await expect(page.getByRole('button', { name: /Ann/ })).toContainText('€30.10');
  await page.getByRole('button', { name: /Ann/ }).click();
  await page.getByRole('button', { name: 'That is right' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expectStacks(page, [WORTH, OLD]); // nobody photographed Ben: his stack stays
});

test('a device that cannot look says so, and there is another way to count', async ({ page }) => {
  await blind(page);
  await seat(page, [player('a', 'Ann', 10), player('b', 'Ben', 10)]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Count the stacks' }).click();
  await expect(page.getByText('The phone cannot count here by itself')).toBeVisible();
  await expect(page.getByRole('button', { name: /Photo|API|Claude/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Count another way/ }).click();
  await page.getByRole('button', { name: /I count for everyone/ }).click();
  await expect(page.getByText('Drag a bar')).toBeVisible();
});

test('the camera button is on the screen without scrolling, however many sit there', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await seat(page, ['Ann', 'Ben', 'Cem', 'Dora', 'Elif', 'Finn', 'Gül', 'Hugo'].map((name, i) => player(`p${i}`, name, 10)));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Count the stacks' })).toBeInViewport({ ratio: 1 });
});
