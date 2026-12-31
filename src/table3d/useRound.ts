import { useMemo } from 'react';
import { hasLeft } from '../lib/left';
import { CASE_D, CASE_GAP, CASE_Y, project, RAIL_W, type Laid, type Seat } from '../lib/tableFit';
import { caseOrder, dealtStack, kindsOnTable, stacksRound } from '../lib/tableStacks';
import type { Denomination, LedgerPlayer, SessionConfig } from '../types';
import type { ChipKind, TablePlayer } from './scene';

/**
 * Who sits where, with which chips in front of them, and where the case stands.
 *
 * One answer for the phone (components/LiveTable) and for the wall (components/TvTableLive).
 * It is the reason why both show the same table: there is nowhere for them to disagree.
 *
 * `k`: how many times the size of a phone the window is (lib/tableWall). `least`: in a
 * tournament the small chips are raced off as the blinds go up, from then on nobody has any.
 */
export function useRound(ledger: LedgerPlayer[], denominations: Denomination[], session: SessionConfig, unit: number, laid: Laid | null, { k = 1, least = 0 } = {}) {
  const fit = laid?.fit ?? null;
  const ids = ledger.map((p) => p.id).join('|');
  const seats = useMemo(() => {
    const m = new Map<string, Seat>();
    laid?.seats.forEach((s, i) => ledger[i] && m.set(ledger[i].id, s));
    return m;
  }, [laid, ids]); // eslint-disable-line react-hooks/exhaustive-deps
  /** the case stands bottom left, from this pixel to that one */
  const caseAt = useMemo(() => {
    if (!fit) return { x: 0, half: 0, z: 0 };
    const z = fit.b + RAIL_W + CASE_GAP + CASE_D / 2;
    const { depth } = project(fit, { x: 0, y: CASE_Y, z });
    const scale = (fit.px * fit.dist) / depth;
    const from = 14 * k;
    const to = Math.min(fit.w - 178 * k, 330 * k);
    return { x: ((from + to) / 2 - fit.w / 2) / scale, half: (to - from) / 2 / scale, z };
  }, [fit, k]);

  const base = useMemo(() => {
    const dealt = dealtStack(denominations, session, unit);
    const still = dealt.filter((c) => c.value >= least);
    return still.length ? still : dealt;
  }, [denominations, session, unit, least]);
  const kinds = useMemo<ChipKind[]>(() => kindsOnTable(denominations, base), [denominations, base]);
  const caseKinds = useMemo(() => caseOrder(kinds, base), [kinds, base]);

  /** whoever has the most, if it is one person */
  const leader = useMemo(() => {
    const most = ledger.reduce((m, p) => (hasLeft(p) ? m : Math.max(m, p.chips || 0)), 0);
    const first = ledger.filter((p) => !hasLeft(p) && (p.chips || 0) === most);
    return ledger.length > 1 && most > 0 && first.length === 1 ? first[0].id : null;
  }, [ledger]);
  const players = useMemo<TablePlayer[]>(() => {
    const stacks = stacksRound(ledger.map((p) => (hasLeft(p) ? null : p.chips || 0)), base, kinds.map((x) => x.value), fit, ledger.map((p) => seats.get(p.id)), ledger.map((p) => p.pile));
    return ledger.map((p, i) => ({ id: p.id, emoji: p.emoji || '🙂', out: hasLeft(p), leader: p.id === leader, ...stacks[i] }));
  }, [ledger, base, kinds, leader, fit, seats]);

  return { fit, seats, caseAt, base, kinds, caseKinds, leader, players };
}
