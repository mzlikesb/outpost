import { describe, expect, it } from 'vitest';
import {
  BACKOFF_MAX_MS,
  BACKOFF_START_MS,
  COOLDOWN_MS,
  DESKTOP_DOWN_HOLD_MS,
  DOWN_HOLD_MS,
  FpsMeter,
  RESUME_IGNORE_MS,
  SAMPLE_MS,
  UP_HOLD_MS,
  WARMUP_MS,
  BASE_FRAME_MS,
  DESKTOP_CLAMP,
  REFRESH_SHARE,
  REFRESH_TOLERANCE,
  RefreshTally,
  SLOW_RATIO,
  UNLOCK_SHRINK,
  UP_RATIO,
  buildLadder,
  renderPixels,
  detectTier,
  initialQuality,
  levelOf,
  stepQuality,
  thresholdsFor,
  type Ladder,
  type QualityState,
  type Tier,
} from './quality';

/** 60 Hz criteria (011 C): slow under ~55.6 fps, up over 58.2. */
const DESK = thresholdsFor('desktop', BASE_FRAME_MS);
const MOBILE = thresholdsFor('mobile', BASE_FRAME_MS);
const FULL = buildLadder('desktop', 2);
/** A dpr 1 desktop: stages 0, 3, 4 share one dpr, so no drop is a dpr drop and nothing is locked (011 C.4). */
const ONE = buildLadder('desktop', 1);

interface Run {
  state: QualityState;
  /** [time, stage] for every change. */
  changes: [number, number][];
}

/** Samples every 0.5 s from `from` (inclusive) to `to` (exclusive), FPS from the current stage. */
function run(
  start: QualityState,
  from: number,
  to: number,
  fps: (stage: number, t: number) => number,
  ladder: Ladder = FULL,
  tier: Tier = 'desktop',
  forced = false,
  pixels?: (t: number) => number,
): Run {
  let state = start;
  const changes: [number, number][] = [];
  for (let t = from; t < to; t += SAMPLE_MS) {
    const e = pixels
      ? ({ type: 'sample', t, fps: fps(state.stage, t), forced, pixels: pixels(t) } as const)
      : ({ type: 'sample', t, fps: fps(state.stage, t), forced } as const);
    const next = stepQuality(state, e, ladder, tier);
    if (next.stage !== state.stage) changes.push([t, next.stage]);
    state = next;
  }
  return { state, changes };
}

/** Change times (`times`) or stages; indexing throws instead of giving undefined. */
function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`no item ${i}`);
  return v;
}
const times = (r: Run) => r.changes.map((c) => c[0]);

/** Past the warmup, at stage 0. */
const ready = () => initialQuality(0);
const T0 = WARMUP_MS;

describe('detectTier', () => {
  it('a coarse pointer is mobile whatever the size', () => {
    expect(detectTier({ coarsePointer: true, width: 1280, height: 800 })).toBe('mobile');
  });
  it('a short side under 500 is mobile', () => {
    expect(detectTier({ coarsePointer: false, width: 1280, height: 499 })).toBe('mobile');
    expect(detectTier({ coarsePointer: false, width: 390, height: 844 })).toBe('mobile');
  });
  it('a fine pointer with both sides 500 or more is desktop', () => {
    expect(detectTier({ coarsePointer: false, width: 500, height: 500 })).toBe('desktop');
    expect(detectTier({ coarsePointer: false, width: 1280, height: 800 })).toBe('desktop');
  });
});

describe('buildLadder', () => {
  // 011 A: the desktop top is 1.5 (it was 2), so a Retina laptop goes 1.5 -> 1.25 -> 1.
  it('desktop at device dpr 2 tops out at 1.5 and uses every stage', () => {
    expect(buildLadder('desktop', 2)).toEqual({ stages: [0, 1, 2, 3, 4], dpr: [1.5, 1.25, 1, 1, 1] });
  });
  it('desktop at device dpr 3 still tops out at 1.5', () => {
    expect(buildLadder('desktop', 3)).toEqual({ stages: [0, 1, 2, 3, 4], dpr: [1.5, 1.25, 1, 1, 1] });
  });
  it('desktop at device dpr 1.5 is the same ladder (top equals the cap, nothing skipped)', () => {
    expect(buildLadder('desktop', 1.5)).toEqual({ stages: [0, 1, 2, 3, 4], dpr: [1.5, 1.25, 1, 1, 1] });
  });
  it('desktop just above and below the 1.5 top', () => {
    expect(buildLadder('desktop', 1.51).dpr[0]).toBe(1.5);
    expect(buildLadder('desktop', 1.49)).toEqual({ stages: [0, 1, 2, 3, 4], dpr: [1.49, 1.25, 1, 1, 1] });
  });
  it('mobile is unchanged: 1.5 top on a dpr 2 phone', () => {
    expect(buildLadder('mobile', 2)).toEqual({ stages: [0, 1, 2, 3, 4], dpr: [1.5, 1.25, 1, 1, 1] });
  });
  it('mobile tops out at 1.5 even on a dpr 3 phone', () => {
    expect(buildLadder('mobile', 3)).toEqual({ stages: [0, 1, 2, 3, 4], dpr: [1.5, 1.25, 1, 1, 1] });
  });
  it('never goes above the device dpr', () => {
    const l = buildLadder('desktop', 1.5);
    expect(l.dpr[0]).toBe(1.5);
    expect(Math.max(...l.dpr)).toBeLessThanOrEqual(1.5);
  });
  it('a dpr 1 device skips stages 1 and 2: the first drop goes straight to 3', () => {
    expect(buildLadder('desktop', 1)).toEqual({ stages: [0, 3, 4], dpr: [1, 1, 1, 1, 1] });
    const { changes } = run(ready(), T0, T0 + 4000, () => 20, buildLadder('desktop', 1));
    expect(changes.map((c) => c[1])).toEqual([3]);
  });
  it('skips only the stage equal to the one before it', () => {
    // 1.25: stage 1 equals stage 0, stage 2 (1) differs.
    expect(buildLadder('desktop', 1.25).stages).toEqual([0, 2, 3, 4]);
    expect(buildLadder('desktop', 1.1)).toEqual({ stages: [0, 2, 3, 4], dpr: [1.1, 1.1, 1, 1, 1] });
  });
  it('a missing device dpr counts as 1', () => {
    expect(buildLadder('mobile', 0).stages).toEqual([0, 3, 4]);
  });
});

describe('levelOf', () => {
  it('count controls come in at stages 3 and 4', () => {
    expect(levelOf(FULL, 2)).toEqual({ stage: 2, dpr: 1, asteroidFraction: 1, outerRocksVisible: true });
    expect(levelOf(FULL, 3)).toEqual({ stage: 3, dpr: 1, asteroidFraction: 0.5, outerRocksVisible: true });
    expect(levelOf(FULL, 4)).toEqual({ stage: 4, dpr: 1, asteroidFraction: 0.5, outerRocksVisible: false });
  });
});

