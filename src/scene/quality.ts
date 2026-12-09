/**
 * Adaptive quality (plan 007 C). Everything here is pure: the device tier, the dpr ladder, the FPS
 * meter's ring buffer and the stage transition. `QualityController.tsx` wires them to the frame loop.
 *
 * Two axes (plan 008 R3). Resolution and geometry (stages 0-4: dpr and instance counts) never
 * recompile a shader and go both ways. Post-processing (`post`: N8AO off, Bloom off, composer off)
 * rebuilds passes, so it may stall once; it only goes down, never back up in the session. A slow
 * device drops N8AO first, then stages 0-4, then Bloom, then the composer. Shadows are fixed by the
 * tier at start.
 *
 * Criteria are frame times, not fixed fps (plan 011 C). Desktop judges against the display's own
 * refresh period T (found once at the end of the warmup, `RefreshTally`); mobile keeps fixed fps.
 * On desktop, a dpr stage that was dropped for speed and kept stays locked until the render pixels
 * shrink (mobile has no locks), and slowness is read from a clamped mean (each frame interval cut
 * at `DESKTOP_CLAMP` x T), so one long frame neither drops a stage nor locks it.
 */

export type Tier = 'desktop' | 'mobile';

export interface TierInput {
  /** `matchMedia('(pointer: coarse)').matches` */
  coarsePointer: boolean;
  width: number;
  height: number;
}

/** A touch device or a short side under 500px is `mobile`. Decided once at start. */
export function detectTier({ coarsePointer, width, height }: TierInput): Tier {
  return coarsePointer || Math.min(width, height) < 500 ? 'mobile' : 'desktop';
}

/** Shadow map size per tier; never changed at runtime (a new render target recompiles). */
export const SHADOW_MAP_SIZE: Record<Tier, number> = { desktop: 2048, mobile: 1024 };

/** Stage 0 dpr per tier (011 A: desktop 1.5, it was 2); stages 1 and 2 are fixed. Stages 3 and 4 keep stage 2's dpr. */
const TOP_DPR: Record<Tier, number> = { desktop: 1.5, mobile: 1.5 };
const STEP_DPR = [1.25, 1] as const;
export const LAST_STAGE = 4;

/** Post-processing axis (008 R3): everything on, N8AO off, Bloom off, no composer (plain). */
export const POST_FULL = 0;
export const POST_NO_AO = 1;
export const POST_NO_BLOOM = 2;
export const POST_OFF = 3;

export interface Ladder {
  /** Stages in use, top (0) first. A dpr stage equal to the one before it is left out. */
  readonly stages: readonly number[];
  /** dpr per stage number (index = stage, all five filled). */
  readonly dpr: readonly number[];
}

