import { useEffect, useMemo, useRef, useState } from 'react';
import LiveView from './LiveView';
import PhotoCount, { type PhotoFinish } from './PhotoCount';
import { useBackHandler } from '../lib/backHandler';
import { hasCamera } from '../lib/camera';
import { chipsTonight, onTheTable, seatedPlayers } from '../lib/chipsTonight';
import { unitsOf, valuesOf, type Part } from '../lib/chipScan';
import { canLook, eyeStats, look } from '../lib/eye';
import { useT } from '../lib/i18n';
import { shareImage } from '../lib/outside';
import type { PotMove } from '../lib/potMove';
import { dropShots, hasNumbers, keepScore, openStacks, phoneScore, useShots, wilson } from '../lib/scanSession';
import { useStore } from '../store';
import type { LedgerSnapshot } from '../types';

/**
 * Counting the table with the camera, inside the app.
 *
 * It opens with the camera on (components/LiveView): point the phone at a player's stacks,
 * see what it counts, press the button. What is beyond doubt is in the table that very
 * moment, so the big screen follows the walk round the table; the way back is the one "undo"
 * for the whole round. What nobody could settle on the spot waits in the list
 * (components/PhotoCount).
 *
 * The phone does all of this alone. There used to be a second way, over Claude; there is only
 * this one now (28.12.2026).
 */
