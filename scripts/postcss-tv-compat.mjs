/**
 * Fallbacks for older TV browsers.
 *
 * The big screen runs in the TV's own browser. An LG OLED from 2022 ships webOS 22
 * (Chromium 87) and, after LG's "Re:New" update, webOS 24 (Chromium 108). Neither
 * knows `color-mix()` (Chromium 111); webOS 22 also lacks container query units
 * (`cqw`/`cqi`, Chromium 105). A declaration an engine cannot parse is dropped whole:
 * panels lost their backgrounds and borders, and on webOS 22 the giant blinds fell
 * back to body text size.
 *
 * Rather than hand-maintain a second set of values, this build step writes them:
 *
 *  - `color-mix(in srgb, …)` whose colours resolve to fixed values (the palette
 *    tokens) is computed to an `rgba()` and placed in front as a fallback.
 *  - A custom property cannot be "fallen back" that way (any value is valid at parse
 *    time), so its computed value goes in place and the original moves into an
 *    `@supports (color: color-mix(…))` copy of the rule that follows it.
 *  - `min()/max()/clamp()` arguments that use cq units are dropped in a fallback
 *    copy, leaving the viewport-based size — what the screen looked like before
 *    container units existed.
 *
 * Modern engines never see a difference: the original declaration still comes last.
 */

const PRIMITIVE_SOURCE = /tokens\.css$/;
const SUPPORTS_MIX = '(color: color-mix(in srgb, red 50%, blue))';
const SUPPORTS_CQ = '(width: 1cqw)';

/* ---------- colour parsing ---------- */
const NAMED = { transparent: [0, 0, 0, 0], white: [255, 255, 255, 1], black: [0, 0, 0, 1] };

function parseColor(s) {
  s = s.trim().toLowerCase();
  if (NAMED[s]) return NAMED[s].slice();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  m = s.match(/^rgba?\(([^)]*)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const a = p[3] === undefined ? 1 : p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3]);
    return [parseFloat(p[0]), parseFloat(p[1]), parseFloat(p[2]), a];
  }
  return null;
}

/** Split on top-level commas. */
function splitArgs(s) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** Find `name(` … matching `)` occurrences; returns [start, end, inner]. */
function* calls(value, name) {
  const re = new RegExp(`\\b${name}\\(`, 'g');
  let m;
  while ((m = re.exec(value))) {
    let depth = 1, i = m.index + m[0].length;
    for (; i < value.length && depth; i++) {
      if (value[i] === '(') depth++;
      else if (value[i] === ')') depth--;
    }
    yield [m.index, i, value.slice(m.index + m[0].length, i - 1)];
  }
}

/* srgb mix, premultiplied as the spec does */
function mix(a, pa, b, pb) {
  if (pa == null && pb == null) { pa = 0.5; pb = 0.5; }
  else if (pa == null) pa = 1 - pb;
  else if (pb == null) pb = 1 - pa;
  const sum = pa + pb;
  const scale = sum > 1 ? 1 / sum : 1; // a sum below 100% scales alpha instead
  const alphaMul = sum < 1 ? sum : 1;
  const wa = pa * scale, wb = pb * scale;
  const alpha = a[3] * wa + b[3] * wb;
  if (alpha === 0) return [0, 0, 0, 0];
  const ch = (i) => (a[i] * a[3] * wa + b[i] * b[3] * wb) / alpha;
  return [ch(0), ch(1), ch(2), alpha * alphaMul];
}

const fmt = (c) => {
  const r = (x) => Math.round(Math.max(0, Math.min(255, x)));
  const a = Math.round(c[3] * 1000) / 1000;
  return a >= 1 ? `rgb(${r(c[0])}, ${r(c[1])}, ${r(c[2])})` : `rgba(${r(c[0])}, ${r(c[1])}, ${r(c[2])}, ${a})`;
};

import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';

