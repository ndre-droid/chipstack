import { IconClose } from './Icons';
import { useBackHandler } from '../lib/backHandler';
import { unitsOf, type ScanChip, type ScanResult } from '../lib/chipScan';
import { useFmt, useT } from '../lib/i18n';
import { useStore } from '../store';

/**
 * A photo count has arrived by link, but not where the table is.
 *
 * The page in Claude can only open a web address, so on a phone the count lands in the
 * browser first. The table lives in the installed app: this is the one tap across. (Or
 * nobody is seated here yet, and then it says so instead of losing the numbers.) It does
 * not try to go there by itself: without a tap Chrome may answer a `chipstack://` address
 * with an error page. Whoever allows Android to open our links in the app never sees this.
 */
export default function ScanArrival({
  results,
  chips,
  appUrl,
  onHere,
  onClose,
}: {
  results: ScanResult[];
  chips: ScanChip[];
  /** opens the installed app with the same numbers; null where there is no app */
  appUrl: string | null;
  /** use them in this browser — only offered if somebody is seated here */
  onHere?: () => void;
  onClose: () => void;
}) {
  const { state } = useStore();
  const t = useT();
  const { money } = useFmt();
  const { unitValue, currency } = state.settings;
  useBackHandler(true, onClose);

  return (
    <div className="cr-sheet" role="dialog" aria-modal="true" aria-label={t('scan.title')}>
      <div className="cr-head">
        <div className="cr-step">{t('scan.title')}</div>
        <div className="cr-title">{results.length === 1 ? t('scan.arrivedOne') : t('scan.arrived', { n: results.length })}</div>
        <button className="cr-x icon-btn" onClick={onClose} aria-label={t('count.close')}><IconClose size={20} /></button>
      </div>
      <div className="cr-body ph-arrive">
        <div className="ph-wrap" style={{ width: '100%' }}>
          <ul>
            {results.map((r, i) => (
              <li key={i}>
                {r.name || i + 1}
                <span>{money(unitsOf(r.stacks, chips) * unitValue, currency)}</span>
              </li>
            ))}
          </ul>
          <p>{appUrl ? t('scan.arrivedNote') : t('scan.nobody')}</p>
          {appUrl && <a className="btn btn-primary btn-block" href={appUrl}>{t('scan.openApp')}</a>}
          {onHere && <button className="btn btn-ghost btn-block" onClick={onHere}>{t('scan.stayHere')}</button>}
        </div>
      </div>
    </div>
  );
}