describe('FpsMeter', () => {
  it('averages the most recent window', () => {
    const m = new FpsMeter();
    for (let i = 0; i < 120; i++) m.push(1 / 30); // 4 s at 30
    for (let i = 0; i < 120; i++) m.push(1 / 60); // 2 s at 60
    expect(m.average(2)).toBeCloseTo(60, 5);
  });
  it('covers both rates when the window spans them', () => {
    const m = new FpsMeter();
    for (let i = 0; i < 30; i++) m.push(1 / 30); // 1 s
    for (let i = 0; i < 60; i++) m.push(1 / 60); // 1 s
    expect(m.average(2)).toBeCloseTo(45, 5);
  });
  it('is null when empty and after reset', () => {
    const m = new FpsMeter();
    expect(m.average(2)).toBeNull();
    m.push(1 / 60);
    m.reset();
    expect(m.average(2)).toBeNull();
  });
  it('drops stalls, zero and non-finite deltas', () => {
    const m = new FpsMeter();
    for (let i = 0; i < 60; i++) m.push(1 / 60);
    m.push(30); // a tab that was hidden
    m.push(0);
    m.push(Number.NaN);
    expect(m.average(2)).toBeCloseTo(60, 5);
  });
  it('wraps around its ring buffer', () => {
    const m = new FpsMeter();
    for (let i = 0; i < 5000; i++) m.push(1 / 144);
    expect(m.average(2)).toBeCloseTo(144, 5);
    for (let i = 0; i < 300; i++) m.push(1 / 240);
    expect(m.average(1)).toBeCloseTo(240, 5);
  });
});

describe('stepQuality: down', () => {
  it('hold times: desktop 3 s (longer than the 2 s window), mobile 2 s as before', () => {
    expect(DESKTOP_DOWN_HOLD_MS).toBe(3000);
    expect(DOWN_HOLD_MS).toBe(2000);
    expect(DESK.downHoldMs).toBe(3000);
    expect(MOBILE.downHoldMs).toBe(2000);
  });
  it('desktop drops one stage after 3 s below the threshold', () => {
    const { changes } = run(ready(), T0, T0 + 2900, () => 40);
    expect(changes).toEqual([]);
    const r = run(ready(), T0, T0 + 3100, () => 40);
    expect(r.changes).toEqual([[T0 + 3000, 1]]);
  });
  it('a sample at or above the threshold restarts the hold', () => {
    const fps = (_: number, t: number) => (t === T0 + 1500 ? 56 : 40);
    const { changes } = run(ready(), T0, T0 + 4900, fps);
    expect(changes).toEqual([]);
    expect(run(ready(), T0, T0 + 5100, fps).changes).toEqual([[T0 + 5000, 1]]);
  });
  it('forced: steps down in order, no faster than the cooldown, and stops at the last stage', () => {
    const r = run(ready(), T0, T0 + 60000, () => 10, FULL, 'desktop', true);
    expect(r.changes.map((c) => c[1])).toEqual([1, 2, 3, 4]);
    const ts = times(r);
    for (let i = 1; i < ts.length; i++) {
      expect(at(ts, i) - at(ts, i - 1)).toBeGreaterThanOrEqual(COOLDOWN_MS);
    }
    expect(r.state.stage).toBe(4);
  });
  it('uses the mobile thresholds', () => {
    expect(run(ready(), T0, T0 + 10000, () => 30, FULL, 'mobile').changes).toEqual([]);
    expect(run(ready(), T0, T0 + 2100, () => 26, FULL, 'mobile').changes).toEqual([[T0 + 2000, 1]]);
  });
});

describe('stepQuality: warmup and hidden tab', () => {
  it('never drops during the 5 s warmup, and needs a full hold after it', () => {
    const { changes } = run(initialQuality(0), 0, WARMUP_MS + 2900, () => 5);
    expect(changes).toEqual([]);
    expect(run(initialQuality(0), 0, WARMUP_MS + 3100, () => 5).changes).toEqual([[WARMUP_MS + 3000, 1]]);
  });
  it('drops samples while hidden and for 2 s after showing again', () => {
    let s = run(ready(), T0, T0 + 1500, () => 10).state; // 1.5 s of a 2 s hold
    s = stepQuality(s, { type: 'hidden', t: T0 + 1500 }, FULL, 'desktop');
    let r = run(s, T0 + 1500, T0 + 30000, () => 1);
    expect(r.changes).toEqual([]);
    s = stepQuality(r.state, { type: 'visible', t: T0 + 30000 }, FULL, 'desktop');
    const back = T0 + 30000;
    r = run(s, back, back + RESUME_IGNORE_MS + 2900, () => 1);
    expect(r.changes).toEqual([]);
    r = run(s, back, back + RESUME_IGNORE_MS + 3100, () => 1);
    expect(r.changes).toEqual([[back + RESUME_IGNORE_MS + 3000, 1]]);
  });
  it('ignores non-finite samples', () => {
    expect(run(ready(), T0, T0 + 10000, () => Number.NaN).changes).toEqual([]);
  });
});

