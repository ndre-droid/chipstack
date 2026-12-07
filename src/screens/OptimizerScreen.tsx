import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import {
  optimize,
  optimizeAllSb,
  feelLabel,
  handsUntilBroke,
  tourneyLevels,
  minutesUntilShort,
  colorUps,
  betLadder,
  bbOf,
  BIG_CHIP_MAX_BB,
  SMALL_TARGET,
  type BlindMode,
  type OptChip,
  type OptDistribution,
  type OptResult,
} from '../lib/chipOptimizer';
import ChipStackViz from '../components/ChipStackViz';
import { IconAlert, IconLock, IconPlus } from '../components/Icons';
import type { Denomination } from '../types';
import './optimizer.css';

/**
 * Optimizer tab: move sliders, watch which starting stack gives the best play.
 * Everything is relative to the big blind; no money involved. Reads the chip
 * inventory from the store (read-only) and keeps its own settings in localStorage,
 * so nothing else in the app is touched by it.
 *
 * Built around one question — "what does each player get?" — so the answer (the
 * stacks) leads, the three best options sit right under it, and every control below
 * changes them live. When the stacks scroll away on a folded phone, a slim bar keeps
 * the answer pinned to the top.
 */

type Mode = 'cash' | 'tourney';
interface OptSettings {
  players: number;
  limit: number;
  sb: number;
  autoSb: boolean;
  targetBB: number;
  mode: Mode;
  levelMin: number;
  locks: Record<string, number>;
  colors: Record<string, string>;
  blindMode: BlindMode;
  /** the user's own saved setups */
  saved: SavedPreset[];
}
/** what a saved preset restores — everything except colours and the saved list itself */
type PresetValues = Omit<OptSettings, 'colors' | 'saved'>;
interface SavedPreset {
  id: string;
  name: string;
  values: PresetValues;
}
const PRESET_KEYS: (keyof PresetValues)[] = ['players', 'limit', 'sb', 'autoSb', 'targetBB', 'mode', 'levelMin', 'locks', 'blindMode'];
const pickValues = (s: PresetValues): PresetValues => Object.fromEntries(PRESET_KEYS.map((k) => [k, s[k]])) as unknown as PresetValues;
const sameValues = (a: PresetValues, b: PresetValues) => JSON.stringify(pickValues(a)) === JSON.stringify(pickValues(b));

const KEY = 'chipstack.optimizer.v1';
const LIMIT_MAX = 100; // beyond this the live brute force stops being live (~1 s per change)
const DEFAULTS: OptSettings = {
  players: 2,
  limit: 29,
  sb: 5,
  autoSb: false,
  targetBB: 150,
  mode: 'cash',
  levelMin: 20,
  locks: {},
  colors: {},
  blindMode: 'sbbb',
  saved: [],
};

const PRESETS: { id: string; label: string; sub: string; apply: Partial<OptSettings> }[] = [
  { id: 'beginner', label: 'Anfänger', sub: '150 BB · fest', apply: { targetBB: 150, mode: 'cash' } },
  { id: 'normal', label: 'Normal', sub: '100 BB', apply: { targetBB: 100 } },
  { id: 'turbo', label: 'Turbo', sub: '40 BB · steigend', apply: { targetBB: 40, mode: 'tourney' } },
];

function load(): OptSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<OptSettings>) };
  } catch {
    return DEFAULTS;
  }
}

const n0 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const deStr = (v: number) => n0(v).replace('.', ',');

interface Calc {
  result: OptResult | null;
  rows: { sb: number; result: OptResult }[] | null;
}

function run(
  chips: OptChip[],
  players: number,
  limit: number,
  targetBB: number,
  locks: Record<string, number>,
  autoSb: boolean,
  sb: number,
  blindMode: BlindMode,
): Calc {
  const base = { chips, players, maxPerPlayer: Math.floor(limit / players), targetBB, locks, blindMode };
  if (autoSb) {
    const rows = optimizeAllSb(base);
    return { result: rows[0]?.result ?? null, rows };
  }
  return { result: optimize({ ...base, sb }), rows: null };
}

