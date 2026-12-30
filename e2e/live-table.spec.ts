import { expect, test, type Page } from '@playwright/test';

/**
 * The table one can touch (components/LiveTable, table3d/scene.ts).
 *
 * What is tested is what a finger does and what it does to the money: the picture itself
 * cannot be asserted, and the maths behind it has its own tests (lib/tableFit, chipFlows,
 * chipMotion, chipPiles).
 */
const NIGHT = [
  { id: 'a', name: 'Ann', emoji: '🦊', buyIn: 10, cashOut: 0, chips: 1500, stakeChips: 1000 },
  { id: 'b', name: 'Ben', emoji: '🐻', buyIn: 10, cashOut: 0, chips: 700, stakeChips: 1000 },
  { id: 'c', name: 'Cem', emoji: '🦉', buyIn: 10, cashOut: 0, chips: 800, stakeChips: 1000 },
];
type Row = { id: string; buyIn: number; cashOut: number; chips?: number; out?: boolean };

async function sit(page: Page, ledger: object[] = NIGHT, settings: object = {}, more: { timeline?: object[]; view?: string } = {}) {
  await page.addInitScript(({ people, extra, timeline, view }) => {
    if (localStorage.getItem('chipstack.state.v1')) return;
    localStorage.setItem('chipstack.state.v1', JSON.stringify({
      settings: { language: 'en', gameMode: 'cash', unitValue: 0.01, currency: '€', onboardedAt: 1, ...extra },
      session: { playerCount: Math.max(2, people.length), buyIn: 10 },
      ledger: people,
      timeline,
    }));
    localStorage.setItem('chipstack.view', view);
  }, { people: ledger, extra: settings, timeline: more.timeline ?? [], view: more.view ?? 'table' });
  await page.goto('/');
}
/** the table is there, or this machine has nothing to draw it with */
async function table(page: Page) {
  const can = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  test.skip(!can, 'no WebGL here');
  const lt = page.locator('.lt[data-ready]');
  await expect(lt).toBeVisible({ timeout: 25_000 });
  return lt;
}
const saved = (page: Page): Promise<Row[]> => page.evaluate(() => JSON.parse(localStorage.getItem('chipstack.state.v1')!).ledger);
const row = async (page: Page, id: string) => (await saved(page)).find((p) => p.id === id)!;

/** From one grip to another, the way a finger does it: down, a few steps, up. The chips hang
 *  above the finger, so it lets go a little below the place it means. */
async function pull(page: Page, from: string, to: string) {
  const mid = async (id: string) => {
    const b = (await page.locator(`[data-grip="${id}"]`).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const a = await mid(from);
  const b = await mid(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + (b.x - a.x) * 0.3, a.y + (b.y + 24 - a.y) * 0.3, { steps: 4 });
  await page.mouse.move(b.x, b.y + 24, { steps: 6 });
  await page.mouse.up();
}

test('chips out of the case are a buy-in, and one tap takes it back', async ({ page }) => {
  test.slow();
  await sit(page);
  await table(page);
  await pull(page, 'bank', 'b');
  await expect.poll(async () => (await row(page, 'b')).buyIn).toBe(20);
  expect((await row(page, 'b')).chips).toBe(1700);
  expect((await row(page, 'a')).buyIn, 'somebody else has paid').toBe(10);
  await expect(page.getByText(/Hand Ben €10/)).toBeVisible();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await row(page, 'b')).buyIn).toBe(10);
  expect((await row(page, 'b')).chips).toBe(700);
});

test('chips pushed from one player to another are a pot: no cent appears or disappears', async ({ page }) => {
  test.slow();
  await sit(page);
  await table(page);
  await pull(page, 'b', 'a');
  const ask = page.getByRole('group', { name: 'Ben → Ann' });
  await expect(ask).toBeVisible();
  expect((await row(page, 'b')).chips, 'nothing is booked before it is answered').toBe(700);
  await ask.getByRole('button', { name: '€2', exact: true }).click();
  await expect.poll(async () => (await row(page, 'a')).chips).toBe(1700);
  expect((await row(page, 'b')).chips).toBe(500);
  expect((await saved(page)).reduce((s, p) => s + (p.chips ?? 0), 0)).toBe(3000);
  expect((await saved(page)).reduce((s, p) => s + p.buyIn, 0), 'a pot is not a payment').toBe(30);

  // everything: the phone asks at once whether they buy in again
  await pull(page, 'b', 'c');
  await page.getByRole('group', { name: 'Ben → Cem' }).getByRole('button', { name: /All/ }).click();
  await expect.poll(async () => (await row(page, 'b')).chips).toBe(0);
  await page.getByRole('button', { name: 'Rebuy €10' }).click();
  await expect.poll(async () => (await row(page, 'b')).buyIn).toBe(20);
});