describe('stepQuality: up and hysteresis', () => {
  /** Dropped to stage `n` by 10 fps, then the FPS turns to `fps`. */
  function droppedTo(n: number): QualityState {
    const r = run(ready(), T0, T0 + 60000, (stage) => (stage < n ? 10 : 56), FULL, 'desktop', true);
    expect(r.state.stage).toBe(n);
    return stepQuality(r.state, { type: 'override', t: T0 + 60000 }, FULL, 'desktop');
  }

  it('goes up one stage after 6 s above the threshold, then on up to the top', () => {
    const s = droppedTo(4);
    const r = run(s, T0 + 60000, T0 + 120000, () => 60);
    expect(r.changes.map((c) => c[1])).toEqual([3, 2, 1, 0]);
    const ts = times(r);
    expect(at(ts, 0)).toBe(T0 + 66000);
    expect(at(ts, 1) - at(ts, 0)).toBeGreaterThanOrEqual(6000);
  });
  it('holds between the thresholds (no change at 55.6..58.2 short of a probe)', () => {
    const s = droppedTo(2);
    expect(run(s, T0 + 60000, T0 + 60000 + 19000, () => 57).changes).toEqual([]);
    // Under the probe level (the midpoint, ~56.9): never tried.
    expect(run(s, T0 + 60000, T0 + 600000, () => 56).changes).toEqual([]);
  });
  it('exact threshold values count as neither below nor above', () => {
    expect(run(ready(), T0, T0 + 30000, () => DESK.down).changes).toEqual([]);
    const s = droppedTo(4);
    // `up` is not above `up`; it is calm, so only a probe (20 s) can lift it.
    const r = run(s, T0 + 60000, T0 + 60000 + 19000, () => DESK.up);
    expect(r.changes).toEqual([]);
  });

  it('deadlock: FPS settling just under the up threshold still returns to the top', () => {
    // A transient spike dropped one stage; afterwards every stage runs at 57. (A dpr 1 ladder: the
    // drop is not a dpr drop, so it is not locked; see C.4 below for the locked case.)
    let s = run(ready(), T0, T0 + 3100, () => 30, ONE).state;
    expect(s.stage).toBe(3);
    const r = run(s, T0 + 3100, T0 + 120000, () => 57, ONE);
    s = r.state;
    expect(s.stage).toBe(0);
    expect(r.changes).toHaveLength(1);
  });
  it('deadlock: a mobile at 44 (just under 45) returns too', () => {
    // The phone's real ladder (dpr 1.5 / 1.25 / 1): mobile never locks a dpr stage (plan C.2, QA #145).
    const s = run(ready(), T0, T0 + 2100, () => 20, FULL, 'mobile').state;
    expect(s.stage).toBe(1);
    const r = run(s, T0 + 2100, T0 + 120000, () => 44, FULL, 'mobile');
    expect(r.state.stage).toBe(0);
    expect(r.state.locks).toEqual([]);
  });

  it('no oscillation: a stage that cannot hold is retried ever more rarely', () => {
    // Stage 3 runs at 60, stage 0 at 40 (dpr 1 ladder: not locked): every up fails.
    const end = 3600000;
    const r = run(ready(), T0, end, (stage) => (stage === 0 ? 40 : 60), ONE);
    const ups = r.changes.filter((c) => c[1] === 0).map((c) => c[0]);
    expect(ups.length).toBeGreaterThan(1);
    expect(ups.length).toBeLessThanOrEqual(12);
    for (let i = 2; i < ups.length; i++) {
      expect(at(ups, i) - at(ups, i - 1)).toBeGreaterThanOrEqual(at(ups, i - 1) - at(ups, i - 2));
    }
    // Capped: still retried within the max backoff plus a hold.
    expect(end - at(ups, ups.length - 1)).toBeLessThan(BACKOFF_MAX_MS + 30000);
  });
  it('no oscillation: the probe also backs off when the stage above fails', () => {
    // Stage 3 at 57 (calm, under up), stage 0 at 45.
    const r = run(ready(), T0, T0 + 600000, (stage) => (stage === 0 ? 45 : 57), ONE);
    const ups = r.changes.filter((c) => c[1] === 0).map((c) => c[0]);
    expect(ups.length).toBeGreaterThan(1);
    expect(ups.length).toBeLessThanOrEqual(5);
    for (let i = 2; i < ups.length; i++) {
      expect(at(ups, i) - at(ups, i - 1)).toBeGreaterThan(at(ups, i - 1) - at(ups, i - 2));
    }
  });
  it('a failed up blocks ups for the backoff, which doubles', () => {
    const r = run(ready(), T0, T0 + 200000, (stage) => (stage === 0 ? 40 : 60), ONE);
    expect(r.changes.slice(0, 4).map((c) => c[1])).toEqual([3, 0, 3, 0]);
    const ts = times(r);
    expect(at(ts, 3) - at(ts, 2)).toBeGreaterThanOrEqual(BACKOFF_START_MS);
  });
  it('no up timer runs while blocked: after the backoff a full 6 s hold is needed', () => {
    const r = run(ready(), T0, T0 + 200000, (stage) => (stage === 0 ? 40 : 60), ONE);
    const ts = times(r);
    expect(r.changes.slice(0, 4).map((c) => c[1])).toEqual([3, 0, 3, 0]);
    expect(at(ts, 3) - at(ts, 2)).toBeGreaterThanOrEqual(BACKOFF_START_MS + UP_HOLD_MS);
  });
  it('a drop long after an up is not a failure', () => {
    // Up at 60, then 70 s later the FPS falls.
    const s = run(ready(), T0, T0 + 3100, () => 30, ONE).state;
    let r = run(s, T0 + 3100, T0 + 80000, (_, t) => (t < T0 + 75000 ? 60 : 30), ONE);
    expect(r.state.stage).toBe(3);
    expect(r.state.upBlockedUntil).toBe(-Infinity);
    expect(r.state.backoffMs).toBe(BACKOFF_START_MS);
    r = run(r.state, T0 + 80000, T0 + 90000, () => 60, ONE);
    expect(r.state.stage).toBe(0);
  });

  it('override clears the failure memory', () => {
    const r = run(ready(), T0, T0 + 60000, (stage) => (stage === 0 ? 40 : 60), ONE);
    expect(r.state.backoffMs).toBeGreaterThan(BACKOFF_START_MS);
    const s = stepQuality(r.state, { type: 'override', t: T0 + 60000 }, ONE, 'desktop');
    expect(s.backoffMs).toBe(BACKOFF_START_MS);
    expect(s.upBlockedUntil).toBe(-Infinity);
    expect(s.stage).toBe(r.state.stage);
  });
  it('the top stage never goes up and stays calm', () => {
    expect(run(ready(), T0, T0 + 120000, () => 120).changes).toEqual([]);
  });
});

describe('stepQuality: frame-capped devices', () => {
  it('a desktop stuck at 30 fps drops once, sees no gain, goes back and stays', () => {
    const r = run(ready(), T0, T0 + 600000, () => 30);
    expect(r.changes.map((c) => c[1])).toEqual([1, 0]);
    expect(r.state.floor?.stage).toBe(0);
    expect(r.state.stage).toBe(0);
  });
  it('a mobile capped at 20 does the same', () => {
    const r = run(ready(), T0, T0 + 600000, () => 20, FULL, 'mobile');
    expect(r.changes.map((c) => c[1])).toEqual([1, 0]);
  });
  it('keeps the drops that helped and undoes the first that did not', () => {
    const byStage = [40, 45, 49, 49, 49];
    const r = run(ready(), T0, T0 + 600000, (stage) => at(byStage, stage));
    // 40 -> 45 is +12.5 %; 45 -> 49 is under +10 %, so back to 1.
    expect(r.changes.map((c) => c[1])).toEqual([1, 2, 1]);
    expect(r.state.stage).toBe(1);
  });
  it('the floor lifts once the FPS clears the up threshold', () => {
    let r = run(ready(), T0, T0 + 60000, () => 30);
    expect(r.state.floor?.stage).toBe(0);
    r = run(r.state, T0 + 60000, T0 + 70000, () => 60);
    expect(r.state.floor).toBeNull();
    // Now a load that dropping does help with is handled again.
    r = run(r.state, T0 + 70000, T0 + 90000, (stage) => (stage === 0 ? 40 : 60));
    expect(r.state.stage).toBe(1);
  });
  it('a capped device that later slows down (30 -> 20) tries one drop again, then floors anew', () => {
    let r = run(ready(), T0, T0 + 60000, () => 30);
    expect(r.state.floor).toEqual({ stage: 0, fps: 30 });
    // Under 85 % of 30 but only briefly: the floor holds.
    r = run(r.state, T0 + 60000, T0 + 61500, () => 20);
    expect(r.state.floor).not.toBeNull();
    r = run(r.state, T0 + 61500, T0 + 120000, () => 20);
    expect(r.changes.map((c) => c[1])).toEqual([1, 0]);
    expect(r.state.floor).toEqual({ stage: 0, fps: 20 });
    expect(r.state.stage).toBe(0);
  });
  it('after the floor lifts, a drop that helps is kept', () => {
    let r = run(ready(), T0, T0 + 60000, () => 30);
    r = run(r.state, T0 + 60000, T0 + 120000, (stage) => (stage === 0 ? 20 : 30));
    // 0 -> 1 helped (20 -> 30) and stays; 1 -> 2 did not (still 30 under a cap) and is undone.
    expect(r.changes.map((c) => c[1])).toEqual([1, 2, 1]);
    expect(r.state.stage).toBe(1);
    expect(r.state.floor).toEqual({ stage: 1, fps: 30 });
  });
  it('a small dip under the floor FPS (over 85 %) keeps the floor', () => {
    let r = run(ready(), T0, T0 + 60000, () => 30);
    r = run(r.state, T0 + 60000, T0 + 600000, () => 26);
    expect(r.changes).toEqual([]);
    expect(r.state.floor?.stage).toBe(0);
  });
  it('override clears the floor', () => {
    const r = run(ready(), T0, T0 + 60000, () => 30);
    const s = stepQuality(r.state, { type: 'override', t: T0 + 60000 }, FULL, 'desktop');
    expect(s.floor).toBeNull();
  });
});