export default function OptimizerScreen() {
  const { state } = useStore();
  const [s, setS] = useState<OptSettings>(load);
  const [pick, setPick] = useState(0);
  const set = (patch: Partial<OptSettings>) => setS((p) => ({ ...p, ...patch }));

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* private mode — settings just won't survive a reload */
    }
  }, [s]);

  const denoms = useMemo(
    () => state.denominations.filter((d) => d.enabled && d.count > 0).sort((a, b) => a.value - b.value),
    [state.denominations],
  );
  const chips: OptChip[] = useMemo(() => denoms.map((d) => ({ id: d.id, value: d.value, count: d.count })), [denoms]);
  const values = useMemo(() => [...new Set(denoms.map((d) => d.value))], [denoms]);
  const totalOwned = denoms.reduce((a, d) => a + d.count, 0);
  const limitMax = Math.max(4, Math.min(LIMIT_MAX, totalOwned));
  const limit = Math.min(s.limit, limitMax);
  const maxPP = Math.floor(limit / s.players);
  const leftover = limit - maxPP * s.players;
  const manualSb = values.includes(s.sb) ? s.sb : (values[0] ?? s.sb);

  const colorOf = (id: string) => s.colors[id] ?? denoms.find((d) => d.id === id)?.color ?? '#888';

  // the heavy part runs on the deferred copy, so the controls never wait on it
  const calcInput = useDeferredValue(
    useMemo(
      () => ({ chips, players: s.players, limit, targetBB: s.targetBB, locks: s.locks, autoSb: s.autoSb, sb: manualSb, blindMode: s.blindMode }),
      [chips, s.players, limit, s.targetBB, s.locks, s.autoSb, manualSb, s.blindMode],
    ),
  );
  const calc = useMemo(
    () =>
      run(calcInput.chips, calcInput.players, calcInput.limit, calcInput.targetBB, calcInput.locks, calcInput.autoSb, calcInput.sb, calcInput.blindMode),
    [calcInput],
  );
  const stale = calcInput.players !== s.players || calcInput.limit !== limit || calcInput.targetBB !== s.targetBB;
  const bbOnly = s.blindMode === 'bb';
  const blindWord = bbOnly ? 'Blind' : 'Small Blind';

  const result = calc.result;
  const sb = result?.sb ?? manualSb;
  const bb = bbOf(sb, s.blindMode);
  const blindsText = (unit: number) => (bbOnly ? `nur BB ${unit}` : `${unit}/${2 * unit}`);

  useEffect(() => setPick(0), [calcInput]);
  const pickIdx = Math.min(pick, Math.max(0, (result?.top.length ?? 1) - 1));
  const chosen: OptDistribution | undefined = result?.top[pickIdx];

  /* The stack picture wants real Denomination objects (shape, accent, 3D) — the
     store's own, with this tab's colour overrides laid over them. */
  const vizDenoms: Denomination[] = useMemo(() => {
    if (!chosen) return [];
    return chosen.lines
      .map((l) => denoms.find((d) => d.id === l.id))
      .filter((d): d is Denomination => !!d)
      .map((d) => (s.colors[d.id] ? { ...d, color: s.colors[d.id] } : d));
  }, [chosen, denoms, s.colors]);
  const vizCounts = useMemo(() => Object.fromEntries((chosen?.lines ?? []).map((l) => [l.id, l.count])), [chosen]);

  /* One-tap ways out when nothing fits: each is tried for real and offered only if
     it actually produces a stack. */
  const fixes = useMemo(() => {
    if (!result || result.top.length) return [];
    const out: { label: string; patch: Partial<OptSettings> }[] = [];
    const tryIt = (label: string, patch: Partial<OptSettings>) => {
      if (out.length >= 3) return false;
      const n = { ...s, ...patch };
      const r = run(chips, n.players, Math.min(n.limit, limitMax), n.targetBB, n.locks, n.autoSb, values.includes(n.sb) ? n.sb : values[0], n.blindMode);
      if (!r.result?.top.length) return false;
      out.push({ label, patch });
      return true;
    };
    if (Object.keys(s.locks).length) tryIt('Alle Locks lösen', { locks: {} });
    for (let l = limit + 1; l <= limitMax; l++) if (tryIt(`Chips gesamt ${l}`, { limit: l })) break;
    if (!s.autoSb) tryIt(`${blindWord} automatisch`, { autoSb: true });
    for (let p = s.players - 1; p >= 2; p--) if (tryIt(`${p} Spieler`, { players: p })) break;
    return out;
    // only recomputed when the (deferred) result changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  /* The slim bar: shown only while the stacks are scrolled out of sight. */
  const heroRef = useRef<HTMLDivElement>(null);
  const [heroVisible, setHeroVisible] = useState(true);
  const hasHero = !!chosen;
  useEffect(() => {
    const el = heroRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setHeroVisible(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [hasHero]);

  const activePreset = PRESETS.find((p) => Object.entries(p.apply).every(([k, v]) => s[k as keyof OptSettings] === v))?.id;
  const activeSaved = s.saved.find((p) => sameValues(p.values, s))?.id;
  const [naming, setNaming] = useState<string | null>(null);
  const savePreset = () => {
    const name = (naming ?? '').trim();
    if (!name) return;
    const preset: SavedPreset = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, values: pickValues(s) };
    set({ saved: [...s.saved.filter((p) => p.name !== name), preset] });
    setNaming(null);
  };

  const toggleLock = (id: string, count: number) => {
    const next = { ...s.locks };
    if (next[id] !== undefined) delete next[id];
    else next[id] = count;
    set({ locks: next });
  };

  if (!denoms.length) {
    return (
      <div className="opt">
        <div className="card">Kein Chip-Inventar hinterlegt. Lege im Chips-Tab Werte und Anzahl an.</div>
      </div>
    );
  }

  const failReasons =
    s.autoSb && calc.rows ? calc.rows.flatMap((r) => r.result.reasons.map((m) => `SB ${r.sb}: ${m}`)) : (result?.reasons ?? []);
  const lockCount = Object.keys(s.locks).length;
  const ladder = betLadder(sb, s.blindMode);
  const unpay = new Set(chosen?.unpayable ?? []);

  return (
    <div className="opt">
      {/* ---- slim sticky answer, only while the stacks are off screen ---- */}
      {chosen && (
        <button
          className={`opt-mini ${heroVisible ? '' : 'is-on'}`}
          onClick={() => heroRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          aria-hidden={heroVisible}
          tabIndex={heroVisible ? -1 : 0}
        >
          <span className="opt-mini-lines">
            {chosen.lines.map((l) => (
              <span key={l.id}>
                <i className="opt-dot" style={{ background: colorOf(l.id) }} />
                {l.count}×{l.value}
              </span>
            ))}
          </span>
          <span className="opt-mini-bb">
            <b>{deStr(chosen.stackBB)}</b> BB
          </span>
        </button>
      )}

      <div className={`opt-grid ${stale ? 'is-stale' : ''}`}>
        {/* ================= LEFT / TOP: the answer ================= */}
        <div className="opt-col-main">
          {result?.warnings.map((w) => (
            <div key={w} className="opt-note opt-warn opt-o1">
              <IconAlert size={18} /> {w}
            </div>
          ))}

          {!result || !chosen ? (
            <div className="card opt-fail opt-o1">
                            <strong>Keine gültige Verteilung{s.autoSb ? ` für irgendeinen ${blindWord}` : ` bei ${blindWord} ${sb}`}</strong>
              <ul>
                {failReasons.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
              {fixes.length > 0 && (
                <>
                  <div className="opt-sub mt12">So würde es passen:</div>
                  <div className="opt-fixes">
                    {fixes.map((f) => (
                      <button key={f.label} className="btn btn-sm btn-primary" onClick={() => set(f.patch)}>
                        {f.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              {/* hero: what every player gets — same stack picture as the Plan tab */}
              <div className="result-hero opt-hero opt-o1" ref={heroRef}>
                <div className="hero-eyebrow">
                                    Jeder Spieler bekommt · {bbOnly ? `nur BB ${bb}` : `SB ${sb} / BB ${bb}`}
                </div>
                <div className="hero-head">
                  <div className="big-num">
                    {chosen.chips} <small>Chips</small>
                  </div>
                  <div className="hero-depth">
                    <div className="n">
                      {deStr(chosen.stackBB)}
                      <span> BB</span>
                    </div>
                    <div className="l">{feelLabel(chosen.stackBB)}</div>
                  </div>
                </div>
                <div className="hero-sub">
                                    Wert {chosen.total} · {Math.floor(handsUntilBroke(chosen.total, sb, s.players, s.blindMode))} Hände bis pleite (nur Folden)
                </div>
                <ChipStackViz denoms={vizDenoms} counts={vizCounts} surface="plan" roomyChipSize={104} />
              </div>

              {/* the three options, side by side in the space one used to take */}
              <div className="opt-o2">
                <div className="section-label">
                  Top 3 <span className="hint">antippen zum Vergleichen</span>
                </div>
                <div className="opt-options">
                  {result.top.map((d, i) => (
                    <button key={i} className={`opt-option ${i === pickIdx ? 'is-picked' : ''}`} onClick={() => setPick(i)} aria-pressed={i === pickIdx}>
                                            <div className="opt-option-head">
                        <b>#{i + 1}</b>
                        {(d.unpayable.length > 0 || d.bigChipBB > BIG_CHIP_MAX_BB) && (
                          <span className="opt-warn-dot" title="großer Chip oder nicht alles wechselbar" />
                        )}
                      </div>
                      {d.lines.map((l) => (
                        <div key={l.id} className="opt-option-line">
                          <span className="opt-dot" style={{ background: colorOf(l.id) }} />
                          <span>
                            {l.count}×{l.value}
                          </span>
                        </div>
                      ))}
                      <div className="opt-option-foot">
                                                <b>{deStr(d.stackBB)}</b> BB
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* details of the picked option */}
              <div className="opt-o4">
                <div className="section-label">
                  Austeilen · Option #{pickIdx + 1}
                  <span className="hint">Schloss = fixieren</span>
                </div>
                <div className="card">
                  <table className="opt-table opt-table-tight opt-deal">
                    <thead>
                      <tr>
                        <th>Chip</th>
                        <th>pro Kopf</th>
                        <th>für {s.players}</th>
                        <th>Rest</th>
                        <th aria-label="fixieren" />
                      </tr>
                    </thead>
                    <tbody>
                      {chosen.lines.map((l) => {
                        const inv = denoms.find((d) => d.id === l.id)?.count ?? 0;
                        const locked = s.locks[l.id] !== undefined;
                        return (
                          <tr key={l.id}>
                            <td>
                              <span className="opt-dot" style={{ background: colorOf(l.id) }} /> {l.value}
                            </td>
                            <td>{l.count}×</td>
                            <td>{l.count * s.players}</td>
                            <td className="faint">{inv - l.count * s.players}</td>
                            <td>
                              <button
                                className={`opt-pin ${locked ? 'on' : ''}`}
                                onClick={() => toggleLock(l.id, l.count)}
                                aria-pressed={locked}
                                aria-label={locked ? `${l.value} lösen` : `${l.count}× ${l.value} fixieren`}
                              >
                                <IconLock size={18} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Σ {chosen.total}</td>
                        <td>{chosen.chips}</td>
                        <td>{chosen.chips * s.players}</td>
                        <td />
                        <td />
                      </tr>
                    </tfoot>
                  </table>

                  <div className="divider" />
                                    <div className="opt-sub">Spielbarkeit</div>
                  <Meter label="Größter Chip" detail={`${deStr(chosen.bigChipBB)} BB wert (gut: ≤ ${BIG_CHIP_MAX_BB})`} frac={chosen.parts.bigChip} />
                  <Meter label="Kleine Chips" detail={`${chosen.lines[0].count}× ${chosen.lines[0].value} (gut: ≥ ${SMALL_TARGET})`} frac={chosen.parts.small} />
                  <Meter label="Tiefe" detail={`${deStr(chosen.stackBB)} von ${s.targetBB} BB`} frac={chosen.parts.depth} />
                  <Meter label="Wechselgeld" detail={`${ladder.length - chosen.unpayable.length} von ${ladder.length} Einsätzen`} frac={chosen.parts.change} />

                  <div className="divider" />
                  <div className="opt-sub">
                    Wechselbarkeit 2–20 BB{' '}
                    <span className="faint">
                      {chosen.unpayable.length ? `· ${chosen.unpayable.length} nicht exakt zahlbar` : '· alles exakt zahlbar'}
                    </span>
                  </div>
                  <div className="opt-bets">
                    {ladder.map((a) => (
                      <span key={a} className={unpay.has(a) ? 'bad' : 'ok'} title={`${a} = ${deStr(a / bb)} BB`}>
                        {deStr(a / bb)}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {s.mode === 'tourney' && (
                <div className="opt-o5">
                  <div className="section-label">Turnier · {s.levelMin} Min. pro Level</div>
                  <div className="card">
                    <table className="opt-table opt-table-tight">
                      <thead>
                        <tr>
                          <th>Level</th>
                          <th>Blinds</th>
                          <th>Stack</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tourneyLevels(chosen.total, sb, 5, s.blindMode).map((l) => (
                          <tr key={l.level}>
                            <td>{l.level}</td>
                                                        <td>{bbOnly ? `BB ${l.bb}` : `${l.sb}/${l.bb}`}</td>
                            <td>
                              {deStr(l.stackBB)} BB · {feelLabel(l.stackBB)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {colorUps(chosen.lines, sb).map((c) => (
                      <div key={c.value} className="opt-note">
                        🎨 {c.value}er ab Level {c.level} nicht mehr nötig → einfärben
                      </div>
                    ))}
                    <div className="opt-note">
                      Grobe Schätzung: Durchschnittsstack &lt; 10 BB nach ca. <b>{fmtMin(minutesUntilShort(chosen.stackBB, s.levelMin))}</b> (Blinds ×2
                      pro Level, ohne Umverteilung und Ausscheiden).
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* ================= RIGHT / BELOW: the controls ================= */}
        <div className="opt-col-side">
          <div className="opt-o3">
            <div className="section-label">Einstellungen</div>
            <div className="card">
                            <div className="opt-presets">
                {PRESETS.map((p) => (
                  <button key={p.id} className={activePreset === p.id ? 'active' : ''} onClick={() => set(p.apply)}>
                    <b>{p.label}</b>
                    <span>{p.sub}</span>
                  </button>
                ))}
              </div>
              <div className="opt-saved">
                {s.saved.map((p) => (
                  <span key={p.id} className={`opt-saved-chip ${activeSaved === p.id ? 'active' : ''}`}>
                    <button onClick={() => set(p.values)}>{p.name}</button>
                    <button className="x" onClick={() => set({ saved: s.saved.filter((q) => q.id !== p.id) })} aria-label={`${p.name} löschen`}>
                      ×
                    </button>
                  </span>
                ))}
                {naming === null ? (
                  <button className="opt-saved-add" onClick={() => setNaming('')}>
                    <IconPlus size={16} /> Aktuelles speichern
                  </button>
                ) : (
                  <form
                    className="opt-saved-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      savePreset();
                    }}
                  >
                    <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="Name, z. B. Zu zweit" maxLength={24} />
                    <button type="submit" className="btn btn-sm btn-primary" disabled={!naming.trim()}>
                      OK
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNaming(null)} aria-label="Abbrechen">
                      ✕
                    </button>
                  </form>
                )}
              </div>

              <div className="opt-field">
                <span className="opt-field-label">Blinds</span>
                <div className="segmented">
                  <button className={!bbOnly ? 'active' : ''} onClick={() => set({ blindMode: 'sbbb' })}>
                    Small + Big Blind
                  </button>
                  <button className={bbOnly ? 'active' : ''} onClick={() => set({ blindMode: 'bb' })}>
                    Nur Big Blind
                  </button>
                </div>
                {bbOnly && <div className="opt-hint">Pro Hand zahlt nur einer den Blind = kleinster Chip. Weniger Wechseln, einfacher.</div>}
              </div>

              <div className="opt-field">
                <span className="opt-field-label">Spieler</span>
                <div className="opt-pills">
                  {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <button key={n} className={s.players === n ? 'active' : ''} onClick={() => set({ players: n })}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="opt-field">
                                <span className="opt-field-label">{bbOnly ? 'Blind (kleinster Chip)' : 'Small Blind (kleinster Chip)'}</span>
                <div className="opt-pills opt-pills-wrap">
                  <button className={s.autoSb ? 'active' : ''} onClick={() => set({ autoSb: true })}>
                    Auto
                  </button>
                  {values.map((v) => (
                    <button key={v} className={!s.autoSb && manualSb === v ? 'active' : ''} onClick={() => set({ sb: v, autoSb: false })}>
                      {v}
                    </button>
                  ))}
                </div>
                {s.autoSb && (
                  <div className="opt-hint">
                                        Auto wählt {blindsText(sb)} — Vergleich weiter unten.
                  </div>
                )}
              </div>

              <Slider
                label="Chips gesamt"
                value={limit}
                min={4}
                max={limitMax}
                onChange={(v) => set({ limit: v })}
                display={`${limit} → ${maxPP} pro Kopf`}
                stepper
              />
              {leftover > 0 && (
                <div className="opt-note">
                  {leftover === 1 ? '1 Chip bleibt übrig' : `${leftover} Chips bleiben übrig`} → als Dealer-Button nutzen
                </div>
              )}
              <Slider
                label="Ziel-Stacktiefe"
                value={s.targetBB}
                min={30}
                max={200}
                step={5}
                onChange={(v) => set({ targetBB: v })}
                display={`${s.targetBB} BB · ${feelLabel(s.targetBB)}`}
                stepper
              />

              <div className="segmented">
                <button className={s.mode === 'cash' ? 'active' : ''} onClick={() => set({ mode: 'cash' })}>
                  Cash · feste Blinds
                </button>
                <button className={s.mode === 'tourney' ? 'active' : ''} onClick={() => set({ mode: 'tourney' })}>
                  Turnier · steigend
                </button>
              </div>
              {s.mode === 'tourney' && (
                <Slider label="Level-Dauer" value={s.levelMin} min={5} max={60} step={5} onChange={(v) => set({ levelMin: v })} display={`${s.levelMin} Min.`} stepper />
              )}
            </div>
          </div>

          {s.autoSb && calc.rows && (
            <div className="opt-o6">
              <div className="section-label">
                                {bbOnly ? 'Blind-Vergleich' : 'SB-Vergleich'} <span className="hint">tippen = übernehmen</span>
              </div>
              <div className="card flush">
                <table className="opt-table opt-cmp">
                  <thead>
                    <tr>
                                            <th>Blinds</th>
                      <th>Beste Verteilung</th>
                      <th>BB</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calc.rows.map((r) => {
                      const b = r.result.top[0];
                      return (
                        <tr key={r.sb} onClick={() => set({ sb: r.sb, autoSb: false })} className={r.sb === sb ? 'is-best' : ''}>
                                                    <td>{blindsText(r.sb)}</td>
                          <td>{b ? b.lines.map((l) => `${l.count}×${l.value}`).join(' ') : <span className="faint">keine gültige</span>}</td>
                                                    <td>{b ? deStr(b.stackBB) : '–'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="opt-o7">
            <div className="section-label">
              Locks &amp; Farben
              <span className="hint">{lockCount ? `${lockCount} fixiert` : 'Anzahl pro Kopf fixieren'}</span>
            </div>
            <div className="card">
              {denoms.map((d) => {
                const lock = s.locks[d.id];
                const below = d.value < sb;
                return (
                  <div key={d.id} className={`opt-lock ${below ? 'is-off' : ''}`}>
                    <input
                      type="color"
                      value={colorOf(d.id)}
                      onChange={(e) => set({ colors: { ...s.colors, [d.id]: e.target.value } })}
                      aria-label={`Farbe ${d.value}`}
                    />
                    <span className="opt-lock-val">{d.value}</span>
                    <span className="faint opt-lock-inv">{below ? 'unter Blind' : `${d.count} im Koffer`}</span>
                    <select
                      value={lock === undefined ? '' : String(lock)}
                      onChange={(e) => {
                        const next = { ...s.locks };
                        if (e.target.value === '') delete next[d.id];
                        else next[d.id] = Number(e.target.value);
                        set({ locks: next });
                      }}
                      aria-label={`Lock ${d.value}`}
                      className={lock !== undefined ? 'on' : ''}
                    >
                      <option value="">frei</option>
                      {Array.from({ length: Math.max(1, maxPP) + 1 }, (_, i) => (
                        <option key={i} value={i}>
                          {i === 0 ? 'nie' : `genau ${i}×`}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
              <div className="opt-row-end">
                {lockCount > 0 && (
                  <button className="link-btn" onClick={() => set({ locks: {} })}>
                    Alle Locks lösen
                  </button>
                )}
                {Object.keys(s.colors).length > 0 && (
                  <button className="link-btn" onClick={() => set({ colors: {} })}>
                    Farben zurücksetzen
                  </button>
                )}
              </div>
              <div className="opt-note">Grundfarben und Inventar kommen aus dem Chips-Tab.</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function fmtMin(m: number) {
  if (m < 60) return `${m} Min.`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} Min.` : `${h} h`;
}

function Meter({ label, detail, frac }: { label: string; detail: string; frac: number }) {
  const pct = Math.max(0, Math.min(1, frac)) * 100;
  return (
    <div className="opt-meter">
      <div className="opt-meter-head">
                <span>{label}</span>
        <span className="faint">{detail}</span>
      </div>
      <div className="opt-meter-bar">
                <i style={{ width: `${pct}%` }} className={pct < 60 ? 'low' : ''} />
      </div>
    </div>
  );
}

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  display?: string;
  stepper?: boolean;
}) {
  const { label, value, min, max, step = 1, onChange, display, stepper } = props;
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  return (
    <div className="opt-slider">
      <div className="opt-slider-head">
        <span className="opt-field-label">{label}</span>
        <span className="opt-slider-value" aria-live="polite">{display ?? value}</span>
      </div>
      <div className={stepper ? 'slider-row' : undefined}>
        {stepper && (
          <button className="slider-step" onClick={() => onChange(clamp(value - step))} disabled={value <= min} aria-label={`${label} weniger`}>
            −
          </button>
        )}
        <input
          type="range"
          className="range"
          min={min}
          max={max}
          step={step}
          value={value}
          style={{ ['--pct' as string]: `${pct}%` }}
          onChange={(e) => onChange(+e.target.value)}
          aria-label={label}
          aria-valuetext={display ?? String(value)}
        />
        {stepper && (
          <button className="slider-step" onClick={() => onChange(clamp(value + step))} disabled={value >= max} aria-label={`${label} mehr`}>
            +
          </button>
        )}
      </div>
    </div>
  );
}
