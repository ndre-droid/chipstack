import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '../design/tokens.css';
import '../design/base.css';
import '../design/controls.css';
import '../design/features.css';
import '../design/photo.css';
import './page.css';
import PhotoCount, { type PhotoFinish, type PhotoPlayer } from '../components/PhotoCount.tsx';
import { byColor, codeOf, packResult, readOrder, SCAN_COLORS, type ScanChip, type ScanColor, type ScanOrder } from '../lib/chipScan.ts';
import { translate } from '../lib/i18n.ts';
import { parseMoney } from '../lib/money.ts';
import { clearShots, compare, dropOldShots, keepScore, loadScores, useShots, wilson, type HowToCount } from '../lib/scanSession.ts';
import { askPlan, MODEL, note, ready } from './claude.ts';

/**
 * The Chip-Scanner: ChipStack's photo count as a page inside Claude.
 *
 * Why it exists: an app may not spend somebody's Claude plan, a page inside Claude may
 * (see components/PhotoRound). It is the same screen and the same code as in the app;
 * only the one who is asked is different, and the last button sends a link instead of
 * writing to the ledger. Built with `npm run build:scanner`, published as an artifact.
 */
const APP = 'https://ndre-droid.github.io/chipstack/';
const ORDER = 'chipstack.scan.order';
/** the SLOWPLAY Nash set, for a page opened without ChipStack */
const NASH: ScanOrder['chips'] = [
  { color: 'white', value: 1 }, { color: 'red', value: 5 }, { color: 'cyan', value: 10 }, { color: 'green', value: 25 }, { color: 'orange', value: 50 },
  { color: 'black', value: 100 }, { color: 'purple', value: 500 }, { color: 'yellow', value: 1000 }, { color: 'brown', value: 5000 },
];
const t = (key: string, vars?: Record<string, string | number>) =>
  key === 'scan.err.refused' ? 'Claude darf auf dieser Seite nicht antworten. Seite neu laden und beim Hinweis „Erlauben“ tippen.' : translate('de', key, vars);

function firstOrder(): ScanOrder {
  const asked = readOrder(window.location.hash);
  let kept: ScanOrder | null = null;
  try {
    kept = JSON.parse(localStorage.getItem(ORDER) ?? 'null') as ScanOrder | null;
  } catch {
    /* nothing kept */
  }
  // a count nobody sent off belongs to an earlier round; so does one of other people
  dropOldShots(20 * 60_000);
  if (asked && kept && asked.names.join('|') !== kept.names.join('|')) clearShots();
  /* The names have done their job; they need not stay in the address bar, where a copied
     link would carry them along. */
  if (asked) {
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      /* the frame may not allow it */
    }
  }
  return asked ?? kept ?? { names: ['Spieler 1', 'Spieler 2'], chips: NASH, unit: 0.01, total: null };
}