describe('stepQuality: forced toggle round trip', () => {
  it('forced low walks down in order; released, it walks back up in order', () => {
    let forced = true;
    const fps = () => (forced ? 5 : 60);
    let r = run(ready(), T0, T0 + 30000, fps, FULL, 'desktop', true);
    expect(r.changes.map((c) => c[1])).toEqual([1, 2, 3, 4]);
    forced = false;
    const s = stepQuality(r.state, { type: 'override', t: T0 + 30000 }, FULL, 'desktop');
    r = run(s, T0 + 30000, T0 + 90000, fps);
    expect(r.changes.map((c) => c[1])).toEqual([3, 2, 1, 0]);
  });
});

describe('FpsMeter: sub-1-fps frames', () => {
  it('drops a single over-long gap (a stall)', () => {
    const m = new FpsMeter();
    for (let i = 0; i < 120; i++) m.push(1 / 60);
    m.push(5);
    expect(m.average(2)).toBeCloseTo(60, 5);
  });

  it('counts gaps that keep coming, so the average falls under 1 fps', () => {
    const m = new FpsMeter();
    for (let i = 0; i < 120; i++) m.push(1 / 60);
    m.push(3);
    m.push(3);
    m.push(3);
    expect(m.average(2)).toBeLessThanOrEqual(1);
  });

  it('keeps the true length of long gaps that keep coming, so a faster sub-1-fps rate shows as a gain', () => {
    const slow = new FpsMeter();
    const fast = new FpsMeter();
    for (let i = 0; i < 4; i++) slow.push(2.5);
    for (let i = 0; i < 4; i++) fast.push(1.25);
    expect(slow.average(2)).toBeCloseTo(0.4, 5);
    expect(fast.average(2)).toBeCloseTo(0.8, 5);
  });

  it('a tab return (reset then one long gap) is still a stall', () => {
    const m = new FpsMeter();
    m.push(1 / 60);
    m.push(2);
    m.reset();
    m.push(30);
    expect(m.average(2)).toBeNull();
  });

  it('a normal frame ends the run of long gaps', () => {
    const m = new FpsMeter();
    m.push(3);
    m.push(1 / 60);
    m.push(3);
    expect(m.average(2)).toBeCloseTo(60, 5);
  });
});

// --- 011 C: frame-time criteria ------------------------------------------------------------

const HZ = (hz: number) => 1000 / hz;
/** Pushes `n` frame intervals of `ms` milliseconds. */
function feed(tally: RefreshTally, n: number, ms: number): void {
  for (let i = 0; i < n; i++) tally.push(ms / 1000);
}

describe('011 C constants', () => {
  it('are the plan values (tasks R2, R3, C.4)', () => {
    expect(SLOW_RATIO).toBe(1.08);
    expect(UP_RATIO).toBe(0.97);
    expect(REFRESH_TOLERANCE).toBe(1.1);
    expect(REFRESH_SHARE).toBe(0.5);
    expect(UNLOCK_SHRINK).toBe(0.25);
    expect(BASE_FRAME_MS).toBeCloseTo(16.6667, 4);
  });
});

describe('RefreshTally: target frame time T (C.1 + R2)', () => {
  it('nothing pushed: 60 Hz', () => {
    expect(new RefreshTally().frameMs()).toBe(BASE_FRAME_MS);
  });
  it('a 60 Hz display stays at 60', () => {
    const t = new RefreshTally();
    feed(t, 300, HZ(60));
    expect(t.frameMs()).toBe(BASE_FRAME_MS);
  });
  it('90, 120 and 144 Hz displays are found', () => {
    for (const hz of [90, 120, 144]) {
      const t = new RefreshTally();
      feed(t, 300, HZ(hz));
      expect(t.frameMs()).toBeCloseTo(HZ(hz), 9);
    }
  });
  it('75 and 85 Hz displays are found (#146)', () => {
    for (const hz of [75, 85]) {
      const t = new RefreshTally();
      feed(t, 300, HZ(hz));
      expect(t.frameMs()).toBeCloseTo(HZ(hz), 9);
    }
  });
  it('85 Hz is not 90 Hz: halfway to the slower candidate is the limit (11.44 ms for 90 Hz)', () => {
    const near90 = new RefreshTally();
    feed(near90, 100, 11.4);
    expect(near90.frameMs()).toBeCloseTo(HZ(90), 9);
    const near85 = new RefreshTally();
    feed(near85, 100, 11.5);
    expect(near85.frameMs()).toBeCloseTo(HZ(85), 9);
  });
  it('85 and 75 Hz limits: just inside holds, just over falls to the next slower candidate', () => {
    // 85: halfway to 75 Hz = 12.55 ms (under 1.1 x 11.76 = 12.94); 75: 1.1 x 13.33 = 14.67 ms.
    const in85 = new RefreshTally();
    feed(in85, 100, 12.54);
    expect(in85.frameMs()).toBeCloseTo(HZ(85), 9);
    const out85 = new RefreshTally();
    feed(out85, 100, 12.56);
    expect(out85.frameMs()).toBeCloseTo(HZ(75), 9);
    const in75 = new RefreshTally();
    feed(in75, 100, HZ(75) * REFRESH_TOLERANCE - 0.001);
    expect(in75.frameMs()).toBeCloseTo(HZ(75), 9);
    const out75 = new RefreshTally();
    feed(out75, 100, HZ(75) * REFRESH_TOLERANCE + 0.001);
    expect(out75.frameMs()).toBe(BASE_FRAME_MS);
  });
  it('a GPU-bound 30 fps (33 ms intervals only) stays at 60; slow intervals never lower T', () => {
    const t = new RefreshTally();
    feed(t, 150, 33.3);
    expect(t.frameMs()).toBe(BASE_FRAME_MS);
  });
  it('tolerance: just inside 1.1 x the 120 Hz period counts as 120, just outside falls to 90', () => {
    const inside = new RefreshTally();
    feed(inside, 100, HZ(120) * REFRESH_TOLERANCE - 0.001);
    expect(inside.frameMs()).toBeCloseTo(HZ(120), 9);
    const outside = new RefreshTally();
    feed(outside, 100, HZ(120) * REFRESH_TOLERANCE + 0.001);
    expect(outside.frameMs()).toBeCloseTo(HZ(90), 9);
  });
  it('share: exactly half the intervals at 120 Hz is enough, just under half is not', () => {
    const half = new RefreshTally();
    feed(half, 100, HZ(120));
    feed(half, 100, HZ(60));
    expect(half.frameMs()).toBeCloseTo(HZ(120), 9);
    const under = new RefreshTally();
    feed(under, 99, HZ(120));
    feed(under, 101, HZ(60));
    expect(under.frameMs()).toBe(BASE_FRAME_MS);
  });
  it('a 120 Hz display with some frames bunched at 60 Hz (missed vsyncs) is still 120', () => {
    const t = new RefreshTally();
    for (let i = 0; i < 100; i++) {
      feed(t, 3, HZ(120));
      feed(t, 2, HZ(60));
    }
    expect(t.frameMs()).toBeCloseTo(HZ(120), 9);
  });
  it('a 60 Hz display with a few short rAF intervals (jitter) stays at 60', () => {
    const t = new RefreshTally();
    for (let i = 0; i < 100; i++) {
      feed(t, 4, HZ(60));
      feed(t, 1, 8);
    }
    expect(t.frameMs()).toBe(BASE_FRAME_MS);
  });
  it('several candidates qualify: the highest refresh rate wins', () => {
    // 144 Hz intervals are also inside the 120 and 90 Hz tolerances.
    const t = new RefreshTally();
    feed(t, 60, HZ(144));
    feed(t, 40, HZ(120));
    expect(t.frameMs()).toBeCloseTo(HZ(144), 9);
  });
  it('ignores zero, non-finite and stall (> 1 s) intervals', () => {
    const t = new RefreshTally();
    feed(t, 10, HZ(120));
    t.push(0);
    t.push(Number.NaN);
    t.push(2.5);
    t.push(2.5);
    expect(t.frameMs()).toBeCloseTo(HZ(120), 9);
  });
  it('close() fixes T: later intervals change nothing (no judging after the warmup)', () => {
    const t = new RefreshTally();
    feed(t, 300, HZ(60));
    expect(t.close()).toBe(BASE_FRAME_MS);
    feed(t, 3000, HZ(144));
    expect(t.frameMs()).toBe(BASE_FRAME_MS);
    expect(t.close()).toBe(BASE_FRAME_MS);
  });
});

