import assert from 'node:assert/strict';
import { removablePlayerId } from './rosterTrim.ts';
import type { LedgerPlayer } from '../types.ts';

const seat = (id: string, extra: Partial<LedgerPlayer> = {}): LedgerPlayer => ({
  id, name: id, buyIn: 20, cashOut: 0, chips: 2000, stakeChips: 2000, ...extra,
});

// newest untouched seat goes first
assert.equal(removablePlayerId([seat('a'), seat('b'), seat('c')], 20), 'c');
// skips anybody something has happened to, newest first
assert.equal(removablePlayerId([seat('a'), seat('b'), seat('c', { buyIn: 40 })], 20), 'b');
assert.equal(removablePlayerId([seat('a'), seat('b', { out: true }), seat('c', { cashOut: 15 })], 20), 'a');
assert.equal(removablePlayerId([seat('a'), seat('b', { chips: 1500 })], 20), 'a');
assert.equal(removablePlayerId([seat('a'), seat('b', { chipHistory: [{ at: 1, chips: 2000 }] })], 20), 'a');
assert.equal(removablePlayerId([seat('a'), seat('b', { knockouts: 1 })], 20), 'a');
// a buy-in changed on the Chips tab after seating: those seats are no longer "as dealt"
assert.equal(removablePlayerId([seat('a')], 25), null);
// nothing safe to take
assert.equal(removablePlayerId([seat('a', { out: true })], 20), null);
assert.equal(removablePlayerId([], 20), null);
console.log('rosterTrim: ok');