function Page() {
  const [order, setOrder] = useState(firstOrder);
  const [can, setCan] = useState<boolean | null>(null);
  const shots = useShots();
  useEffect(() => { void ready().then(setCan); }, []);
  /* The viewer may hand the link's name over only after the page has loaded. */
  useEffect(() => {
    const late = () => {
      const asked = readOrder(window.location.hash);
      if (!asked) return;
      setOrder((now) => {
        if (asked.names.join('|') !== now.names.join('|')) clearShots();
        return asked;
      });
    };
    window.addEventListener('hashchange', late);
    return () => window.removeEventListener('hashchange', late);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(ORDER, JSON.stringify(order));
    } catch {
      /* it will ask again next time */
    }
  }, [order]);

  const players = useMemo<PhotoPlayer[]>(
    () => order.names.map((name, i) => ({ id: `p${i}`, name: name || `Spieler ${i + 1}`, before: 0 })),
    [order.names],
  );
  const chips = useMemo<ScanChip[]>(
    () => order.chips.map((c) => ({ ...c, id: c.color, hex: SCAN_COLORS[c.color] })).sort((a, b) => a.value - b.value),
    [order.chips],
  );
  // one photo at a time: Claude answers a couple of questions at once on a page, not ten
  const how = useMemo<HowToCount | null>(() => (can === false ? null : { ask: askPlan, chips, parallel: 1 }), [can, chips]);

  const sent = ({ results, exact }: PhotoFinish) => {
    const known = results.filter((r) => exact || shots[r.id]?.checked);
    for (const r of known) keepScore(MODEL, shots[r.id]);
    void note(new Date().toISOString().replace(/\D/g, '').slice(0, 14), {
      at: Date.now(),
      by: MODEL,
      exact,
      stacks: known.flatMap((r) => compare(shots[r.id]).map((s) => ({ said: codeOf(s.said), real: codeOf(s.real), sure: s.sure, votes: s.votes.join(',') }))),
    });
  };
  const score = loadScores().find((s) => s.by === MODEL);

  return (
    <PhotoCount
      t={t}
      lang="de"
      players={players}
      chips={chips}
      unit={order.unit}
      currency="€"
      total={order.total}
      how={how}
      finish={(f) => (
        <a
          className={`btn ${f.all ? 'btn-primary ph-snap' : 'btn-ghost'}`}
          href={`${APP}?scan=${packResult(f.results.map((r) => ({ name: r.name, stacks: byColor(r.rows) })))}`}
          target="_blank"
          rel="noreferrer"
          onClick={() => sent(f)}
        >
          {f.all ? 'An ChipStack senden' : 'Senden'}
        </a>
      )}
      extra={
        <>
          {can === false && (
            <p className="ph-foot is-bad" role="alert">Claude ist in dieser Ansicht nicht erreichbar. Öffne die Seite in der Claude-App oder auf claude.ai und melde dich an.</p>
          )}
          {order.names.length < 12 && !Object.keys(shots).length && (
            <button className="link-btn" onClick={() => setOrder((o) => ({ ...o, names: [...o.names, `Spieler ${o.names.length + 1}`] }))}>+ Spieler</button>
          )}
        </>
      }
      foot={
        <div className="ph-foot">
          {score && <p>{t('scan.score', { hit: score.hit, n: score.n, pct: Math.round((score.hit / score.n) * 100), lo: wilson(score.hit, score.n)[0], hi: wilson(score.hit, score.n)[1] })}</p>}
          {Object.keys(shots).length > 0 && <button className="link-btn" onClick={clearShots}>Von vorn anfangen</button>}
          <Setup order={order} onChange={setOrder} />
          <p>Die Fotos gehen nur zum Zählen an Claude, über dein Konto und dein Nutzungslimit. Gespeichert werden nur Zahlen.</p>
        </div>
      }
    />
  );
}

/** Players and chip values, for a page that was not opened from ChipStack. */
function Setup({ order, onChange }: { order: ScanOrder; onChange: (o: ScanOrder) => void }) {
  const value = (c: ScanColor) => order.chips.find((x) => x.color === c)?.value;
  const setValue = (color: ScanColor, text: string) => {
    const n = parseMoney(text);
    const rest = order.chips.filter((c) => c.color !== color);
    onChange({ ...order, chips: n > 0 ? [...rest, { color, value: n }] : rest });
  };
  return (
    <details className="pg-setup">
      <summary>Spieler und Chipwerte</summary>
      <label className="ph-field" htmlFor="pg-names">
        Spieler, einer pro Zeile
        <textarea id="pg-names" className="input" rows={Math.max(3, order.names.length)} defaultValue={order.names.join('\n')}
          onBlur={(e) => {
            const names = e.target.value.split('\n').map((n) => n.trim()).filter(Boolean).slice(0, 12);
            if (names.length) onChange({ ...order, names, total: null });
          }} />
      </label>
      <div className="pg-values">
        {(Object.keys(SCAN_COLORS) as ScanColor[]).map((c) => (
          <label key={c} htmlFor={`pg-${c}`}>
            <i style={{ background: SCAN_COLORS[c] }} />
            {t(`scan.color.${c}`)}
            <input id={`pg-${c}`} className="input" type="text" inputMode="decimal" defaultValue={value(c) ?? ''} placeholder="–" onBlur={(e) => setValue(c, e.target.value)} />
          </label>
        ))}
      </div>
      <label className="ph-field" htmlFor="pg-unit">
        1 Punkt in Euro
        <input id="pg-unit" className="input" type="text" inputMode="decimal" defaultValue={String(order.unit).replace('.', ',')}
          onBlur={(e) => { const n = parseMoney(e.target.value); if (n > 0) onChange({ ...order, unit: n }); }} />
      </label>
    </details>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