/** The device's own pixel ratio from `window`, 1 when it is missing or not a positive number. */
export function sanitizeDpr(dpr: number | undefined): number {
  return dpr !== undefined && Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

/** dpr never goes above the device's own ratio (no oversampling). */
export function buildLadder(tier: Tier, deviceDpr: number): Ladder {
  const cap = sanitizeDpr(deviceDpr);
  const d0 = Math.min(TOP_DPR[tier], cap);
  const d1 = Math.min(STEP_DPR[0], cap);
  const d2 = Math.min(STEP_DPR[1], cap);
  const dpr = [d0, d1, d2, d2, d2];
  const stages = [0];
  if (d1 !== d0) stages.push(1);
  if (d2 !== d1) stages.push(2);
  stages.push(3, 4);
  return { stages, dpr };
}

/** What the scene reads for a stage. M4-3 reads the last two for the asteroid belt and outer rocks. */
export interface QualityLevel {
  stage: number;
  dpr: number;
  /** Share of the asteroid belt's instances drawn: 1, or 0.5 from stage 3. */
  asteroidFraction: number;
  /** The outer ring's rock cells draw nothing at stage 4. */
  outerRocksVisible: boolean;
}

export function levelOf(ladder: Ladder, stage: number): QualityLevel {
  return {
    stage,
    dpr: ladder.dpr[Math.min(stage, LAST_STAGE)] ?? 1,
    asteroidFraction: stage >= 3 ? 0.5 : 1,
    outerRocksVisible: stage < 4,
  };
}

// --- FPS meter -----------------------------------------------------------------------------

/**
 * Desktop slowness averages the window's frame intervals each clamped to `DESKTOP_CLAMP x T`. A lone
 * stall shrinks to one 33 ms frame; vsync-quantized 33 ms frames count in full.
 */
export const DESKTOP_CLAMP = 2;

/** Room for 2 s at 240 Hz. */
const METER_CAPACITY = 512;
/** A single gap longer than this is a stall (tab switch, debugger), not a frame. */
const MAX_DELTA = 1;

/** Frame deltas (seconds) in a preallocated ring buffer. `push` never allocates. */
export class FpsMeter {
  private readonly deltas = new Float64Array(METER_CAPACITY);
  private head = 0;
  private count = 0;
  /** Over-long gaps in a row. */
  private stalls = 0;

  push(delta: number): void {
    if (!(delta > 0)) return;
    if (delta > MAX_DELTA) {
      // One long gap is a stall and is dropped. Gaps that keep coming are the real frame rate
      // (under 1 fps): keep their true length so the average moves, the stage can drop, and a drop
      // that helps (2.5 s -> 1.25 s frames) shows as a gain instead of a flat 1 fps.
      this.stalls += 1;
      if (this.stalls < 2) return;
    } else {
      this.stalls = 0;
    }
    this.deltas[this.head] = delta;
    this.head = (this.head + 1) % METER_CAPACITY;
    if (this.count < METER_CAPACITY) this.count += 1;
  }

  /** Mean FPS over the most recent `windowSec` of frames; null with no frames. */
  average(windowSec: number): number | null {
    let sum = 0;
    let n = 0;
    let i = this.head;
    // The epsilon keeps float drift from pulling in one frame older than the window.
    while (n < this.count && sum < windowSec - 1e-9) {
      i = (i - 1 + METER_CAPACITY) % METER_CAPACITY;
      sum += this.deltas[i] ?? 0;
      n += 1;
    }
    return n === 0 ? null : n / sum;
  }

  /**
   * FPS of the mean over the same frames as `average(windowSec)`, each interval clamped to `capSec`;
   * null with no frames. A lone hitch (a shader compile, a GC pause) shrinks to one capped frame,
   * while a steady run of vsync-quantized long frames at or under the cap stays in full. Allocates
   * nothing.
   */
  clampedFps(windowSec: number, capSec: number): number | null {
    let sum = 0;
    let clamped = 0;
    let n = 0;
    let i = this.head;
    while (n < this.count && sum < windowSec - 1e-9) {
      i = (i - 1 + METER_CAPACITY) % METER_CAPACITY;
      const d = this.deltas[i] ?? 0;
      sum += d;
      clamped += Math.min(d, capSec);
      n += 1;
    }
    return n === 0 ? null : n / clamped;
  }

  reset(): void {
    this.head = 0;
    this.count = 0;
    this.stalls = 0;
  }
}

// --- Stage transition ----------------------------------------------------------------------

/** The frame time of a 60 Hz display: T until a faster display is found. */
export const BASE_FRAME_MS = 1000 / 60;
/** Desktop is slow when a frame takes more than `SLOW_RATIO` x T (fps under 1000 / (T x ratio)). */
export const SLOW_RATIO = 1.08;
/** Desktop may go up above `UP_RATIO` x the display's fps (a vsync-locked display never reaches 100 %). */
export const UP_RATIO = 0.97;
/** Refresh rates above 60 Hz that T can be set to. */
export const REFRESH_CANDIDATES_HZ = [75, 85, 90, 120, 144] as const;
/** An interval counts for a candidate when it is at most this x the candidate's period. */
export const REFRESH_TOLERANCE = 1.1;
/**
 * Longest interval (ms) that counts for each candidate: `REFRESH_TOLERANCE` x its period, but no
 * longer than halfway to the next slower candidate's period, so an 85 Hz interval never counts for
 * 90 Hz (the two are closer than the tolerance). Shorter intervals still count (cumulative).
 */
const REFRESH_LIMIT_MS: readonly number[] = REFRESH_CANDIDATES_HZ.map((hz, i) => {
  const own = 1000 / hz;
  const slower = i === 0 ? BASE_FRAME_MS : 1000 / (REFRESH_CANDIDATES_HZ[i - 1] ?? 60);
  return Math.min(own * REFRESH_TOLERANCE, (own + slower) / 2);
});
/** A candidate needs this share of the warmup's intervals. */
export const REFRESH_SHARE = 0.5;
/** A locked dpr stage is released when the render pixels fall to this much (1 - shrink) of the lock's. */
export const UNLOCK_SHRINK = 0.25;

/**
 * Counts, without allocating, how many frame intervals fit each refresh candidate during the
 * warmup. `close()` fixes T: the highest candidate with at least `REFRESH_SHARE` of the intervals,
 * else 60 Hz. Slow intervals never lower T.
 */
export class RefreshTally {
  private total = 0;
  private readonly counts = new Array<number>(REFRESH_CANDIDATES_HZ.length).fill(0);
  /** Intervals within the tolerance of 60 Hz (only a re-judge reads it: a way down needs this evidence). */
  private near60 = 0;
  private closed: number | null = null;

  push(delta: number): void {
    if (this.closed !== null || !(delta > 0) || delta > MAX_DELTA) return;
    const ms = delta * 1000;
    this.total += 1;
    if (ms <= BASE_FRAME_MS * REFRESH_TOLERANCE) this.near60 += 1;
    for (let i = 0; i < REFRESH_CANDIDATES_HZ.length; i++) {
      if (ms <= (REFRESH_LIMIT_MS[i] ?? 0)) this.counts[i] = (this.counts[i] ?? 0) + 1;
    }
  }

  frameMs(): number {
    return this.closed ?? this.found() ?? BASE_FRAME_MS;
  }

  /**
   * T the intervals name, or null when no rate has `REFRESH_SHARE` of them (or fewer than `min`
   * intervals came). Unlike `frameMs()` it never falls back to 60 Hz: a GPU-bound stream (33 ms
   * only) names nothing, so a re-judge never lowers T on slowness alone.
   */
  found(min = 1): number | null {
    if (this.total === 0 || this.total < min) return null;
    let best: number | null = null;
    let bestHz = 0;
    for (let i = 0; i < REFRESH_CANDIDATES_HZ.length; i++) {
      const hz = REFRESH_CANDIDATES_HZ[i] ?? 60;
      if (hz > bestHz && (this.counts[i] ?? 0) / this.total >= REFRESH_SHARE) {
        best = 1000 / hz;
        bestHz = hz;
      }
    }
    if (best === null && this.near60 / this.total >= REFRESH_SHARE) return BASE_FRAME_MS;
    return best;
  }

  /** Intervals counted so far. */
  frames(): number {
    return this.total;
  }

  /** Starts a new count (a display change): forgets the intervals and any `close()`. */
  reset(): void {
    this.total = 0;
    this.near60 = 0;
    this.counts.fill(0);
    this.closed = null;
  }

  /** Fixes and returns T; later pushes are ignored. */
  close(): number {
    this.closed ??= this.frameMs();
    return this.closed;
  }
}

/** Pixels the canvas renders: CSS size x (dpr at the top stage)^2. */
export function renderPixels(cssW: number, cssH: number, deviceDpr: number | undefined, tier: Tier): number {
  const d = Math.min(sanitizeDpr(deviceDpr), TOP_DPR[tier]);
  return cssW * cssH * d * d;
}

export interface Thresholds {
  /** Below this for `downHoldMs`: one stage down. */
  down: number;
  /** How long `down` must hold: longer than the sampling window on desktop, so one long frame cannot fill it. */
  downHoldMs: number;
  /** Above this for `UP_HOLD_MS`: one stage up. */
  up: number;
  /** A drop's effect counts as enough at this fps, however little it gained (the display's cap). */
  settle: number;
}

export const MOBILE_THRESHOLDS = { down: 27, up: 45 } as const;

/** Desktop: from T. Mobile: fixed fps; its effect cap still comes from T (60 Hz base). */
export function thresholdsFor(tier: Tier, frameMs: number): Thresholds {
  const settle = 1000 / frameMs / SLOW_RATIO;
  if (tier === 'mobile') return { ...MOBILE_THRESHOLDS, downHoldMs: DOWN_HOLD_MS, settle };
  return {
    down: 1000 / (frameMs * SLOW_RATIO),
    up: (1000 / frameMs) * UP_RATIO,
    downHoldMs: DESKTOP_DOWN_HOLD_MS,
    settle,
  };
}

export const SAMPLE_MS = 500;
export const WINDOW_SEC = 2;
/** Mobile: how long the mean must stay under `down` before a drop. */
export const DOWN_HOLD_MS = 2000;
/** Desktop: longer than `WINDOW_SEC`, so a frame that stays in the window cannot fill the hold alone. */
export const DESKTOP_DOWN_HOLD_MS = 3000;
export const UP_HOLD_MS = 6000;
export const COOLDOWN_MS = 3000;
export const WARMUP_MS = 5000;
/** A T re-judge needs at least this many frame intervals (a hidden or stalled window measures nothing). */
export const REDETECT_MIN_FRAMES = 30;
export const RESUME_IGNORE_MS = 2000;
/**
 * Return-threshold deadlock: after a drop the FPS can settle just under `up` (a 58 fps desktop),
 * so the threshold alone would never bring quality back. If the FPS has stayed at or above the
 * midpoint of `down` and `up` this long, try one stage up anyway.
 */
export const PROBE_MS = 20000;
/** A drop this soon after an up means that up failed. */
export const FAIL_WINDOW_MS = 10000;
/**
 * After a failed up, no up for this long; doubles with each failure (only the `?perf` toggle resets
 * it), so changes get rarer instead of oscillating.
 */
export const BACKOFF_START_MS = 30000;
export const BACKOFF_MAX_MS = 480000;
/**
 * Frame-capped devices (a 30 Hz low-power Safari): dropping a stage cannot raise the FPS. `before`
 * is the mean at the drop. If the mean once the cooldown ends is not at least `before x this`, and
 * the judged (desktop: clamped) rate is not at least `th.settle` (the display keeps up with T, so a
 * drop capped by the refresh rate still counts), the drop is undone and no
 * drop goes below that stage until the FPS clears `up` (the cap is gone) or falls to `FLOOR_LOSS`
 * of the FPS at the undo for the down hold (something else got slower: dropping is tried again,
 * and checked again).
 */
export const DROP_GAIN = 1.1;
export const FLOOR_LOSS = 0.85;

export interface QualityState {
  stage: number;
  /** Post-processing axis, `POST_FULL`..`POST_OFF`; only ever goes up. */
  post: number;
  hidden: boolean;
  /** Samples before this are dropped (warmup at start, 2 s after the tab shows again). */
  ignoreUntil: number;
  lastChangeAt: number;
  belowSince: number | null;
  aboveSince: number | null;
  /** Since when every sample was at or above the probe level (null: one was not). */
  calmSince: number | null;
  lastUpAt: number;
  upBlockedUntil: number;
  backoffMs: number;
  /** The last drop, until its effect is checked: the stage it left and the FPS then. */
  dropCheck: { from: number; fps: number; pixels: number | null } | null;
  /** Target frame time T in ms (desktop: set once after the warmup; mobile: always 60 Hz). */
  frameMs: number;
  /** dpr stages dropped for speed and kept: not gone back to until the render pixels shrink. */
  locks: readonly { stage: number; pixels: number | null }[];
  /** No drop from this stage or below (null: none), and the FPS when it was set. */
  floor: { stage: number; fps: number } | null;
  /** Since when the FPS has been under `FLOOR_LOSS` of the floor's FPS. */
  degradedSince: number | null;
}

export type QualityEvent =
  /**
   * `fps`: the mean over the window. `slowFps`: its clamped-mean rate, which desktop uses to judge
   * slowness and a drop's effect (mobile ignores it). `forced`: the `?perf` toggle's FPS, not a
   * measurement; a drop forced this way is not checked.
   */
  | { type: 'sample'; t: number; fps: number; slowFps?: number; forced?: boolean; pixels?: number }
  /** T from the warmup's refresh tally. Mobile ignores it. */
  | { type: 'target'; frameMs: number; redetect?: boolean }
  /** The display changed (monitor, dpr): decisions wait while T is measured again. Mobile ignores it. */
  | { type: 'redetect'; t: number }
  | { type: 'hidden'; t: number }
  | { type: 'visible'; t: number }
  /** The `?perf` toggle changed: what happened before says nothing about the real FPS. */
  | { type: 'override'; t: number }
  /** Post-processing went down from outside (the composer failed: plain). Never lowers `post`. */
  | { type: 'post'; level: number };

/**
 * `t0` is the first frame after the load finished. Starts at the top stage. `post` is where the
 * post-processing axis starts: `POST_FULL` with a composer, `POST_OFF` (the default) without one.
 */
export function initialQuality(t0: number, post: number = POST_OFF): QualityState {
  return {
    stage: 0,
    post,
    hidden: false,
    ignoreUntil: t0 + WARMUP_MS,
    lastChangeAt: -Infinity,
    belowSince: null,
    aboveSince: null,
    calmSince: null,
    lastUpAt: -Infinity,
    upBlockedUntil: -Infinity,
    backoffMs: BACKOFF_START_MS,
    dropCheck: null,
    frameMs: BASE_FRAME_MS,
    locks: [],
    floor: null,
    degradedSince: null,
  };
}

const NO_TIMERS = { belowSince: null, aboveSince: null, calmSince: null, degradedSince: null } as const;

function lower(stages: readonly number[], stage: number): number | null {
  for (const s of stages) if (s > stage) return s;
  return null;
}

function higher(stages: readonly number[], stage: number): number | null {
  let found: number | null = null;
  for (const s of stages) if (s < stage) found = s;
  return found;
}

/** The single place that decides the stage. */
export function stepQuality(s: QualityState, e: QualityEvent, ladder: Ladder, tier: Tier): QualityState {
  switch (e.type) {
    case 'hidden': {
      // Hiding inside the cooldown ends the check; the drop stands, so a desktop dpr drop is locked.
      const c = s.dropCheck;
      const lock =
        tier === 'desktop' && c !== null && (ladder.dpr[c.from] ?? 1) > (ladder.dpr[s.stage] ?? 1)
          ? { stage: c.from, pixels: c.pixels }
          : null;
      return {
        ...s,
        ...NO_TIMERS,
        hidden: true,
        dropCheck: null,
        locks: lock ? [...s.locks, lock] : s.locks,
      };
    }
    case 'visible':
      return {
        ...s,
        ...NO_TIMERS,
        hidden: false,
        dropCheck: null,
        ignoreUntil: Math.max(s.ignoreUntil, e.t + RESUME_IGNORE_MS),
      };
    case 'override':
      return {
        ...s,
        ...NO_TIMERS,
        lastUpAt: -Infinity,
        upBlockedUntil: -Infinity,
        backoffMs: BACKOFF_START_MS,
        dropCheck: null,
        floor: null,
        locks: [],
      };
    case 'target':
      if (tier !== 'desktop') return s;
      // A T that changes on a re-judge also voids what the old T caused (locks, floor, a pending
      // check). The post axis stays: it only goes one way (011 C).
      if (e.redetect && e.frameMs !== s.frameMs) {
        return {
          ...s,
          ...NO_TIMERS,
          frameMs: e.frameMs,
          dropCheck: null,
          floor: null,
          locks: [],
          lastUpAt: -Infinity,
          upBlockedUntil: -Infinity,
          backoffMs: BACKOFF_START_MS,
        };
      }
      return e.redetect ? s : { ...s, frameMs: e.frameMs };
    case 'redetect':
      return tier === 'desktop'
        ? { ...s, ...NO_TIMERS, dropCheck: null, ignoreUntil: Math.max(s.ignoreUntil, e.t + WARMUP_MS) }
        : s;
    case 'post':
      return e.level > s.post ? { ...s, post: Math.min(e.level, POST_OFF) } : s;
    case 'sample':
      return sample(s, e, tier, ladder, thresholdsFor(tier, s.frameMs));
  }
}

function sample(
  s: QualityState,
  e: Extract<QualityEvent, { type: 'sample' }>,
  tier: Tier,
  ladder: Ladder,
  th: Thresholds,
): QualityState {
  const { t, fps, pixels } = e;
  const forced = e.forced === true;
  // Desktop judges slowness and a drop's effect by the clamped mean; mobile keeps the mean.
  const slowFps = tier === 'desktop' ? (e.slowFps ?? fps) : fps;
  if (s.hidden || t < s.ignoreUntil || !Number.isFinite(fps)) return { ...s, ...NO_TIMERS };

  // A lock goes when the render pixels have shrunk enough (a lock with no pixels never does).
  let locks = s.locks;
  if (pixels !== undefined) {
    const kept = locks.filter((l) => l.pixels === null || pixels > l.pixels * (1 - UNLOCK_SHRINK));
    if (kept.length !== locks.length) locks = kept;
  }
  s = locks === s.locks ? s : { ...s, locks };

  const probeLevel = (th.down + th.up) / 2;
  const upStage = higher(ladder.stages, s.stage);
  const locked = upStage !== null && s.locks.some((l) => l.stage === upStage);
  // While ups are blocked (or the stage above is locked) their holds do not run: once unblocked, a
  // full hold is needed again.
  const upBlocked = t < s.upBlockedUntil || locked;
  const belowSince = slowFps < th.down ? (s.belowSince ?? t) : null;
  const aboveSince = !upBlocked && fps > th.up ? (s.aboveSince ?? t) : null;
  const calmSince = !upBlocked && fps >= probeLevel ? (s.calmSince ?? t) : null;
  const degradedSince = s.floor !== null && fps < s.floor.fps * FLOOR_LOSS ? (s.degradedSince ?? t) : null;
  const lifted = fps > th.up || (degradedSince !== null && t - degradedSince >= th.downHoldMs);
  const floor = lifted ? null : s.floor;
  const next = { ...s, belowSince, aboveSince, calmSince, floor, degradedSince: floor ? degradedSince : null };
  if (t - s.lastChangeAt < COOLDOWN_MS) return next;

  if (s.dropCheck !== null) {
    const { from, fps: before, pixels: dropPixels } = s.dropCheck;
    if (forced || fps >= before * DROP_GAIN || slowFps >= th.settle) {
      // On desktop a kept drop that gave up resolution is not gone back to until the render pixels shrink.
      const lock = tier === 'desktop' && !forced && (ladder.dpr[from] ?? 1) > (ladder.dpr[s.stage] ?? 1);
      return {
        ...next,
        dropCheck: null,
        locks: lock ? [...s.locks, { stage: from, pixels: dropPixels }] : s.locks,
      };
    }
    // The drop bought nothing: undo it (not an up, so it is never a failed up) and stop dropping.
    return { ...next, ...NO_TIMERS, stage: from, lastChangeAt: t, dropCheck: null, floor: { stage: from, fps } };
  }

  const down = lower(ladder.stages, s.stage);
  const floored = floor !== null && s.stage >= floor.stage;
  const slow = belowSince !== null && t - belowSince >= th.downHoldMs;
  // Post-processing steps: N8AO before any stage, Bloom and the composer once the stages are spent.
  // Never checked or undone (a stall either way); the resolution timers start over after one.
  if (slow && (s.post === POST_FULL || (s.post < POST_OFF && down === null && !floored))) {
    return { ...next, ...NO_TIMERS, post: s.post + 1, lastChangeAt: t };
  }
  if (slow && down !== null && !floored) {
    const failedUp = t - s.lastUpAt <= FAIL_WINDOW_MS;
    return {
      ...next,
      ...NO_TIMERS,
      stage: down,
      lastChangeAt: t,
      lastUpAt: -Infinity,
      upBlockedUntil: failedUp ? t + s.backoffMs : s.upBlockedUntil,
      backoffMs: failedUp ? Math.min(s.backoffMs * 2, BACKOFF_MAX_MS) : s.backoffMs,
      dropCheck: forced ? null : { from: s.stage, fps, pixels: pixels ?? null },
    };
  }

  const up = upStage;
  if (up === null || upBlocked) return next;
  const byThreshold = aboveSince !== null && t - aboveSince >= UP_HOLD_MS;
  const byProbe = calmSince !== null && t - calmSince >= PROBE_MS;
  if (byThreshold || byProbe) {
    return { ...next, ...NO_TIMERS, stage: up, lastChangeAt: t, lastUpAt: t };
  }
  return next;
}