describe('thresholdsFor (C.2 + R1, R3)', () => {
  it('desktop 60 Hz: slow under 1000 / (T x 1.08) ~ 55.6 fps, up over (1000 / T) x 0.97 = 58.2', () => {
    const th = thresholdsFor('desktop', HZ(60));
    expect(th.down).toBeCloseTo(1000 / (HZ(60) * 1.08), 9);
    expect(th.down).toBeCloseTo(55.556, 3);
    expect(th.up).toBeCloseTo(58.2, 9);
    expect(th.settle).toBeCloseTo(1000 / HZ(60) / 1.08, 9);
  });
  it('desktop: up stays above the slow line at 60, 90, 120 and 144 Hz', () => {
    for (const hz of [60, 90, 120, 144]) {
      const th = thresholdsFor('desktop', HZ(hz));
      expect(th.up).toBeGreaterThan(th.down);
      expect(th.up).toBeLessThan(hz);
    }
  });
  it('desktop 120 Hz scales: slow under ~111 fps, up over 116.4', () => {
    const th = thresholdsFor('desktop', HZ(120));
    expect(th.down).toBeCloseTo(111.11, 2);
    expect(th.up).toBeCloseTo(116.4, 9);
  });
  it('mobile keeps its fixed fps (27 / 45) whatever T; the effect cap still comes from T = 60', () => {
    const th = thresholdsFor('mobile', HZ(60));
    expect(th).toMatchObject({ down: 27, up: 45 });
    expect(th.settle).toBeCloseTo(55.556, 3);
  });
});

describe('stepQuality: desktop slow line T x 1.08 (C.2)', () => {
  it('60 Hz: exactly at the line is not slow, just under it drops after the hold', () => {
    expect(run(ready(), T0, T0 + 30000, () => DESK.down).changes).toEqual([]);
    expect(run(ready(), T0, T0 + 3100, () => DESK.down - 0.01).changes).toEqual([[T0 + 3000, 1]]);
  });
  it('55.6 fps (just over the line) holds at 60 Hz; 55.5 drops', () => {
    expect(run(ready(), T0, T0 + 30000, () => 55.6).changes).toEqual([]);
    expect(run(ready(), T0, T0 + 3100, () => 55.5).changes).toEqual([[T0 + 3000, 1]]);
  });
  it('up: exactly (1000 / T) x 0.97 is not above it; just over goes up after 6 s', () => {
    const s = { ...ready(), stage: 1 };
    expect(run(s, T0, T0 + 19000, () => DESK.up).changes).toEqual([]);
    expect(run(s, T0, T0 + 6100, () => DESK.up + 0.01).changes).toEqual([[T0 + 6000, 0]]);
  });
  it('120 Hz (T set by a target event): 111 fps is slow, 112 is not; at 60 Hz 111 would be fine', () => {
    const at120 = stepQuality(ready(), { type: 'target', frameMs: HZ(120) }, FULL, 'desktop');
    expect(at120.frameMs).toBeCloseTo(HZ(120), 9);
    expect(run(at120, T0, T0 + 3100, () => 111).changes).toEqual([[T0 + 3000, 1]]);
    expect(run(at120, T0, T0 + 30000, () => 112).changes).toEqual([]);
    expect(run(ready(), T0, T0 + 30000, () => 111).changes).toEqual([]);
  });
  it('mobile ignores a target event: T stays 60', () => {
    const s = stepQuality(ready(), { type: 'target', frameMs: HZ(120) }, FULL, 'mobile');
    expect(s.frameMs).toBe(BASE_FRAME_MS);
  });
  it('mobile keeps its own line: 40 fps on a 60 Hz phone is not slow, 27 holds, 26.99 drops', () => {
    expect(run(ready(), T0, T0 + 30000, () => 40, FULL, 'mobile').changes).toEqual([]);
    expect(run(ready(), T0, T0 + 30000, () => 27, FULL, 'mobile').changes).toEqual([]);
    expect(run(ready(), T0, T0 + 2100, () => 26.99, FULL, 'mobile').changes).toEqual([[T0 + 2000, 1]]);
  });
});

describe('stepQuality: drop effect min(before x 1.1, (1000 / T) / 1.08) (C.3 + R3)', () => {
  /** Slow at stage 0 (`before`), then `after` at every lower stage. */
  const check = (before: number, after: number, tier: Tier = 'desktop') =>
    run(ready(), T0, T0 + 8000, (stage) => (stage === 0 ? before : after), FULL, tier).state;

  it('near the cap: 52 -> 55.6 is a success (just over the slow line), 55.5 is undone', () => {
    expect(check(52, 55.6)).toMatchObject({ stage: 1, floor: null });
    expect(check(52, 55.5)).toMatchObject({ stage: 0, floor: { stage: 0 } });
  });
  it('the cap is exactly the slow line: settle = down at 60 Hz', () => {
    expect(check(52, DESK.settle)).toMatchObject({ stage: 1, floor: null });
    expect(check(52, DESK.settle - 0.01).stage).toBe(0);
  });
  it('far from the cap the 10 % gain still rules: 30 -> 33.01 kept, 30 -> 32.99 undone', () => {
    expect(check(30, 33.01)).toMatchObject({ floor: null });
    expect(check(30, 33.01).stage).toBeGreaterThan(0);
    expect(check(30, 32.99)).toMatchObject({ stage: 0, floor: { stage: 0 } });
  });
  it('a 30 Hz capped desktop is undone and floored (T stays 60, nothing gained)', () => {
    const r = run(ready(), T0, T0 + 600000, () => 30);
    expect(r.changes.map((c) => c[1])).toEqual([1, 0]);
    expect(r.state).toMatchObject({ stage: 0, floor: { stage: 0, fps: 30 }, locks: [] });
  });
  it('mobile uses the same rule: 20 -> 22.01 kept, 20 -> 21.99 undone', () => {
    const slow = (after: number) =>
      run(ready(), T0, T0 + 8000, (stage) => (stage === 0 ? 20 : after), FULL, 'mobile').state;
    expect(slow(22.01)).toMatchObject({ floor: null });
    expect(slow(22.01).stage).toBeGreaterThan(0);
    expect(slow(21.99)).toMatchObject({ stage: 0, floor: { stage: 0 } });
  });
});

