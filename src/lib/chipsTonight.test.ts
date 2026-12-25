/**
 * Which colours can be on the table tonight? What the app itself has handed out.
 * Run: node --experimental-strip-types src/lib/chipsTonight.test.ts
 */
import { chipsTonight } from './chipsTonight.ts';
import type { AppState, Denomination, SessionConfig } from '../types.ts';

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};
const chip = (value: number, color: string, count = 80): Denomination => ({ id: String(value), value, color, accent: '#fff', count, enabled: true });
const denominations = [chip(5, '#d62f2f'), chip(10, '#2a5fd0'), chip(25, '#1f9d4d'), chip(100, '#1a1a1c'), chip(500, '#7a35c0'), chip(1000, '#f2c230'), chip(5000, '#e8791e'), chip(10000, '#8a5a2b')];
const session = {
  playerCount: 5, buyIn: 20, earlyRebuys: 1, lateRebuyAmount: 20, startLevelIdx: 0, smallBias: 0.5, maxDenoms: 0, useAllChips: false, excludedDenoms: [],
  blindLevels: [{ smallBlind: 10, bigBlind: 20 }, { smallBlind: 25, bigBlind: 50 }],
} as unknown as SessionConfig;
const table = (n: number, buyIn = 20) => ({
  denominations, session, settings: { unitValue: 0.01 } as AppState['settings'],
  ledger: Array.from({ length: n }, (_, i) => ({ id: String(i), name: `P${i}`, buyIn, cashOut: 0 })) as unknown as AppState['ledger'],
});
const odds = (s: ReturnType<typeof table>) => new Map(chipsTonight(s, 0).map((c) => [c.value, c.odds ?? 1]));

{
  const o = odds(table(5));
  const out = [...o].filter(([, p]) => p === 1).map(([v]) => v);
  ok('what a buy-in is paid out in is on the table', out.length >= 3 && out.every((v) => v <= 1000), out.join(' '));
  ok('the next larger one may be: somebody changed up', [...o].filter(([, p]) => p === 0.3).length === 1);
  const next = [...o].find(([, p]) => p === 0.3)![0];
  ok('...and it is the next one', next > Math.max(...out) && !denominations.some((d) => d.value > Math.max(...out) && d.value < next), `${next}`);
  ok('a chip worth all the money on the table and more is not', o.get(10000)! <= 0.05);
}
{
  const o = odds(table(2));
  ok('with 40 € in play nobody holds a chip worth 50 €', o.get(5000) === 0.002 && o.get(10000) === 0.002, `${o.get(5000)}`);
}
{
  const o = odds(table(5, 0));
  ok('nothing entered yet: every colour stays possible', [...o.values()].every((p) => p >= 0.05));
}

if (failed) throw new Error(`${failed} failed`);
console.log('chips tonight: all good');
