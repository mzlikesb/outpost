/**
 * GPU time per segment with `EXT_disjoint_timer_query_webgl2` (#134, `?perf` only). Segments never
 * overlap in time (a GPU allows one TIME_ELAPSED query at a time): beginning a segment inside another
 * pauses the outer one and resumes it with a fresh query afterwards, so the shadow map time is
 * apart from the scene pass that contains it. Results are read a few frames late, never blocking.
 * Nothing is allocated per frame: queries and bookkeeping are made once.
 */
export interface TimerGl {
  QUERY_RESULT: number;
  QUERY_RESULT_AVAILABLE: number;
  getExtension(name: string): unknown;
  createQuery(): unknown;
  beginQuery(target: number, query: unknown): void;
  endQuery(target: number): void;
  getQueryParameter(query: unknown, pname: number): unknown;
  getParameter(pname: number): unknown;
}

interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export interface GpuReading {
  /** Mean GPU ms per frame over the frames read since the last `take`. */
  frameMs: number;
  segments: { name: string; ms: number }[];
}

const SLOTS = 96;
const MAX_NAMES = 16;
const MAX_DEPTH = 8;
const OVERFLOW = 'overflow';

export class GpuTimer {
  /** Segment names by index; null is a free index. The last index is the overflow segment. */
  private readonly names: (string | null)[] = [];
  private readonly pinned = new Uint8Array(MAX_NAMES);
  /** Queries in the ring per name index: a released index is not reused until this is 0. */
  private readonly inflight = new Int32Array(MAX_NAMES);
  private readonly queries: unknown[] = [];
  private readonly slotName = new Int8Array(SLOTS);
  private readonly slotFrame = new Int32Array(SLOTS);
  private readonly pending = new Uint8Array(SLOTS);
  private head = 0;
  private tail = 0;
  private count = 0;
  private cur = -1;
  private readonly stack = new Int8Array(MAX_DEPTH);
  private open = 0;
  private frame = 0;
  /** Per frame (ring by frame id): how many queries were started, and the id it is for. */
  private readonly startedFrame = new Int32Array(256).fill(-1);
  private readonly startedCount = new Int32Array(256);
  /** The frame id (per ring cell) that lost a segment because the ring was full: not counted. */
  private readonly badFrame = new Int32Array(256).fill(-1);
  /** The frame being collected: partial sums stay here until every query of it is read. */
  private accFrame = -1;
  private accCount = 0;
  private accTotal = 0;
  private accBad = false;
  private readonly acc = new Float64Array(MAX_NAMES);
  private readonly sums = new Float64Array(MAX_NAMES);
  private total = 0;
  private frames = 0;

  private readonly gl: TimerGl;
  private readonly ext: TimerExt;

  constructor(gl: TimerGl, ext: TimerExt) {
    this.gl = gl;
    this.ext = ext;
    for (let i = 0; i < SLOTS; i++) this.queries.push(gl.createQuery());
    for (let i = 0; i < MAX_NAMES - 1; i++) this.names.push(null);
    this.names.push(OVERFLOW);
    this.pinned[MAX_NAMES - 1] = 1;
  }

  /** How many segments are open now (0 outside any). */
  get depth(): number {
    return this.open;
  }

  /**
   * Index for a segment name. Registers a new one, so call it when passes are (re)built, not per
   * frame. `pin`: never released (the renderer's own segments). With every index taken the name
   * goes to the "overflow" segment instead of borrowing another name's index.
   */
  nameIndex(name: string, pin = false): number {
    const i = this.names.indexOf(name);
    if (i >= 0) {
      if (pin) this.pinned[i] = 1;
      return i;
    }
    let free = -1;
    for (let k = 0; k < MAX_NAMES - 1; k++) {
      if (this.names[k] === null && this.inflight[k] === 0) {
        free = k;
        break;
      }
    }
    if (free < 0) return MAX_NAMES - 1;
    this.names[free] = name;
    this.sums[free] = 0;
    this.acc[free] = 0;
    this.pinned[free] = pin ? 1 : 0;
    return free;
  }

  /**
   * Frees an index no pass uses any more (a rebuilt composer). It is handed out again only once no
   * query for it is left in the ring, so a late result never lands on another name.
   */
  releaseName(idx: number): void {
    if (idx < 0 || idx >= MAX_NAMES || this.pinned[idx] === 1) return;
    this.names[idx] = null;
    this.sums[idx] = 0;
  }

  newFrame(): void {
    this.frame += 1;
  }

