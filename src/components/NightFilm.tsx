import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import { useFmt, useT } from '../lib/i18n';
import { useBackHandler } from '../lib/backHandler';
import { useLight } from '../lib/useLight';
import { BANK, flowsBetween, type Flow } from '../lib/chipFlows';
import { nightFilm, worthPlaying } from '../lib/nightFilm';
import { EVENT_ICON, eventText } from '../lib/eventText';
import { caseOrder, dealtStack, kindsOnTable, stacksRound } from '../lib/tableStacks';
import { chip3dSupported } from '../lib/chip3d';
import { CASE_D, CASE_GAP, CASE_Y, layTable, plateOf, project, RAIL_W, TABLE_MAX } from '../lib/tableFit';
import { netOf } from '../lib/settle';
import { haptic } from '../lib/platform';
import { lookOf } from '../table3d/looks';
import { useTableScene } from '../table3d/useTableScene';
import type { TablePlayer, TableScene } from '../table3d/scene';
import { IconClose, IconPause, IconPlay } from './Icons';

/** how long one moment stays, and how much longer if something is written under it */
const STEP_MS = 1150;
const READ_MS = 650;

/** The way in: one button under the night's figures, once there is something to see. */
export function NightFilmButton() {
  const { state } = useStore();
  const t = useT();
  const [open, setOpen] = useState(false);
  const { ledger, timeline, settings } = state;
  const frames = useMemo(() => nightFilm(ledger, timeline, settings.unitValue), [ledger, timeline, settings.unitValue]);
  if (ledger.length < 2 || ledger.length > TABLE_MAX || !worthPlaying(frames) || !chip3dSupported()) return null;
  return (
    <>
      <button type="button" className="film-open" onClick={() => { setOpen(true); haptic(10); }}>
        <span className="film-play" aria-hidden><IconPlay size={20} /></span>
        <span>
          <b>{t('film.open')}</b>
          <small>{t('film.span', { from: clock(frames[0].at, settings.language), to: clock(frames[frames.length - 1].at, settings.language) })}</small>
        </span>
        <i aria-hidden>{ledger.slice(0, 6).map((p) => p.emoji || '🙂').join('')}</i>
      </button>
      {open && createPortal(<NightFilm onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

const clock = (at: number, lang?: string) => new Date(at).toLocaleTimeString(lang === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' });

/**
 * The evening again, on the table it was played on: everybody sits down, chips come out of
 * the case and wander from one to the other, and at the end it says how it went. Half a
 * minute, made of what the app has written down anyway (lib/nightFilm).
 */
export default function NightFilm({ onClose }: { onClose: () => void }) {
  const { state } = useStore();
  const t = useT();
  const { money } = useFmt();
  const { settings, session, denominations } = state;
  const { currency, unitValue: unit, language } = settings;
  // what is being watched does not change while it is being watched
  const [ledger] = useState(state.ledger);
  const [frames] = useState(() => nightFilm(state.ledger, state.timeline, unit));
  const n = ledger.length;
  const last = frames.length - 1;

  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [ended, setEnded] = useState(false);
  useBackHandler(true, onClose);

  const calm = settings.chipAnim === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lookId = lookOf(settings.skin, useLight());
  const lands = useRef(0);
  const { box, canvas, scene, size, ready } = useTableScene(
    lookId,
    {
      onLand: () => {
        const now = performance.now();
        if (now - lands.current < 60) return;
        lands.current = now;
        haptic(3);
      },
    },
    onClose,
  );

  const laid = useMemo(() => (size.w ? layTable(size.w, size.h, n) : null), [size, n]);
  const fit = laid?.fit ?? null;
  const base = useMemo(() => dealtStack(denominations, session, unit), [denominations, session, unit]);
  const kinds = useMemo(() => kindsOnTable(denominations, base), [denominations, base]);
  const seats = useMemo(() => new Map(ledger.map((p, i) => [p.id, laid?.seats[i]] as const).filter((x): x is [string, NonNullable<typeof x[1]>] => !!x[1])), [laid, ledger]);
  /** the case in the middle: nobody takes hold of it here */
  const caseAt = useMemo(() => {
    if (!fit) return { x: 0, half: 0 };
    const { depth } = project(fit, { x: 0, y: CASE_Y, z: fit.b + RAIL_W + CASE_GAP + CASE_D / 2 });
    return { x: 0, half: Math.min(fit.w - 40, 330) / 2 / ((fit.px * fit.dist) / depth) };
  }, [fit]);

  const frame = frames[at];
  const top = Math.max(0, ...frame.rows.map((r) => r.chips ?? 0));
  const leads = frame.rows.filter((r) => (r.chips ?? 0) === top && top > 0);
  const leader = leads.length === 1 ? leads[0].id : null;
  const players = useMemo<TablePlayer[]>(() => {
    const stacks = stacksRound(frame.rows.map((r) => (r.out ? null : r.chips ?? 0)), base, kinds.map((k) => k.value), fit, ledger.map((p) => seats.get(p.id)));
    return ledger.map((p, i) => ({ id: p.id, emoji: p.emoji || '🙂', out: !!frame.rows[i].out, leader: leader === p.id, ...stacks[i] }));
  }, [frame, base, kinds, fit, seats, ledger, leader]);

  /* ---- the picture ---- */
  const shown = useRef<{ scene: TableScene; at: number } | null>(null);
  const [flows, setFlows] = useState<Flow[]>([]);
  useEffect(() => {
    const s = scene.current;
    if (!s || !ready || !fit) return;
    const before = shown.current?.scene === s ? shown.current.at : null;
    s.setCalm(calm);
    s.setChips(caseOrder(kinds, base));
    s.setFit(fit, seats, caseAt, window.devicePixelRatio || 1);
    // one moment on is played, anything else is a jump
    const next = before !== null && at === before + 1 ? flowsBetween(frames[at - 1].rows, frame.rows, unit, true) : [];
    s.setTable(players, next, { intro: before === null, still: before !== null && at !== before && at !== before + 1 });
    if (before !== at) setFlows(next);
    shown.current = { scene: s, at };
  }, [ready, fit, seats, caseAt, players, kinds, base, calm, at, frame, frames, unit, scene]);

  const pool = frame.rows.reduce((s, r) => s + (r.buyIn ?? 0) - (r.cashOut ?? 0), 0);
  useEffect(() => {
    if (ready && fit) scene.current?.setPrint({ top: '', main: clock(frame.at, language), sub: '', foot: t('table3d.pool', { amount: money(Math.max(0, pool), currency) }) });
  }, [ready, fit, frame, language, pool, t, money, currency, scene]);
  useEffect(() => scene.current?.highlight(ended ? leader : null), [ended, leader, scene, at]);

  /* ---- and on it goes ---- */
  const said = frame.events.filter((e) => e.kind !== 'count');
  const line = said.slice(-2);
  const speaks = line.length > 0;
  /** half the table sitting down at once is one sentence, not four */
  const crowd = said.length > 1 && said.every((e) => e.kind === 'join');
  useEffect(() => {
    if (!playing || !ready || ended) return;
    const wait = at === 0 ? 1700 : at === last && !flows.length ? 600 : STEP_MS + (speaks ? READ_MS : 0);
    const h = window.setTimeout(() => {
      if (at < last) setAt(at + 1);
      else {
        setPlaying(false);
        setEnded(true);
        haptic([12, 60, 12, 60, 24]);
      }
    }, wait);
    return () => window.clearTimeout(h);
  }, [playing, ready, at, last, speaks, ended, flows]);
  const play = () => {
    if (ended || at === last) {
      setEnded(false);
      shown.current = null;
      setAt(0);
      setPlaying(true);
    } else setPlaying((v) => !v);
  };

  /** what this moment has brought everybody */
  const moved = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of flows) {
      if (f.to !== BANK) m.set(f.to, (m.get(f.to) ?? 0) + f.units);
      if (f.from !== BANK && f.kind === 'pot') m.set(f.from, (m.get(f.from) ?? 0) - f.units);
    }
    return m;
  }, [flows]);

  const table = ledger.map((p) => ({ ...p, net: netOf(p, unit) })).sort((a, b) => b.net - a.net);
  const over = ledger.every((p) => p.out);
  const lead = leader && ledger.find((p) => p.id === leader);

  return (
    <div className="film" role="dialog" aria-modal="true" aria-label={t('film.title')}>
      <div className="film-h">
        <b>{t('film.title')}</b>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
      </div>
      <div className="lt film-stage" ref={box} data-ready={ready ? '' : undefined} style={{ ['--lt-s' as string]: laid?.s ?? 1 } as CSSProperties}>
        <canvas key={lookId} className="lt-gl" ref={canvas} aria-hidden />
        {fit && ready && ledger.map((p, i) => {
          const s = seats.get(p.id);
          const r = frame.rows[i];
          if (!s) return null;
          const net = (r.cashOut ?? 0) + (r.out ? 0 : (r.chips ?? 0) * unit) - (r.buyIn ?? 0);
          const d = moved.get(p.id) ?? 0;
          return (
            <div key={p.id} className={`lt-seat${!r.here || r.out ? ' is-out' : ''}${leader === p.id ? ' is-leader' : ''}`}>
              <div className="lt-plate" data-side={s.side} style={plateOf(fit, s, laid?.s ?? 1)}>
                <span className="lt-name">{p.name || t('roster.name')}</span>
                {r.out ? <span className="lt-amt is-gone">{(r.cashOut ?? 0) > 0 ? t('roster.out') : t('roster.busted')}</span> : <span className="lt-amt"><b>{r.here ? money((r.chips ?? 0) * unit, currency) : '—'}</b></span>}
                {d !== 0 && <span key={at} className={`lt-pop ${d > 0 ? 'pos' : 'neg'}`} aria-hidden>{d > 0 ? '+' : '−'}{money(Math.round(Math.abs(d) * unit * 100) / 100, currency)}</span>}
                <span className={`lt-net ${net > 0.004 ? 'pos' : net < -0.004 ? 'neg' : ''}`}>{r.here ? `${net > 0.004 ? '+' : net < -0.004 ? '−' : '±'}${money(Math.abs(net), currency)}` : ' '}</span>
              </div>
            </div>
          );
        })}
      </div>

      {ended ? (
        <div className="film-end">
          <h3>{t(over ? 'film.over' : 'film.stands')}</h3>
          <ol>
            {table.map((p) => (
              <li key={p.id}>
                <i aria-hidden>{p.emoji || '🙂'}</i>
                <span>{p.name || 'Player'}</span>
                <b className={p.net > 0.004 ? 'pos' : p.net < -0.004 ? 'neg' : ''}>{p.net > 0.004 ? '+' : p.net < -0.004 ? '−' : '±'}{money(Math.abs(p.net), currency)}</b>
              </li>
            ))}
          </ol>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-ghost" style={{ flex: 1 }} onClick={play}>{t('film.again')}</button>
            <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={onClose}>{t('sheet.done')}</button>
          </div>
        </div>
      ) : (
        <div className="film-foot">
          <div className="film-line" key={at} role="status">
            {crowd ? (
              <span><i aria-hidden>{EVENT_ICON.join}</i>{t('film.joins', { names: said.map((e) => e.name).join(', ') })}</span>
            ) : speaks
              ? line.map((e) => <span key={e.id}><i aria-hidden>{EVENT_ICON[e.kind]}</i>{eventText(e, t, money, currency, unit)}</span>)
              : <span>{lead ? t('film.leads', { name: lead.name || 'Player', amount: money(top * unit, currency) }) : ' '}</span>}
          </div>
          <div className="film-bar">
            <button type="button" className="film-play" onClick={play} aria-label={t(playing ? 'film.pause' : 'film.play')}>
              {playing ? <IconPause size={22} /> : <IconPlay size={22} />}
            </button>
            <input
              type="range"
              className="range"
              min={0}
              max={last}
              step={1}
              value={at}
              style={{ ['--pct' as string]: `${(at / Math.max(1, last)) * 100}%` }}
              onChange={(e) => {
                setPlaying(false);
                setAt(+e.target.value);
              }}
              aria-label={t('film.title')}
              aria-valuetext={clock(frame.at, language)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