describe('renderPixels (R4)', () => {
  it('CSS width x height x min(device dpr, top dpr)^2', () => {
    expect(renderPixels(1470, 956, 2, 'desktop')).toBe(1470 * 956 * 2.25);
    expect(renderPixels(1470, 956, 1.5, 'desktop')).toBe(1470 * 956 * 2.25);
    expect(renderPixels(1470, 956, 3, 'desktop')).toBe(1470 * 956 * 2.25);
    expect(renderPixels(1920, 1080, 1, 'desktop')).toBe(1920 * 1080);
    expect(renderPixels(390, 844, 2, 'mobile')).toBe(390 * 844 * 2.25);
  });
  it('a missing or bad device dpr counts as 1', () => {
    expect(renderPixels(1000, 500, Number.NaN, 'desktop')).toBe(500000);
    expect(renderPixels(1000, 500, undefined, 'desktop')).toBe(500000);
  });
});

describe('stepQuality: dpr stage lock (C.4 + R4, R5)', () => {
  const P = 1_000_000;
  /** Slow (40) at stage 0, 60 below it: the 0 -> 1 drop is kept and stage 0 is locked. */
  const lockedAt0 = (pixels = P) => {
    const r = run(
      ready(),
      T0,
      T0 + 8000,
      (stage) => (stage === 0 ? 40 : 60),
      FULL,
      'desktop',
      false,
      () => pixels,
    );
    expect(r.state.stage).toBe(1);
    return r.state;
  };

  it('a kept slow drop from a dpr stage locks that stage with the pixels at the drop', () => {
    expect(lockedAt0().locks).toEqual([{ stage: 0, pixels: P }]);
  });
  it('a locked stage is never gone back to, by threshold or probe, for the session', () => {
    const r = run(
      lockedAt0(),
      T0 + 8000,
      T0 + 3600000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => P,
    );
    expect(r.changes).toEqual([]);
    expect(r.state.stage).toBe(1);
  });
  it('an undone drop locks nothing', () => {
    const r = run(
      ready(),
      T0,
      T0 + 60000,
      () => 30,
      FULL,
      'desktop',
      false,
      () => P,
    );
    expect(r.state.locks).toEqual([]);
  });
  it('a forced (?perf toggle) drop locks nothing', () => {
    const r = run(
      ready(),
      T0,
      T0 + 30000,
      () => 5,
      FULL,
      'desktop',
      true,
      () => P,
    );
    expect(r.state.stage).toBe(4);
    expect(r.state.locks).toEqual([]);
  });
  it('a geometry drop (same dpr, 2 -> 3) is not locked and comes back up', () => {
    const s = { ...ready(), stage: 2 };
    let r = run(
      s,
      T0,
      T0 + 8000,
      (stage) => (stage <= 2 ? 40 : 60),
      FULL,
      'desktop',
      false,
      () => P,
    );
    expect(r.state).toMatchObject({ stage: 3, locks: [] });
    r = run(
      r.state,
      T0 + 8000,
      T0 + 20000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => P,
    );
    expect(r.changes[0]?.[1]).toBe(2);
  });
  it('each kept dpr drop adds its own lock', () => {
    const fps = [40, 45, 60, 60, 60];
    const r = run(
      ready(),
      T0,
      T0 + 30000,
      (stage) => at(fps, stage),
      FULL,
      'desktop',
      false,
      () => P,
    );
    expect(r.state.stage).toBe(2);
    expect(r.state.locks).toEqual([
      { stage: 0, pixels: P },
      { stage: 1, pixels: P },
    ]);
  });
  it('unlock boundary: render pixels down exactly 25 % unlocks (then up after the hold); one pixel less of a shrink does not', () => {
    const shrunk = run(
      lockedAt0(),
      T0 + 8000,
      T0 + 30000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => P * 0.75,
    );
    expect(shrunk.state.locks).toEqual([]);
    // Up timers do not run while the stage above is locked: a full 6 s hold from the unlock.
    expect(shrunk.changes).toEqual([[T0 + 8000 + UP_HOLD_MS, 0]]);
    const almost = run(
      lockedAt0(),
      T0 + 8000,
      T0 + 600000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => P * 0.75 + 1,
    );
    expect(almost.state.locks).toHaveLength(1);
    expect(almost.state.stage).toBe(1);
  });
  it('a bigger window keeps the lock', () => {
    const r = run(
      lockedAt0(),
      T0 + 8000,
      T0 + 600000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => P * 2,
    );
    expect(r.state.stage).toBe(1);
  });
  it('fullscreen 1710x1112 -> a 1470x956 window (-26 %) unlocks; 1512x982 (-22 %) does not', () => {
    const full = renderPixels(1710, 1112, 2, 'desktop');
    const s = lockedAt0(full);
    expect(
      run(
        s,
        T0 + 8000,
        T0 + 30000,
        () => 60,
        FULL,
        'desktop',
        false,
        () => renderPixels(1470, 956, 2, 'desktop'),
      ).state.locks,
    ).toEqual([]);
    expect(
      run(
        s,
        T0 + 8000,
        T0 + 30000,
        () => 60,
        FULL,
        'desktop',
        false,
        () => renderPixels(1512, 982, 2, 'desktop'),
      ).state.locks,
    ).toHaveLength(1);
  });
  it('moved from a Retina screen (dpr 2) to a dpr 1 monitor: same formula, the lock comes off', () => {
    const s = lockedAt0(renderPixels(1470, 956, 2, 'desktop'));
    const same = run(
      s,
      T0 + 8000,
      T0 + 30000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => renderPixels(1470, 956, 1, 'desktop'),
    );
    expect(same.state.locks).toEqual([]);
    const big = run(
      s,
      T0 + 8000,
      T0 + 30000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => renderPixels(1920, 1080, 1, 'desktop'),
    );
    expect(big.state.locks).toEqual([]);
    // A dpr 1.5 screen of the same size renders the same pixels (top dpr 1.5): still locked.
    const mid = run(
      s,
      T0 + 8000,
      T0 + 30000,
      () => 60,
      FULL,
      'desktop',
      false,
      () => renderPixels(1470, 956, 1.5, 'desktop'),
    );
    expect(mid.state.locks).toHaveLength(1);
  });
  it('override (?perf toggle) clears the locks', () => {
    const s = stepQuality(lockedAt0(), { type: 'override', t: T0 + 8000 }, FULL, 'desktop');
    expect(s.locks).toEqual([]);
  });
});

