import { useEffect, useRef, useState } from 'react';
import { BANK, flowsBetween, type FlowRow } from './chipFlows';

/** What has just changed hands, per player, in chip units (+ won or bought, - lost or taken
 *  out). It is there for as long as the chips are in the air, and a moment longer. */
export interface Pop {
  id: string;
  units: number;
  /** changes with every new one, so that the same amount twice is shown twice */
  key: number;
}

const POP_MS = 2600;

export function usePops(rows: FlowRow[], unitValue: number): Pop[] {
  const before = useRef(rows);
  const timer = useRef<number | null>(null);
  const [pops, setPops] = useState<Pop[]>([]);
  useEffect(() => {
    if (before.current === rows) return;
    const flows = flowsBetween(before.current, rows, unitValue);
    // a table that has just been filled is not news about anybody
    const known = new Set(before.current.map((r) => r.id));
    before.current = rows;
    const sum = new Map<string, number>();
    for (const f of flows) {
      if (f.to !== BANK && known.has(f.to)) sum.set(f.to, (sum.get(f.to) ?? 0) + f.units);
      if (f.from !== BANK && f.kind === 'pot') sum.set(f.from, (sum.get(f.from) ?? 0) - f.units);
    }
    if (!sum.size) return;
    const key = Date.now();
    setPops([...sum].map(([id, units]) => ({ id, units, key })));
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPops([]), POP_MS);
  }, [rows, unitValue]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  return pops;
}