test('chips back into the case are a cash-out, after a question', async ({ page }) => {
  test.slow();
  await sit(page);
  await table(page);
  await pull(page, 'c', 'bank');
  await expect(page.getByText(/Cem/).last()).toBeVisible();
  expect((await row(page, 'c')).cashOut).toBe(0);
  await page.locator('.lt-panel .lt-pill.is-main').click();
  await expect.poll(async () => (await row(page, 'c')).cashOut).toBe(8);
  expect((await row(page, 'c')).out).toBe(true);
});

test('letting go over nothing changes nothing, and a tap opens what the list has', async ({ page }) => {
  test.slow();
  await sit(page);
  const lt = await table(page);
  const before = await saved(page);
  const box = (await lt.boundingBox())!;
  const b = (await page.locator('[data-grip="a"]').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.45, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const after = await saved(page);
  expect(after.map((p) => [p.id, p.chips, p.buyIn])).toEqual(before.map((p) => [p.id, p.chips, p.buyIn]));

  await page.locator('.lt-plate', { hasText: 'Ben' }).click();
  await expect(page.locator('.lt-dock .pr-row[data-pid="b"]')).toBeVisible();
});

test('the evening can be watched again, and it ends with what everybody has made of it', async ({ page }) => {
  test.slow();
  const t = Date.now() - 3 * 3_600_000;
  const trail = (...c: number[]) => c.map((chips, i) => ({ at: t + (i + 1) * 1_800_000, chips, base: 1000 }));
  await sit(page, [
    { ...NIGHT[0], chipHistory: trail(1300, 900, 1200, 1500) },
    { ...NIGHT[1], chipHistory: trail(900, 1300, 1000, 700) },
    { ...NIGHT[2], chipHistory: trail(800, 800, 800, 800) },
  ], {}, { view: 'cash' });
  await page.getByRole('button', { name: /fast forward/ }).click();
  const film = page.getByRole('dialog', { name: /fast forward/ });
  test.skip(!(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))), 'no WebGL here');
  await expect(film.locator('.film-stage[data-ready]')).toBeVisible({ timeout: 25_000 });
  await expect(film.getByText('Where it stands')).toBeVisible({ timeout: 40_000 });
  await expect(film.getByRole('listitem')).toHaveText([/Ann\+€5/, /Cem−€2/, /Ben−€3/]);
  await film.getByRole('button', { name: 'Done' }).click();
  await expect(film).toHaveCount(0);
});

test('whoever cashed out and bought back in is playing again, here and on the wall', async ({ page }) => {
  // their stack could not be typed, and the television went on saying that they had left
  const back = { id: 'd', name: 'Dana', emoji: '🐸', buyIn: 20, cashOut: 3.75, out: false, chips: 1000, stakeChips: 1000 };
  await sit(page, [...NIGHT, back], { rosterView: 'list' });
  const dana = page.locator('.pr-row[data-pid="d"]');
  await dana.locator('.pr-stack').click();
  await dana.locator('input').last().fill('7');
  await dana.locator('input').last().press('Enter');
  await expect.poll(async () => (await row(page, 'd')).chips).toBe(700);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?screen=tv');
  const seat = page.locator('.tvt-seat', { hasText: 'Dana' });
  await expect(seat).toContainText('€7', { timeout: 25_000 });
  await expect(seat).not.toHaveClass(/is-out/);
});

test('a device that cannot draw it gets the list, with everything on it', async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return /webgl/.test(kind) ? null : (real as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof real;
  });
  await sit(page);
  await expect(page.locator('main.is-active').getByRole('button', { name: 'Edit name' })).toHaveCount(3);
  await expect(page.locator('.lt')).toHaveCount(0);
});

test('a browser that has died of it twice is not asked a third time', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chipstack.drawGuard', JSON.stringify({ n: 2, at: Date.now() })));
  await sit(page);
  await expect(page.locator('main.is-active').getByRole('button', { name: 'Edit name' })).toHaveCount(3, { timeout: 15_000 });
  await expect(page.locator('.lt')).toHaveCount(0);
});

test.describe('a television that chokes on it', () => {
  // the service worker would fetch the good file past the route
  test.use({ serviceWorkers: 'block' });
  test('shows the drawn table instead', async ({ page }) => {
    // what a browser from 2020 does with today's three.js: it cannot even read it
    await page.route(/three\.module-[^/]*\.js$/, (r) => r.fulfill({ contentType: 'text/javascript', body: 'class A { static { }' }));
    await page.setViewportSize({ width: 1280, height: 720 });
    await sit(page);
    await page.goto('/?screen=tv');
    await expect(page.locator('.tvt-seat')).toHaveCount(3, { timeout: 25_000 });
    await expect(page.locator('.tvt-live')).toHaveCount(0);
  });
});
