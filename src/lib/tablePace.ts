/**
 * How sharp may the table be while it moves?
 *
 * A finished picture always has every dot the screen can show. While chips are in the air it
 * may have fewer, as many as this device can draw in time, and nobody sees the difference in
 * something that is flying. How many that is cannot be looked up: a television's browser says
 * nothing about its graphics chip that could be relied on. So it is measured, on the first
 * movements of the evening, and remembered.
 *
 * If even the coarsest picture comes too rarely, moving is given up (`stills`): one picture per
 * change is better than a slide show of a flight.
 *
 * Pure: tablePace.test.ts.
 */
const FRAMES = 8;
/** longer than this between two pictures is seen as stuttering */
const LATE_MS = 30;
const GOAL_MS = 21;
/** six a second */
const HOPELESS_MS = 165;
/** something else has kept the device busy, it says nothing about drawing... */
const HICCUP_MS = 700;
/** ...unless it goes on like that: then it is the drawing */
const HICCUPS = 2;

export class TablePace {
  /** dots per CSS pixel while something moves */
  ratio: number;
  /** too slow at any size */
  stills = false;
  private sum = 0;
  private n = 0;
  /** the first pictures of a movement also carry what had to be prepared for it */
  private skip = 2;
  /** hiccups in a row */
  private late = 0;
  readonly full: number;
  readonly least: number;
  private mayStop: boolean;

  constructor(full: number, least: number, mayStop: boolean) {
    this.full = full;
    this.least = Math.min(full, least);
    this.ratio = full;
    this.mayStop = mayStop;
  }

  /** a new movement begins */
  start() {
    this.sum = this.n = 0;
    this.skip = 2;
  }

  /** A picture has come `ms` after the one before it. True if `ratio` is another one now. */
  tick(ms: number): boolean {
    if (this.skip > 0) {
      this.skip--;
      return false;
    }
    this.late = ms > HICCUP_MS ? this.late + 1 : 0;
    if (this.late > 0 && this.late <= HICCUPS) return false;
    this.sum += ms;
    // at that speed nobody waits for eight of them
    if (++this.n < (this.late ? 2 : FRAMES)) return false;
    const each = this.sum / this.n;
    this.sum = this.n = 0;
    if (each <= LATE_MS) return false;
    if (this.ratio <= this.least) {
      if (this.mayStop && each > HOPELESS_MS) this.stills = true;
      return false;
    }
    // what a picture costs goes with the number of its dots, more or less
    const next = Math.max(this.least, this.ratio * Math.min(0.85, Math.max(0.55, Math.sqrt(GOAL_MS / each))));
    if (this.ratio - next < 0.02) return false;
    this.ratio = next;
    return true;
  }
}
