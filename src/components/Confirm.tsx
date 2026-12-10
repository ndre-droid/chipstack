import { useRef, useState } from 'react';
import { useT, useFmt } from '../lib/i18n';
import MoneyInput from './MoneyInput';
import { useBackHandler } from '../lib/backHandler';

/**
 * In-app confirmation for the destructive buttons (reset the table, new night,
 * clear the league…).
 *
 * `window.confirm` was doing this job and doing it badly: it is unstyled, ignores
 * the skin, blocks the whole JS thread (so the live-sync queue and the clock stop
 * while it is open), and inside the Android WebView it renders as a system dialog
 * titled with the page URL. This is a normal element that looks like the rest of
 * the app and traps nothing.
 */
export interface ConfirmRequest {
  text: string;
  /** label of the confirming button; defaults to a plain OK */
  confirmLabel?: string;
  /** paint the confirming button as destructive */
  danger?: boolean;
  /** ask for an amount on the way through (the new night's buy-in) — handed to onYes */
  amount?: { label: string; initial: number; currency: string; quick?: number[] };
  onYes: (amount?: number) => void;
}

export function useConfirm(): { ask: (req: ConfirmRequest) => void; node: React.ReactNode } {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  return {
    ask: setReq,
    node: req ? <ConfirmDialog req={req} onClose={() => setReq(null)} /> : null,
  };
}

function ConfirmDialog({ req, onClose }: { req: ConfirmRequest; onClose: () => void }) {
  const t = useT();
  const { money } = useFmt();
  const [amount, setAmount] = useState(req.amount?.initial ?? 0);
  const amountOk = !req.amount || amount > 0;
  const amountBox = useRef<HTMLDivElement | null>(null);
  const onQuick = !!req.amount?.quick?.some((v) => Math.abs(amount - v) < 0.005);
  /* 'Frei': the field above always took any amount, but four ready-made buttons
     read as the only choices — so there is a fifth that says so and puts the
     cursor in the field. */
  const typeOwn = () => {
    const input = amountBox.current?.querySelector('input');
    input?.focus();
    input?.select();
  };
  // back cancels, exactly like tapping outside — never confirms
  useBackHandler(true, onClose);
  return (
    <div
      className="confirm-scrim"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="confirm-box" onClick={(e) => e.stopPropagation()}>
        <p className="confirm-text">{req.text}</p>
        {req.amount && (
          <div className="confirm-amount" ref={amountBox}>
            <label className="confirm-amount-k">{req.amount.label}</label>
            <div className="input-affix">
              <span className="affix">{req.amount.currency}</span>
              <MoneyInput value={amount} ariaLabel={req.amount.label} placeholder={t('newNight.ownAmount')} onCommit={(v) => setAmount(Math.max(0, v))} />
            </div>
            {req.amount.quick && (
              <div className="onb-quick">
                {req.amount.quick.map((v) => (
                  <button key={v} type="button" className={`quick-chip ${Math.abs(amount - v) < 0.005 ? 'is-set' : ''}`} onClick={() => setAmount(v)}>
                    {money(v, req.amount!.currency)}
                  </button>
                ))}
                <button type="button" className={`quick-chip ${!onQuick && amount > 0 ? 'is-set' : ''}`} onClick={typeOwn}>
                  ✎ {t('table.handoutCustom')}
                </button>
              </div>
            )}
          </div>
        )}
        <div className="confirm-actions">
          <button className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className={`btn ${req.danger ? 'btn-danger' : 'btn-primary'}`}
            autoFocus={!req.amount}
            disabled={!amountOk}
            onClick={() => {
              req.onYes(req.amount ? amount : undefined);
              onClose();
            }}
          >
            {req.confirmLabel ?? t('common.ok')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ConfirmDialog;