export default function tvCompat({ dir = 'src/design' } = {}) {
  /** custom property -> list of raw values seen, first = the default.
      Vite hands PostCSS one file at a time, so the palette is read up front from
      every design file — tokens.css first, so a primitive's own value wins. */
  const defs = new Map();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.css'))
    .sort((a, b) => (PRIMITIVE_SOURCE.test(b) ? 1 : 0) - (PRIMITIVE_SOURCE.test(a) ? 1 : 0));
  for (const f of files) {
    postcss.parse(fs.readFileSync(path.join(dir, f), 'utf8')).walkDecls(/^--/, (d) => {
      if (!defs.has(d.prop)) defs.set(d.prop, []);
      defs.get(d.prop).push(d.value);
    });
  }

  /** declarations of the rule being processed: a skin that sets its own --acc
      next to the mix means THAT --acc, not the default one */
  let local = new Map();

  function resolveVar(name, seen = new Set()) {
    if (seen.has(name)) return null;
    seen.add(name);
    const vals = local.has(name) ? [local.get(name), ...(defs.get(name) || [])] : defs.get(name);
    if (!vals) return null;
    for (const v of vals) {
      const r = resolveColor(v, seen);
      if (r) return r;
    }
    return null;
  }

  function resolveColor(str, seen = new Set()) {
    str = str.trim();
    const direct = parseColor(str);
    if (direct) return direct;
    let m = str.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/);
    if (m) return resolveVar(m[1], new Set(seen)) || (m[2] ? resolveColor(m[2], seen) : null);
    m = str.match(/^color-mix\((.*)\)$/s);
    if (m) {
      const args = splitArgs(m[1]);
      if (!/^in\s+srgb$/i.test(args[0]) || args.length !== 3) return null;
      const part = (s) => {
        const pm = s.match(/^(.*?)\s+(\d+(?:\.\d+)?)%$/s) || s.match(/^(\d+(?:\.\d+)?)%\s+(.*)$/s);
        if (!pm) return [resolveColor(s, seen), null];
        return /%$/.test(s) ? [resolveColor(pm[1], seen), parseFloat(pm[2]) / 100] : [resolveColor(pm[2], seen), parseFloat(pm[1]) / 100];
      };
      const [ca, pa] = part(args[1]);
      const [cb, pb] = part(args[2]);
      if (!ca || !cb) return null;
      return mix(ca, pa, cb, pb);
    }
    return null;
  }

  /** Replace every color-mix() in a value with its computed colour, or null. */
  function computeValue(value) {
    let out = '', last = 0;
    for (const [s, e] of calls(value, 'color-mix')) {
      if (s < last) continue; // nested inside one already handled
      const c = resolveColor(value.slice(s, e));
      if (!c) return null;
      out += value.slice(last, s) + fmt(c);
      last = e;
    }
    return out + value.slice(last);
  }

  /** Drop cq-based arguments from min/max/clamp(lo, mid, hi) → keep the rest. */
  function stripCq(value) {
    const hasCq = (s) => /\d(?:cqw|cqh|cqi|cqb|cqmin|cqmax)\b/.test(s);
    let v = value;
    for (let guard = 0; guard < 20 && hasCq(v); guard++) {
      let changed = false;
      for (const fn of ['min', 'max']) {
        for (const [s, e, inner] of calls(v, fn)) {
          const args = splitArgs(inner);
          if (!args.some(hasCq)) continue;
          const keep = args.filter((a) => !hasCq(a));
          if (!keep.length) return null;
          v = v.slice(0, s) + (keep.length === 1 ? keep[0] : `${fn}(${keep.join(', ')})`) + v.slice(e);
          changed = true;
          break;
        }
        if (changed) break;
      }
      if (!changed) return null;
    }
    return hasCq(v) ? null : v;
  }

  return {
    postcssPlugin: 'tv-compat',
    Once(root, { Rule, AtRule }) {
      let mixed = 0, cq = 0, skipped = 0;
      const supportsCopies = new Map(); // rule -> {mix: decls[], cq: decls[]}

      root.walkDecls((d) => {
        const isCustom = d.prop.startsWith('--');
        local = new Map();
        d.parent?.each?.((x) => { if (x.type === 'decl' && x.prop.startsWith('--') && x !== d) local.set(x.prop, x.value); });
        if (d.value.includes('color-mix(')) {
          const fb = computeValue(d.value);
          if (!fb) { skipped++; } else if (isCustom) {
            const rule = d.parent;
            if (!supportsCopies.has(rule)) supportsCopies.set(rule, { mix: [], cq: [] });
            supportsCopies.get(rule).mix.push(d.clone());
            d.value = fb;
            mixed++;
          } else {
            d.cloneBefore({ value: fb });
            mixed++;
          }
        }
        if (!isCustom && /\d(?:cqw|cqh|cqi|cqb|cqmin|cqmax)\b/.test(d.value)) {
          const fb = stripCq(d.value);
          if (fb) { d.cloneBefore({ value: fb }); cq++; }
        }
      });

      for (const [rule, { mix: m }] of supportsCopies) {
        if (!m.length || rule.type !== 'rule') continue;
        const at = new AtRule({ name: 'supports', params: SUPPORTS_MIX });
        const copy = new Rule({ selector: rule.selector });
        m.forEach((d) => copy.append(d));
        at.append(copy);
        rule.after(at);
      }
      void SUPPORTS_CQ;
      if (process.env.TV_COMPAT_LOG) console.log(`[tv-compat] color-mix fallbacks ${mixed}, cq fallbacks ${cq}, unresolved ${skipped}`);
    },
  };
}
tvCompat.postcss = true;