  begin(name: number): void {
    if (this.open >= MAX_DEPTH) return;
    if (this.open > 0) this.stopQuery();
    this.stack[this.open++] = name;
    this.startQuery(name);
  }

  end(): void {
    if (this.open === 0) return;
    this.stopQuery();
    this.open -= 1;
    if (this.open > 0) this.startQuery(this.stack[this.open - 1] ?? 0);
  }

  private startQuery(name: number): void {
    const slot = this.head;
    // The ring is full (results are late): this stretch goes unmeasured.
    if (this.pending[slot] === 1) {
      this.badFrame[this.frame & 255] = this.frame;
      return;
    }
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.queries[slot]);
    this.pending[slot] = 1;
    this.slotName[slot] = name;
    this.inflight[name] = (this.inflight[name] ?? 0) + 1;
    this.slotFrame[slot] = this.frame;
    const k = this.frame & 255;
    if (this.startedFrame[k] !== this.frame) {
      this.startedFrame[k] = this.frame;
      this.startedCount[k] = 0;
    }
    this.startedCount[k] = (this.startedCount[k] ?? 0) + 1;
    this.cur = slot;
    this.head = (slot + 1) % SLOTS;
    this.count += 1;
  }

  private stopQuery(): void {
    if (this.cur < 0) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.cur = -1;
  }

  /** Collects the queries that finished, oldest first, and stops at the first that did not. */
  poll(): void {
    if (this.count === 0) {
      this.commitIfComplete();
      return;
    }
    let checkedDisjoint = false;
    let disjoint = false;
    while (this.count > 0) {
      const slot = this.tail;
      if (slot === this.cur) break;
      const q = this.queries[slot];
      if (this.gl.getQueryParameter(q, this.gl.QUERY_RESULT_AVAILABLE) !== true) break;
      if (!checkedDisjoint) {
        checkedDisjoint = true;
        disjoint = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT) === true;
      }
      const f = this.slotFrame[slot] ?? 0;
      if (f !== this.accFrame) this.resetAcc(f);
      if (disjoint) {
        this.accBad = true;
      } else {
        const ms = Number(this.gl.getQueryParameter(q, this.gl.QUERY_RESULT)) / 1e6;
        const name = this.slotName[slot] ?? 0;
        this.acc[name] = (this.acc[name] ?? 0) + ms;
        this.accTotal += ms;
      }
      this.accCount += 1;
      this.pending[slot] = 0;
      const nm = this.slotName[slot] ?? 0;
      this.inflight[nm] = (this.inflight[nm] ?? 1) - 1;
      this.tail = (slot + 1) % SLOTS;
      this.count -= 1;
      this.commitIfComplete();
    }
    this.commitIfComplete();
  }

  private resetAcc(frame: number): void {
    this.accFrame = frame;
    this.accCount = 0;
    this.accTotal = 0;
    this.accBad = this.badFrame[frame & 255] === frame;
    this.acc.fill(0);
  }

  /** A frame counts only when it is over (no more segments start in it) and all of them are read. */
  private commitIfComplete(): void {
    if (this.accFrame < 0 || this.accFrame >= this.frame) return;
    const k = this.accFrame & 255;
    if (this.startedFrame[k] !== this.accFrame || this.accCount < (this.startedCount[k] ?? 0)) return;
    if (!this.accBad && this.badFrame[k] !== this.accFrame) {
      for (let i = 0; i < MAX_NAMES; i++) this.sums[i] = (this.sums[i] ?? 0) + (this.acc[i] ?? 0);
      this.total += this.accTotal;
      this.frames += 1;
    }
    this.accFrame = -1;
  }

  /** The mean per frame since the last call, then starts over; null when no frame was read. */
  take(): GpuReading | null {
    if (this.frames === 0) return null;
    const frames = this.frames;
    const segments = this.names.flatMap((name, i) =>
      name === null || (i === MAX_NAMES - 1 && !this.sums[i]) ? [] : [{ name, ms: (this.sums[i] ?? 0) / frames }],
    );
    const reading = { frameMs: this.total / frames, segments };
    this.sums.fill(0);
    this.total = 0;
    this.frames = 0;
    return reading;
  }
}

/** Null when the device has no GPU timer (Safari, Firefox, WebGL1, some privacy settings). */
export function createGpuTimer(gl: TimerGl | null | undefined): GpuTimer | null {
  if (!gl || typeof gl.createQuery !== 'function') return null;
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;
  if (!ext) return null;
  return new GpuTimer(gl, ext);
}