describe('stepQuality: tab hidden and shown again (R5)', () => {
  it('hiding during a drop check counts the drop as kept: a desktop dpr drop is locked (QA #145)', () => {
    // Dropped 0 -> 1, the check still pending.
    let s = run(
      ready(),
      T0,
      T0 + 3100,
      () => 40,
      FULL,
      'desktop',
      false,
      () => 1e6,
    ).state;
    expect(s.dropCheck).not.toBeNull();
    s = stepQuality(s, { type: 'hidden', t: T0 + 3500 }, FULL, 'desktop');
    expect(s).toMatchObject({ dropCheck: null, belowSince: null, stage: 1, locks: [{ stage: 0, pixels: 1e6 }] });
    s = stepQuality(s, { type: 'visible', t: T0 + 20000 }, FULL, 'desktop');
    expect(s).toMatchObject({ dropCheck: null, belowSince: null });
    // Fast after the return: stays at 1 (locked); slow-looking at first: nothing undone.
    const r = run(
      s,
      T0 + 20000,
      T0 + 40000,
      (_, t) => (t < T0 + 22000 ? 10 : 60),
      FULL,
      'desktop',
      false,
      () => 1e6,
    );
    expect(r.state.locks).toEqual([{ stage: 0, pixels: 1e6 }]);
    expect(r.state.stage).toBe(1);
    expect(r.state.floor).toBeNull();
  });
  it('hiding during a drop check on mobile locks nothing (mobile has no locks)', () => {
    let s = run(
      ready(),
      T0,
      T0 + 2100,
      () => 20,
      FULL,
      'mobile',
      false,
      () => 1e6,
    ).state;
    expect(s.dropCheck).not.toBeNull();
    s = stepQuality(s, { type: 'hidden', t: T0 + 2500 }, FULL, 'mobile');
    expect(s).toMatchObject({ dropCheck: null, locks: [] });
  });
  it('hiding after a forced drop locks nothing, and a geometry drop is never locked', () => {
    let s = run(
      ready(),
      T0,
      T0 + 3100,
      () => 5,
      FULL,
      'desktop',
      true,
      () => 1e6,
    ).state;
    expect(s.stage).toBe(1);
    s = stepQuality(s, { type: 'hidden', t: T0 + 500 }, FULL, 'desktop');
    expect(s.locks).toEqual([]);
    let g = run(
      { ...ready(), stage: 2 },
      T0,
      T0 + 3100,
      () => 40,
      FULL,
      'desktop',
      false,
      () => 1e6,
    ).state;
    expect(g.stage).toBe(3);
    g = stepQuality(g, { type: 'hidden', t: T0 + 3500 }, FULL, 'desktop');
    expect(g.locks).toEqual([]);
  });
  it('slow frames right after the return do not drop (and so do not lock) a stage', () => {
    // 1.5 s of a 3 s hold before hiding.
    let s = run(
      ready(),
      T0,
      T0 + 1500,
      () => 40,
      FULL,
      'desktop',
      false,
      () => 1e6,
    ).state;
    s = stepQuality(s, { type: 'hidden', t: T0 + 1500 }, FULL, 'desktop');
    const back = T0 + 10000;
    s = stepQuality(s, { type: 'visible', t: back }, FULL, 'desktop');
    // Ignored for RESUME_IGNORE_MS, then 2.5 s more of slow frames (short of a fresh 3 s hold), then fine.
    const r = run(
      s,
      back,
      back + 60000,
      (_, t) => (t < back + RESUME_IGNORE_MS + 2500 ? 20 : 60),
      FULL,
      'desktop',
      false,
      () => 1e6,
    );
    expect(r.changes).toEqual([]);
    expect(r.state.locks).toEqual([]);
  });
  it('a tab return keeps T (no new judging)', () => {
    let s = stepQuality(ready(), { type: 'target', frameMs: HZ(120) }, FULL, 'desktop');
    s = stepQuality(s, { type: 'hidden', t: T0 }, FULL, 'desktop');
    s = stepQuality(s, { type: 'visible', t: T0 + 5000 }, FULL, 'desktop');
    expect(s.frameMs).toBeCloseTo(HZ(120), 9);
  });
});

describe('stepQuality: desktop judges slowness by slowFps (the 2T-clamped mean, QA #145)', () => {
  /** Samples with a mean (`fps`) and a clamped mean (`slowFps`). */
  function runSlow(start: QualityState, from: number, to: number, mean: number, slow: number, tier: Tier = 'desktop') {
    let state = start;
    const changes: [number, number][] = [];
    for (let t = from; t < to; t += SAMPLE_MS) {
      const next = stepQuality(state, { type: 'sample', t, fps: mean, slowFps: slow, pixels: 1e6 }, FULL, tier);
      if (next.stage !== state.stage) changes.push([t, next.stage]);
      state = next;
    }
    return { state, changes };
  }

  it('a low mean from one long frame is not slow when the clamped mean is on time', () => {
    expect(runSlow(ready(), T0, T0 + 30000, 45, 60).changes).toEqual([]);
  });
  it('a slow clamped mean drops after the 3 s hold, even when the mean looks fine', () => {
    expect(runSlow(ready(), T0, T0 + 3100, 60, 55.5).changes).toEqual([[T0 + 3000, 1]]);
  });
  it('the effect check also reads slowFps: a drop whose slowFps reaches the cap is kept and locked', () => {
    // slowFps 52 at stage 0; after the drop it is 60 while one hitch keeps the mean at 50.
    let state = ready();
    for (let t = T0; t < T0 + 8000; t += SAMPLE_MS) {
      const slow = state.stage === 0;
      state = stepQuality(
        state,
        { type: 'sample', t, fps: slow ? 52 : 50, slowFps: slow ? 52 : 60, pixels: 1e6 },
        FULL,
        'desktop',
      );
    }
    expect(state).toMatchObject({ stage: 1, floor: null, locks: [{ stage: 0, pixels: 1e6 }] });
  });
  it('mobile ignores slowFps and keeps the mean', () => {
    expect(runSlow(ready(), T0, T0 + 2100, 20, 60, 'mobile').changes).toEqual([[T0 + 2000, 1]]);
    expect(runSlow(ready(), T0, T0 + 30000, 40, 10, 'mobile').changes).toEqual([]);
  });
});

describe('stepQuality: mobile has no dpr locks (plan C.2, QA #145)', () => {
  it('a phone slowed for a few seconds comes back to the top once it runs at 60', () => {
    const r = run(
      ready(),
      T0,
      T0 + 600000,
      (_, t) => (t < T0 + 3000 ? 20 : 60),
      buildLadder('mobile', 3),
      'mobile',
      false,
      () => 1e6,
    );
    expect(r.changes.map((c) => c[1])).toEqual([1, 0]);
    expect(r.state).toMatchObject({ stage: 0, locks: [] });
  });
  it('a kept mobile drop records no lock', () => {
    const r = run(
      ready(),
      T0,
      T0 + 6000,
      (stage) => (stage === 0 ? 20 : 44),
      FULL,
      'mobile',
      false,
      () => 1e6,
    );
    expect(r.state.stage).toBe(1);
    expect(r.state.dropCheck).toBeNull();
    expect(r.state.locks).toEqual([]);
  });
});