export default function PhotoRound({
  only,
  levelIdx,
  onClose,
  onUndoable,
  onSwitchStyle,
}: {
  /** just this player's stacks: they were tapped at the table (components/LiveTable) */
  only?: string;
  /** the blinds being played, in a tournament: rebuys are paid out in other chips later on */
  levelIdx?: number | null;
  onClose: () => void;
  onUndoable?: (previous: LedgerSnapshot, label?: string, move?: PotMove) => void;
  /** back to the question of how to count */
  onSwitchStyle: () => void;
}) {
  const { state, dispatch } = useStore();
  const t = useT();
  const shots = useShots();
  const { ledger, settings, denominations } = state;
  const { unitValue, currency } = settings;
  const lang = settings.language ?? 'en';

  /** what everybody had when this round began: the table is being written to as it goes on */
  const [start] = useState(() => new Map(ledger.map((p) => [p.id, p.chips || 0])));
  const players = useMemo(
    () => seatedPlayers(state).filter((p) => !only || p.id === only).map((p) => ({ id: p.id, name: p.name || 'Player', emoji: p.emoji, before: start.get(p.id) ?? 0 })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ledger],
  );
  // one stack alone cannot be held against the money of the whole table
  const total = only ? 0 : onTheTable(state);
  // what was handed out does not change while it is being counted
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const chips = useMemo(() => chipsTonight(state, levelIdx), [denominations, levelIdx]);

  const [eye] = useState(canLook);
  const live = eye && hasCamera();
  /** what this round has written into the table, and what the table was before it */
  const book = useRef<{ before: LedgerSnapshot; at: number; units: Map<string, number>; exact: boolean } | null>(null);
  const write = (entries: { id: string; units: number; rows: Part[] }[]) => {
    const fresh = entries.filter((e) => book.current?.units.get(e.id) !== e.units);
    if (!fresh.length) return;
    book.current ??= { before: ledger, at: Date.now(), units: new Map(), exact: false };
    for (const e of fresh) book.current.units.set(e.id, e.units);
    dispatch({
      type: 'LEDGER_SET_CHIPS_MANY',
      entries: fresh.map((e) => ({ id: e.id, chips: e.units > 0 ? e.units : undefined, pile: valuesOf(e.rows, chips) })),
      since: book.current.at,
    });
  };
  // What was counted without a doubt goes straight into the table.
  useEffect(() => {
    write(players
      .filter(({ id }) => hasNumbers(shots[id]) && (shots[id].seen || shots[id].rest) && !openStacks(shots[id]))
      .map(({ id }) => ({ id, units: unitsOf(shots[id].rows, chips), rows: shots[id].rows })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shots, chips]);

  // however this sheet is closed: one way back for the whole round
  const leaving = useRef(() => {});
  leaving.current = () => {
    dispatch({ type: 'COUNTING_SET', progress: null });
    const b = book.current;
    if (!b) return;
    book.current = null;
    // a single stack after a big pot: then only one question is left, who the chips came from
    const [[id, units]] = b.units;
    const move = b.units.size === 1 && !b.exact && start.get(id) ? { id, units: units - start.get(id)!, since: b.at } : undefined;
    onUndoable?.(b.before, b.exact ? t('scan.savedExact') : t(b.units.size === 1 ? 'scan.savedOne' : 'scan.saved', { n: b.units.size }), move);
    dropShots([...b.units.keys()].filter((id) => !openStacks(shots[id])));
  };
  useEffect(() => () => leaving.current(), []);

  /** That was it: what is still open is taken as it stands, because somebody has said so. */
  const finish = ({ results, exact }: PhotoFinish) => {
    write(results);
    if (book.current) book.current.exact = exact;
    // keep score only of what was proved — see lib/scanSession
    for (const { id } of results) if ((exact || shots[id]?.checked) && !shots[id]?.rest) keepScore(id, shots[id]);
    dropShots(results.map((r) => r.id)); // a photo still being counted stays in the queue
    onClose();
  };
  // the list and the camera have a way back of their own
  useBackHandler(!players.length || !chips.length, onClose);

  if (players.length === 0 || chips.length === 0) {
    return (
      <div className="cr-sheet" role="dialog" aria-modal="true">
        <div className="cr-body">
          <div className="empty">{t('count.noPlayers')}</div>
          <button className="btn btn-primary btn-block" onClick={onClose}>{t('count.close')}</button>
        </div>
      </div>
    );
  }

  const score = phoneScore();
  const eyes = eyeStats();
  return (
    <PhotoCount
      t={t}
      lang={lang}
      players={players}
      chips={chips}
      unit={unitValue}
      currency={currency}
      total={total > 0 ? total : null}
      alone={!!only}
      eye={eye ? look : null}
      live={live ? (to) => <LiveView {...to} t={t} lang={lang} chips={chips} unit={unitValue} currency={currency} /> : undefined}
      onClose={onClose}
      onShot={only ? undefined : (n, p, units) => {
        // the big screen follows the walk round the table
        dispatch({ type: 'COUNTING_SET', progress: { index: n, total: players.length, name: p.name, emoji: p.emoji, at: Date.now(), ...(units === undefined ? {} : { amount: units * unitValue }) } });
      }}
      onShare={(photo, name) => void shareImage(photo, name).catch(() => {})}
      onWalked={finish}
      finish={(f) => {
        const waiting = f.results.filter((r) => book.current?.units.get(r.id) !== r.units).length;
        const label = !waiting ? t('scan.finished') : f.all ? t('scan.apply') : f.results.length === 1 ? t('scan.applyOne') : t('scan.applySome', { n: f.results.length });
        return <button className={`btn ${f.all && (f.exact || f.over) ? 'btn-primary ph-snap' : 'btn-ghost'}`} onClick={() => finish(f)}>{label}</button>;
      }}
      foot={
        <div className="ph-foot">
          {score && <>{t('scan.score', { hit: score.hit, n: score.n, pct: Math.round((score.hit / score.n) * 100), lo: wilson(score.hit, score.n)[0], hi: wilson(score.hit, score.n)[1] })}<br /></>}
          {eyes && <>{t('live.stats', { w: eyes.w, h: eyes.h, ms: Math.round(eyes.ms), px: Math.round(eyes.chip), deg: Math.round(eyes.angle) })}<br /></>}
          <button className="link-btn" onClick={onSwitchStyle}>{t('count.otherPhoto')}</button>
        </div>
      }
    />
  );
}
