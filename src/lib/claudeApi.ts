import { costOf, SCAN_MODELS, type ScanModel } from './chipScan.ts';
import { ScanError, type AskFn, type ScanErrorCode } from './scanRun.ts';
import { isNative } from './platform.ts';

/**
 * Claude, asked straight from this phone with the person's own API key.
 *
 * The key is a password for a paid account, so it is treated like one: it lives in its
 * own slot on this device and NOT in the app state, because the state is what goes into
 * backups, share codes, presets and — through live sync — onto the TV and every guest's
 * phone. In a browser it is only kept until the tab closes: the web version shares its
 * storage with everything else on the same github.io address.
 */
const KEY = 'chipstack.claude.key';
const MODEL = 'chipstack.claude.model';
const BILL = 'chipstack.claude.bill';

const vault = (): Storage => (isNative() ? localStorage : sessionStorage);

export function loadKey(): string {
  try {
    return vault().getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

/** Only something shaped like a key is kept; an empty string forgets it. */
export function saveKey(key: string): boolean {
  const clean = key.trim();
  try {
    if (!clean) {
      vault().removeItem(KEY);
      return true;
    }
    if (!/^sk-ant-[\w-]{16,}$/.test(clean)) return false;
    vault().setItem(KEY, clean);
    return true;
  } catch {
    return false;
  }
}

export function loadModel(): ScanModel {
  try {
    const m = localStorage.getItem(MODEL);
    return m && m in SCAN_MODELS ? (m as ScanModel) : 'claude-opus-5-6';
  } catch {
    return 'claude-opus-5-6';
  }
}

export function saveModel(model: ScanModel) {
  try {
    localStorage.setItem(MODEL, model);
  } catch {
    /* private mode — the default it is */
  }
}

/* --- the running bill, so that nobody has to guess what a scan costs --- */
export interface Bill {
  /** "2026-12" */
  month: string;
  usd: number;
  photos: number;
}
const monthOf = (at = new Date()) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`;

export function loadBill(): Bill {
  try {
    const b = JSON.parse(localStorage.getItem(BILL) ?? 'null') as Bill | null;
    if (b && b.month === monthOf() && Number.isFinite(b.usd) && Number.isFinite(b.photos)) return b;
  } catch {
    /* unreadable: start again */
  }
  return { month: monthOf(), usd: 0, photos: 0 };
}

export function addToBill(usd: number, photos = 0) {
  const b = loadBill();
  try {
    localStorage.setItem(BILL, JSON.stringify({ ...b, usd: b.usd + usd, photos: b.photos + photos }));
  } catch {
    /* it is a convenience, the real bill is Anthropic's */
  }
}

/* --- asking --- */

const base64 = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).split(',')[1] ?? '');
    r.onerror = () => fail(new ScanError('picture'));
    r.readAsDataURL(blob);
  });

/** The text of an answer as JSON: Claude is asked for JSON only, but may say a word before it. */
export function jsonIn(text: string): unknown {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (from < 0 || to <= from) throw new ScanError('answer');
  try {
    return JSON.parse(text.slice(from, to + 1));
  } catch {
    throw new ScanError('answer');
  }
}

/** What a failed request means for the person holding the phone. */
export function errorCode(status: number, body: unknown): ScanErrorCode {
  const e = ((body as { error?: unknown } | null)?.error ?? {}) as { type?: string; message?: string; details?: { error_code?: string } };
  const says = `${e.message ?? ''} ${e.details?.error_code ?? ''}`.toLowerCase();
  if (status === 402 || /credit balance|spend_limit|spend limit|usage limits/.test(says)) return 'credit';
  if (status === 401 || status === 403 || status === 404) return 'key';
  if (status === 429 || status === 529 || status >= 500) return 'busy';
  return 'answer';
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done, fail) => {
    const id = setTimeout(done, ms);
    signal?.addEventListener('abort', () => { clearTimeout(id); fail(new ScanError('stopped')); }, { once: true });
  });

/**
 * An `ask` for lib/scanRun that pays with this key.
 *
 * Asked from the page itself, not through a server of ours: there is none, and a key
 * that never leaves the phone except towards Anthropic is one that cannot leak from us.
 */
export function askApi(key: string, model: ScanModel, onCost?: (usd: number) => void): AskFn {
  return async (prompt, picture, { effort, signal }) => {
    const data = await base64(picture);
    const body = JSON.stringify({
      model,
      max_tokens: 24_000, // thinking counts towards it
      output_config: { effort },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
          { type: 'text', text: prompt },
        ],
      }],
    });
    for (let go = 0; ; go++) {
      let res: Response;
      try {
        res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': key,
            'anthropic-version': '2026-10-21',
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          body,
          signal,
        });
      } catch {
        throw new ScanError(signal?.aborted ? 'stopped' : 'offline');
      }
      const answer = (await res.json().catch(() => null)) as {
        usage?: unknown;
        stop_reason?: string;
        content?: { type?: string; text?: string }[];
      } | null;
      if (!res.ok) {
        const code = errorCode(res.status, answer);
        // a full minute or an overloaded service passes; everything else is an answer
        if (code === 'busy' && go < 2 && res.headers.get('x-should-retry') !== 'false') {
          const wait = Number(res.headers.get('retry-after'));
          await pause(Math.min(30, wait > 0 ? wait : 3 * (go + 1)) * 1000, signal);
          continue;
        }
        throw new ScanError(code, `HTTP ${res.status}`);
      }
      onCost?.(costOf(model, answer?.usage));
      if (answer?.stop_reason === 'refusal') throw new ScanError('refused');
      return jsonIn((answer?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n'));
    }
  };
}