describe('FpsMeter.clampedFps (desktop slowness, QA #145)', () => {
  const T = BASE_FRAME_MS / 1000;
  const CAP = DESKTOP_CLAMP * T;
  /** Pushes `short` 60 Hz and `long` 30 Hz intervals spread evenly (16.7 / 33.3 ms vsync quantization). */
  function quantized(short: number, long: number): FpsMeter {
    const m = new FpsMeter();
    const total = short + long;
    let placed = 0;
    for (let i = 0; i < total; i++) {
      const wantLong = Math.floor(((i + 1) * long) / total);
      if (wantLong > placed) {
        m.push(2 * T);
        placed += 1;
      } else m.push(T);
    }
    return m;
  }
  const slowLine = thresholdsFor('desktop', BASE_FRAME_MS).down;

  it('each interval is capped at 2T', () => {
    expect(DESKTOP_CLAMP).toBe(2);
  });
  it('is null when empty', () => {
    expect(new FpsMeter().clampedFps(2, CAP)).toBeNull();
  });
  it('a single 200, 500 or 1000 ms frame counts as one 2T frame: not slow', () => {
    for (const hitch of [0.2, 0.5, 1]) {
      const m = new FpsMeter();
      for (let i = 0; i < 100; i++) m.push(T);
      m.push(hitch);
      for (let i = 0; i < 20; i++) m.push(T);
      const fps = m.clampedFps(2, CAP);
      expect(fps).toBeGreaterThan(slowLine);
      expect(m.average(2)).toBeLessThan(slowLine);
    }
  });
  it('boundary: an interval of exactly 2T is kept as it is; 2T + 1 ms counts as 2T', () => {
    const exact = new FpsMeter();
    for (let i = 0; i < 60; i++) exact.push(CAP);
    expect(exact.clampedFps(2, CAP)).toBeCloseTo(30, 6);
    expect(exact.clampedFps(2, CAP)).toBeCloseTo(exact.average(2) ?? 0, 6);
    const over = new FpsMeter();
    for (let i = 0; i < 60; i++) over.push(CAP + 0.001);
    expect(over.clampedFps(2, CAP)).toBeCloseTo(30, 6);
    expect(over.average(2)).toBeLessThan(29.2);
  });
  it('steady frames give their rate: 54 fps is slow, 56.1 is not', () => {
    const rate = (fps: number) => {
      const m = new FpsMeter();
      for (let i = 0; i < 200; i++) m.push(1 / fps);
      return m.clampedFps(2, CAP) ?? 0;
    };
    expect(rate(54)).toBeCloseTo(54, 6);
    expect(rate(54)).toBeLessThan(slowLine);
    expect(rate(56.1)).toBeGreaterThan(slowLine);
  });
  it('vsync quantization: 33 ms frames all count; the slow line is at 8 % (60 / 1.08), checked at 7.8 % and 8.2 %', () => {
    // 500 frames (within the meter's 512) in a window long enough to take them all.
    expect(quantized(461, 39).clampedFps(100, CAP)).toBeGreaterThan(slowLine);
    expect(quantized(459, 41).clampedFps(100, CAP)).toBeLessThan(slowLine);
    expect(quantized(459, 41).clampedFps(100, CAP)).toBeCloseTo(60 / 1.082, 6);
  });
  it('10, 20, 30 and 45 % of 33 ms frames read as slow (a median or a 10 % trim would not)', () => {
    for (const pct of [10, 20, 30, 45]) {
      expect(quantized(100 - pct, pct).clampedFps(100, CAP)).toBeLessThan(slowLine);
    }
  });
});

describe('stepQuality: desktop drop effect with clamped slowFps (QA #145)', () => {
  /** Stage 0 slow; lower stages at `after` (mean) / `afterSlow` (clamped). Below 30 fps the clamp reads 30. */
  function effect(before: number, beforeSlow: number, after: number, afterSlow: number) {
    let state = ready();
    for (let t = T0; t < T0 + 7000; t += SAMPLE_MS) {
      const top = state.stage === 0;
      state = stepQuality(
        state,
        { type: 'sample', t, fps: top ? before : after, slowFps: top ? beforeSlow : afterSlow, pixels: 1e6 },
        FULL,
        'desktop',
      );
    }
    return state;
  }
  it('under 30 fps (clamped to 30 both ways) the mean gain still counts: 20 -> 28 kept, 20 -> 21.9 undone', () => {
    expect(effect(20, 30, 28, 30)).toMatchObject({ floor: null });
    expect(effect(20, 30, 28, 30).stage).toBeGreaterThan(0);
    expect(effect(20, 30, 21.9, 30)).toMatchObject({ stage: 0, floor: { stage: 0 } });
  });
  it('near the cap the clamped rate reaching the slow line counts even if a hitch pulls the mean down', () => {
    expect(effect(52, 52, 48, 55.6)).toMatchObject({ stage: 1, floor: null });
    expect(effect(52, 52, 48, 55.5)).toMatchObject({ stage: 0, floor: { stage: 0 } });
  });
});

describe('RefreshTally.found / reset: re-judging T after a display change (#146)', () => {
  it('found() is null while nothing qualifies (a GPU-bound 33 ms stream never names a rate)', () => {
    const t = new RefreshTally();
    expect(t.found()).toBeNull();
    feed(t, 150, 33.3);
    expect(t.found()).toBeNull();
  });
  it('found() names 60 Hz when the intervals sit there, and the higher candidates otherwise', () => {
    const t60 = new RefreshTally();
    feed(t60, 200, HZ(60));
    expect(t60.found()).toBe(BASE_FRAME_MS);
    const t120 = new RefreshTally();
    feed(t120, 200, HZ(120));
    expect(t120.found()).toBeCloseTo(HZ(120), 9);
  });
  it('found() 60 Hz share: exactly half near 60 is enough, just under is not', () => {
    const half = new RefreshTally();
    feed(half, 100, HZ(60));
    feed(half, 100, 33.3);
    expect(half.found()).toBe(BASE_FRAME_MS);
    const under = new RefreshTally();
    feed(under, 99, HZ(60));
    feed(under, 101, 33.3);
    expect(under.found()).toBeNull();
  });
  it('found() 60 Hz tolerance: 1.1 x the period is in, just over is not', () => {
    const inside = new RefreshTally();
    feed(inside, 100, HZ(60) * REFRESH_TOLERANCE - 0.001);
    expect(inside.found()).toBe(BASE_FRAME_MS);
    const outside = new RefreshTally();
    feed(outside, 100, HZ(60) * REFRESH_TOLERANCE + 0.001);
    expect(outside.found()).toBeNull();
  });
  it('found(min) needs that many intervals', () => {
    const t = new RefreshTally();
    feed(t, 29, HZ(60));
    expect(t.found(30)).toBeNull();
    feed(t, 1, HZ(60));
    expect(t.found(30)).toBe(BASE_FRAME_MS);
  });
  it('reset() forgets everything, including a close()', () => {
    const t = new RefreshTally();
    feed(t, 100, HZ(120));
    t.close();
    t.reset();
    feed(t, 100, HZ(60));
    expect(t.frameMs()).toBe(BASE_FRAME_MS);
    expect(t.found()).toBe(BASE_FRAME_MS);
  });
});

describe('stepQuality target re-judge (#146)', () => {
  const at120 = (): QualityState => ({
    ...stepQuality(initialQuality(0, 0), { type: 'target', frameMs: HZ(120) }, FULL, 'desktop'),
    locks: [{ stage: 0, pixels: 1000 }],
    floor: { stage: 3, fps: 50 },
  });
  it('a changed T from a re-judge releases the locks and the floor the old T caused; post stays', () => {
    const s = { ...at120(), post: 1 };
    const n = stepQuality(s, { type: 'target', frameMs: BASE_FRAME_MS, redetect: true }, FULL, 'desktop');
    expect(n.frameMs).toBe(BASE_FRAME_MS);
    expect(n.locks).toEqual([]);
    expect(n.floor).toBeNull();
    expect(n.post).toBe(1);
  });
  it('the same T from a re-judge changes nothing', () => {
    const s = at120();
    expect(stepQuality(s, { type: 'target', frameMs: HZ(120), redetect: true }, FULL, 'desktop')).toEqual(s);
  });
  it('mobile ignores a re-judge', () => {
    const s = initialQuality(0, 0);
    expect(stepQuality(s, { type: 'target', frameMs: HZ(120), redetect: true }, FULL, 'mobile')).toEqual(s);
  });
});
