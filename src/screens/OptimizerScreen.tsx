import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import {
  optimize,
  optimizeAllSb,
  feelLabel,
  handsUntilBroke,
  tourneyLevels,
  minutesUntilShort,
  W1,
  W2,
  W3,
  type OptChip,
  type OptDistribution,
  type OptResult,
} from '../lib/chipOptimizer';
import './optimizer.css';

/**
 * Optimizer tab: move sliders, watch which starting stack gives the best play.
 * Everything is relative to the big blind; no money involved. Reads the chip
 * inventory from the store (read-only) and keeps its own settings in localStorage,
 * so nothing else in the app is touched by it.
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
}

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
};

const PRESETS: { id: string; label: string; apply: Partial<OptSettings> }[] = [
  { id: 'beginner', label: 'Anfänger', apply: { targetBB: 150, mode: 'cash' } },
  { id: 'normal', label: 'Normal', apply: { targetBB: 100 } },
  { id: 'turbo', label: 'Turbo', apply: { targetBB: 40, mode: 'tourney' } },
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
  const sbIdx = Math.max(0, values.indexOf(s.sb));
  const manualSb = values[sbIdx] ?? s.sb;

  const colorOf = (id: string) => s.colors[id] ?? denoms.find((d) => d.id === id)?.color ?? '#888';

  // the heavy part runs on the deferred copy, so the slider thumb never waits on it
  const calcInput = useDeferredValue(
    useMemo(
      () => ({ chips, players: s.players, maxPerPlayer: maxPP, targetBB: s.targetBB, locks: s.locks, autoSb: s.autoSb, sb: manualSb }),
      [chips, s.players, maxPP, s.targetBB, s.locks, s.autoSb, manualSb],
    ),
  );
  const calc = useMemo(() => {
    const base = { chips: calcInput.chips, players: calcInput.players, maxPerPlayer: calcInput.maxPerPlayer, targetBB: calcInput.targetBB, locks: calcInput.locks };
    if (calcInput.autoSb) {
      const rows = optimizeAllSb(base);
      return { result: rows[0]?.result ?? null, rows };
    }
    return { result: optimize({ ...base, sb: calcInput.sb }), rows: null as null | { sb: number; result: OptResult }[] };
  }, [calcInput]);
  const stale = calcInput.players !== s.players || calcInput.maxPerPlayer !== maxPP || calcInput.targetBB !== s.targetBB;

  const result = calc.result;
  const sb = result?.sb ?? manualSb;
  const bb = 2 * sb;
  const chosen: OptDistribution | undefined = result?.top[Math.min(pick, (result?.top.length ?? 1) - 1)];

  useEffect(() => setPick(0), [calcInput]);

  if (!denoms.length) {
    return (
      <div className="opt">
        <div className="card">Kein Chip-Inventar hinterlegt. Lege im Chips-Tab Werte und Anzahl an.</div>
      </div>
    );
  }

  return (
    <div className="opt">
      <div className="opt-grid">
        {/* ------------------------- INPUTS ------------------------- */}
        <section>
          <div className="section-label">Presets</div>
          <div className="segmented">
            {PRESETS.map((p) => (
              <button key={p.id} onClick={() => set(p.apply)}>
                {p.label}
              </button>
            ))}
          </div>

          <div className="card mt12">
            <Slider label="Spieler" value={s.players} min={2} max={8} onChange={(v) => set({ players: v })} />
            <Slider
              label="Gesamtchip-Limit"
              value={limit}
              min={4}
              max={limitMax}
              onChange={(v) => set({ limit: v })}
              hint={`max. ${maxPP} pro Person`}
            />
            {leftover > 0 && (
              <div className="opt-note">
                {leftover === 1 ? '1 übriger Chip' : `${leftover} übrige Chips`} → als Dealer-Button nutzen
              </div>
            )}

            <div className="opt-row">
              <span>Auto-SB (alle Werte testen)</span>
              <label className="opt-switch">
                <input type="checkbox" checked={s.autoSb} onChange={(e) => set({ autoSb: e.target.checked })} />
                <span />
              </label>
            </div>
            <Slider
              label="Small Blind"
              value={sbIdx}
              min={0}
              max={Math.max(0, values.length - 1)}
              onChange={(i) => set({ sb: values[i] })}
              display={s.autoSb ? `auto → ${sb}/${bb}` : `${manualSb}/${2 * manualSb}`}
              disabled={s.autoSb}
            />
            <Slider label="Ziel-Stacktiefe" value={s.targetBB} min={30} max={200} step={5} onChange={(v) => set({ targetBB: v })} display={`${s.targetBB} BB`} />

            <div className="opt-sub">Modus</div>
            <div className="segmented">
              <button className={s.mode === 'cash' ? 'active' : ''} onClick={() => set({ mode: 'cash' })}>
                Cash (feste Blinds)
              </button>
              <button className={s.mode === 'tourney' ? 'active' : ''} onClick={() => set({ mode: 'tourney' })}>
                Turnier (steigend)
              </button>
            </div>
            {s.mode === 'tourney' && (
              <Slider label="Level-Dauer" value={s.levelMin} min={5} max={60} step={5} onChange={(v) => set({ levelMin: v })} display={`${s.levelMin} Min.`} />
            )}
          </div>

          <div className="section-label">
            Locks &amp; Farben <span className="hint">Anzahl pro Spieler fixieren</span>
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
                  <span className="faint opt-lock-inv">{d.count} im Inventar</span>
                  <select
                    value={lock === undefined ? '' : String(lock)}
                    onChange={(e) => {
                      const next = { ...s.locks };
                      if (e.target.value === '') delete next[d.id];
                      else next[d.id] = Number(e.target.value);
                      set({ locks: next });
                    }}
                    aria-label={`Lock ${d.value}`}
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
            <div className="opt-note">Werte unter dem SB werden nicht verwendet. Grundfarben kommen aus dem Chips-Tab.</div>
          </div>
        </section>

        {/* ------------------------- OUTPUT ------------------------- */}
        <section className={stale ? 'opt-stale' : ''}>
          {result?.warnings.map((w) => (
            <div key={w} className="opt-note">
              ⚠ {w}
            </div>
          ))}

          {!result || !result.top.length ? (
            <div className="card opt-fail">
              <strong>Keine gültige Verteilung{s.autoSb ? ' für irgendeinen SB' : ` bei SB ${sb}`}.</strong>
              <ul>
                {(s.autoSb && calc.rows ? calc.rows.flatMap((r) => r.result.reasons.map((m) => `SB ${r.sb}: ${m}`)) : result?.reasons ?? []).map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className="section-label">
                Top 3 · SB {sb} / BB {bb}
                <span className="hint">{result.evaluated.toLocaleString('de-DE')} geprüft</span>
              </div>
              {result.top.map((d, i) => (
                <div
                  key={i}
                  role="button"
                  tabIndex={0}
                  className={`card opt-dist ${i === pick ? 'is-picked' : ''}`}
                  onClick={() => setPick(i)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setPick(i)}
                >
                  <div className="flex-between">
                    <strong>#{i + 1}</strong>
                    <span className="badge-soft">Score {d.score.toFixed(3)}</span>
                  </div>
                  <table className="opt-table">
                    <thead>
                      <tr>
                        <th>Chip</th>
                        <th>Anzahl</th>
                        <th>Wert</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.lines.map((l) => (
                        <tr key={l.id}>
                          <td>
                            <span className="opt-dot" style={{ background: colorOf(l.id) }} /> {l.value}
                          </td>
                          <td>{l.count}×</td>
                          <td>{l.count * l.value}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Gesamt</td>
                        <td>{d.chips}</td>
                        <td>{d.total}</td>
                      </tr>
                    </tfoot>
                  </table>
                  <div className="opt-kpis">
                    <span>
                      <b>{n0(d.stackBB)}</b> BB
                    </span>
                    <span>{feelLabel(d.stackBB)}</span>
                  </div>
                </div>
              ))}

              {chosen && (
                <>
                  <div className="section-label">Details #{Math.min(pick, result.top.length - 1) + 1}</div>
                  <div className="card">
                    <div className="opt-kv">
                      <span>Spielgefühl</span>
                      <b>
                        {feelLabel(chosen.stackBB)} ({n0(chosen.stackBB)} BB)
                      </b>
                    </div>
                    <div className="opt-kv">
                      <span>Hände bis pleite bei nur Folden</span>
                      <b>{Math.floor(handsUntilBroke(chosen.total, sb, s.players))}</b>
                    </div>
                    <div className="opt-kv faint">
                      <span>Score-Anteile (Tiefe · Wechsel · Nutzung)</span>
                      <span>
                        {chosen.parts.depth.toFixed(3)}/{W1} · {chosen.parts.change.toFixed(3)}/{W2} · {chosen.parts.usage.toFixed(3)}/{W3}
                      </span>
                    </div>
                    <div className="divider" />
                    <div className="opt-sub">Wechselbarkeit (2–20 BB, Schritt SB)</div>
                    {chosen.unpayable.length === 0 ? (
                      <div className="opt-good">Alle Einsätze von {2 * bb} bis {20 * bb} exakt bezahlbar.</div>
                    ) : (
                      <div className="opt-unpay">
                        Nicht exakt bezahlbar ({chosen.unpayable.length}):{' '}
                        {chosen.unpayable.map((a) => `${a} (${n0(a / bb)} BB)`).join(', ')}
                      </div>
                    )}
                    <div className="divider" />
                    <div className="opt-sub">Stapel pro Spieler (× {s.players})</div>
                    <StackViz d={chosen} colorOf={colorOf} />
                  </div>

                  {s.mode === 'tourney' && (
                    <>
                      <div className="section-label">Turnier · {s.levelMin} Min. pro Level</div>
                      <div className="card">
                        <table className="opt-table">
                          <thead>
                            <tr>
                              <th>Level</th>
                              <th>Blinds</th>
                              <th>Stack</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tourneyLevels(chosen.total, sb).map((l) => (
                              <tr key={l.level}>
                                <td>{l.level}</td>
                                <td>
                                  {l.sb}/{l.bb}
                                </td>
                                <td>
                                  {n0(l.stackBB)} BB · {feelLabel(l.stackBB)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="opt-note">
                          Grobe Schätzung: Durchschnittsstack &lt; 10 BB nach ca.{' '}
                          <b>{fmtMin(minutesUntilShort(chosen.stackBB, s.levelMin))}</b> (Blinds ×2 pro Level, ignoriert Umverteilung und Ausscheiden).
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}

          {s.autoSb && calc.rows && (
            <>
              <div className="section-label">
                SB-Vergleich <span className="hint">tippen = übernehmen</span>
              </div>
              <div className="card flush">
                <table className="opt-table opt-cmp">
                  <thead>
                    <tr>
                      <th>SB/BB</th>
                      <th>Beste Verteilung</th>
                      <th>BB</th>
                      <th>Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calc.rows.map((r) => {
                      const b = r.result.top[0];
                      return (
                        <tr key={r.sb} onClick={() => set({ sb: r.sb, autoSb: false })} className={r.sb === sb ? 'is-best' : ''}>
                          <td>
                            {r.sb}/{2 * r.sb}
                          </td>
                          <td>{b ? b.lines.map((l) => `${l.count}×${l.value}`).join(' ') : <span className="faint">keine gültige</span>}</td>
                          <td>{b ? n0(b.stackBB) : '–'}</td>
                          <td>{b ? b.score.toFixed(3) : '–'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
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

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  display?: string;
  hint?: string;
  disabled?: boolean;
}) {
  const { label, value, min, max, step = 1, onChange, display, hint, disabled } = props;
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className={`opt-slider ${disabled ? 'is-off' : ''}`}>
      <div className="flex-between">
        <span>{label}</span>
        <span className="badge-soft">{display ?? value}</span>
      </div>
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(e) => onChange(+e.target.value)}
        aria-label={label}
      />
      {hint && <div className="opt-hint">{hint}</div>}
    </div>
  );
}

function StackViz({ d, colorOf }: { d: OptDistribution; colorOf: (id: string) => string }) {
  return (
    <div className="opt-stacks">
      {d.lines.map((l) => (
        <div key={l.id} className="opt-col">
          <div className="opt-col-chips">
            {Array.from({ length: l.count }, (_, i) => (
              <span key={i} className="opt-chip" style={{ background: colorOf(l.id) }} />
            ))}
          </div>
          <div className="opt-col-label">
            {l.count}×{l.value}
          </div>
        </div>
      ))}
    </div>
  );
}
