import assert from 'node:assert/strict';
import { BANK, flowsBetween, type FlowRow } from './chipFlows.ts';

const U = 0.01;
const table: FlowRow[] = [
  { id: 'a', chips: 1000, buyIn: 10, cashOut: 0 },
  { id: 'b', chips: 415, buyIn: 10, cashOut: 0 },
  { id: 'c', chips: 2130, buyIn: 20, cashOut: 0 },
];
const change = (id: string, patch: Partial<FlowRow>) => table.map((r) => (r.id === id ? { ...r, ...patch } : r));

// nothing happened
assert.deepEqual(flowsBetween(table, table, U), []);

// a rebuy comes out of the case, and "Undo" puts it back
const rebuy = change('b', { chips: 1415, buyIn: 20 });
assert.deepEqual(flowsBetween(table, rebuy, U), [{ from: BANK, to: 'b', units: 1000, kind: 'buyin' }]);
assert.deepEqual(flowsBetween(rebuy, table, U), [{ from: 'b', to: BANK, units: 1000, kind: 'cashout' }]);

// a pot goes from one to the other, whole or in part, and back
const pot = table.map((r) => (r.id === 'b' ? { ...r, chips: undefined } : r.id === 'c' ? { ...r, chips: 2545 } : r));
assert.deepEqual(flowsBetween(table, pot, U), [{ from: 'b', to: 'c', units: 415, kind: 'pot' }]);
assert.deepEqual(flowsBetween(pot, table, U), [{ from: 'c', to: 'b', units: 415, kind: 'pot' }]);

// two lose to one
const three = table.map((r) => ({ ...r, chips: { a: 700, b: 215, c: 2630 }[r.id] }));
assert.deepEqual(flowsBetween(table, three, U).map((f) => [f.from, f.to, f.units]), [['a', 'c', 300], ['b', 'c', 200]]);

// leaving: the stack goes back into the case; coming back takes it out again
const gone = change('c', { chips: undefined, cashOut: 21.3, out: true });
assert.deepEqual(flowsBetween(table, gone, U), [{ from: 'c', to: BANK, units: 2130, kind: 'cashout' }]);
assert.deepEqual(flowsBetween(gone, table, U), [{ from: BANK, to: 'c', units: 2130, kind: 'buyin' }]);

// sitting down, and being taken off the list
assert.deepEqual(flowsBetween(table.slice(0, 2), table, U), [{ from: BANK, to: 'c', units: 2130, kind: 'buyin' }]);
assert.deepEqual(flowsBetween(table, table.slice(1), U), [{ from: 'a', to: BANK, units: 1000, kind: 'cashout' }]);

// one stack typed anew is a correction: nobody has lost it
assert.deepEqual(flowsBetween(table, change('a', { chips: 1300 }), U), []);
// a whole round counted, and it does not add up: no story is made up
assert.deepEqual(flowsBetween(table, table.map((r) => ({ ...r, chips: { a: 900, b: 600, c: 2000 }[r.id] })), U), []);

// busted without a word about who has it: the row is out, the chips go nowhere by themselves
assert.deepEqual(flowsBetween(table, change('b', { out: true, chips: undefined }), U), []);
console.log('chipFlows ok');
