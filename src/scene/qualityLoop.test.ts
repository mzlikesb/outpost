import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BASE_FRAME_MS,
  DESKTOP_DOWN_HOLD_MS,
  FpsMeter,
  POST_FULL,
  POST_NO_AO,
  POST_OFF,
  RefreshTally,
  SAMPLE_MS,
  UP_HOLD_MS,
  WARMUP_MS,
  type QualityState,
} from './quality';
import { FORCED_FPS, createQualityLoop } from './qualityLoop';
import { resetQualityStoreForTest, useQuality } from './qualityStore';

beforeEach(() => resetQualityStoreForTest());
afterEach(() => {
  vi.unstubAllGlobals();
  resetQualityStoreForTest();
});

function setup(opts: { hidden?: boolean; started?: number | null } = {}) {
  const meter = new FpsMeter();
  const env = { t: 0, hidden: opts.hidden ?? false, started: opts.started === undefined ? 0 : opts.started };
  const loop = createQualityLoop({
    meter,
    startedAt: () => env.started,
    isHidden: () => env.hidden,
    now: () => env.t,
  });
  /** Feeds `fps` frames and ticks every SAMPLE_MS until `until`. */
  const runTo = (until: number, fps: number) => {
    while (env.t < until) {
      for (let i = 0; i < fps * (SAMPLE_MS / 1000); i++) meter.push(1 / fps);
      env.t += SAMPLE_MS;
      loop.tick();
    }
  };
  return { meter, env, loop, runTo };
}

describe('createQualityLoop', () => {
  it('does nothing before the load finished', () => {
    const { runTo } = setup({ started: null });
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 5000, 10);
    expect(useQuality.getState().stage).toBe(0);
  });

  it('starts measuring on the first tick after load: warmup, then a slow device drops a stage', () => {
    const { runTo } = setup();
    runTo(WARMUP_MS - SAMPLE_MS, 10);
    expect(useQuality.getState().stage).toBe(0);
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 2 * SAMPLE_MS, 10);
    expect(useQuality.getState().stage).toBeGreaterThan(0);
  });

  it('a composer session (post axis open at load) drops N8AO before any stage (008 R3)', () => {
    useQuality.getState().setPost(POST_FULL);
    const { runTo } = setup();
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 2 * SAMPLE_MS, 10);
    expect(useQuality.getState()).toMatchObject({ stage: 0, post: POST_NO_AO });
  });

  it('the composer failing later (store post set to off) is taken up by the loop and stays', () => {
    useQuality.getState().setPost(POST_FULL);
    const { runTo } = setup();
    runTo(WARMUP_MS, 60);
    useQuality.getState().setPost(POST_OFF);
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 3000, 10);
    expect(useQuality.getState().post).toBe(POST_OFF);
    expect(useQuality.getState().stage).toBeGreaterThan(0);
  });

  it('a tab already hidden at the start never drops, and shows up again with a fresh warmup', () => {
    const { env, loop, runTo } = setup({ hidden: true });
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 5000, 10);
    expect(useQuality.getState().stage).toBe(0);
    env.hidden = false;
    loop.onVisibility();
    runTo(env.t + 1500, 10);
    expect(useQuality.getState().stage).toBe(0);
  });

  it('hiding the tab clears the meter', () => {
    const { env, meter, loop } = setup();
    meter.push(1 / 60);
    env.hidden = true;
    loop.onVisibility();
    expect(meter.average(2)).toBeNull();
  });

  it('the forced toggle feeds FORCED_FPS and lowers the stage; releasing it restores nothing by itself', () => {
    const { runTo } = setup();
    runTo(WARMUP_MS, 60);
    useQuality.getState().setForceLow(true);
    expect(FORCED_FPS).toBeLessThan(27);
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 3000, 60);
    expect(useQuality.getState().stage).toBeGreaterThan(0);
  });

  it('a ladder rebuilt for a new dpr is the one the loop steps on', () => {
    const { runTo } = setup();
    runTo(WARMUP_MS, 60);
    useQuality.getState().setDeviceDpr(1);
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 3000, 10);
    expect(useQuality.getState().stage).toBeGreaterThan(0);
    expect(useQuality.getState().dpr).toBe(1);
  });

  it('sub-1-fps frames still drop a stage', () => {
    const { env, meter, loop } = setup();
    env.t = 0;
    loop.tick(); // init at t0
    let deepest = 0;
    for (let t = SAMPLE_MS; t < WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 6000; t += SAMPLE_MS) {
      env.t = t;
      if (t % 2000 === 0) meter.push(2.5);
      loop.tick();
      deepest = Math.max(deepest, useQuality.getState().stage);
    }
    // The drop is checked later (a drop that buys nothing is undone), but it is tried.
    expect(deepest).toBeGreaterThan(0);
  });

  it('a drop that speeds sub-1-fps frames up (2.5 s -> 1.25 s) is kept, not undone and floored', () => {
    const { env, meter, loop } = setup();
    env.t = 0;
    loop.tick();
    let next = 0;
    for (let t = SAMPLE_MS; t < WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 30000; t += SAMPLE_MS) {
      env.t = t;
      // Codex's case (#93): any lower stage speeds the frames from 2.5 s to 1.25 s, both over 1 s.
      const frame = useQuality.getState().stage === 0 ? 2.5 : 1.25;
      if (t >= next) {
        meter.push(frame);
        next = t + frame * 1000;
      }
      loop.tick();
    }
    expect(useQuality.getState().stage).toBeGreaterThan(0);
  });
});

describe('createQualityLoop, ?perf hooks', () => {
  function perfSetup(paused: { on: boolean }) {
    const meter = new FpsMeter();
    const env = { t: 0 };
    const decisions: string[] = [];
    const states: number[] = [];
    const loop = createQualityLoop({
      meter,
      startedAt: () => 0,
      isHidden: () => false,
      now: () => env.t,
      paused: () => paused.on,
      observe: { onState: (s) => states.push(s.stage), onDecision: (d) => decisions.push(d.text) },
    });
    const runTo = (until: number, fps: number) => {
      while (env.t < until) {
        for (let i = 0; i < fps * (SAMPLE_MS / 1000); i++) meter.push(1 / fps);
        env.t += SAMPLE_MS;
        loop.tick();
      }
    };
    return { runTo, decisions, states };
  }

  it('reports a decision with its reason to the observer', () => {
    const { runTo, decisions } = perfSetup({ on: false });
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 2 * SAMPLE_MS, 10);
    // dpr 1 in the test env: stages 0, 3, 4. T is decided (and logged) once the warmup ends.
    // 100 ms frames count as 2T (33 ms) in the clamped rate; the mean is shown beside it.
    expect(decisions).toEqual(['target T 16.7 ms (60 Hz)', 'drop 0→3 fps 30<55.6 (mean 10)']);
  });

  it('a paused ladder samples nothing and decides nothing, then starts clean', () => {
    const paused = { on: true };
    const { runTo, decisions } = perfSetup(paused);
    runTo(WARMUP_MS + 3 * DESKTOP_DOWN_HOLD_MS, 10);
    expect(decisions).toEqual([]);
    expect(useQuality.getState().stage).toBe(0);
    expect(useQuality.getState().post).toBe(POST_OFF);
    paused.on = false;
    // The hold counts from the resume: one sample after it is not enough to drop.
    runTo(WARMUP_MS + 3 * DESKTOP_DOWN_HOLD_MS + SAMPLE_MS, 10);
    expect(decisions.filter((d) => !d.startsWith('target'))).toEqual([]);
  });

  it('without the hooks the loop is as before (no observer, never paused)', () => {
    const { runTo } = setup();
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 2 * SAMPLE_MS, 10);
    expect(useQuality.getState().stage + useQuality.getState().post).toBeGreaterThan(0);
  });
});

describe('createQualityLoop, frame-time target and locks (011 C)', () => {
  /** A loop with a refresh tally and a render-pixel source; frames go to both meter and tally. */
  function tSetup() {
    const meter = new FpsMeter();
    const tally = new RefreshTally();
    const env = { t: 0, hidden: false, pixels: 1_000_000 };
    let state: QualityState | null = null;
    const decisions: string[] = [];
    const loop = createQualityLoop({
      meter,
      tally,
      pixels: () => env.pixels,
      startedAt: () => 0,
      isHidden: () => env.hidden,
      now: () => env.t,
      observe: {
        onState: (s) => {
          state = s;
        },
        onDecision: (d) => decisions.push(d.text),
      },
    });
    /** `fps` may depend on the store's current stage. */
    const runTo = (until: number, fps: number | ((stage: number) => number)) => {
      while (env.t < until) {
        const f = typeof fps === 'number' ? fps : fps(useQuality.getState().stage);
        for (let i = 0; i < f * (SAMPLE_MS / 1000); i++) {
          meter.push(1 / f);
          tally.push(1 / f);
        }
        env.t += SAMPLE_MS;
        loop.tick();
      }
    };
    return { env, loop, runTo, decisions, state: () => state };
  }

  it('desktop: T comes from the warmup frames; at 120 Hz a steady 60 fps is slow', () => {
    const { runTo, state, decisions } = tSetup();
    runTo(WARMUP_MS, 120);
    expect(state()?.frameMs).toBeCloseTo(1000 / 120, 6);
    expect(decisions[0]).toBe('target T 8.3 ms (120 Hz)');
    // The 2 s window's clamped mean turns to the 60 fps side partway into it, then the 3 s hold.
    runTo(WARMUP_MS + DESKTOP_DOWN_HOLD_MS + 3000, 60);
    expect(useQuality.getState().stage).toBeGreaterThan(0);
  });

  it('desktop at 60 Hz: a steady 60 fps is fine', () => {
    const { runTo, state } = tSetup();
    runTo(WARMUP_MS + 30000, 60);
    expect(state()?.frameMs).toBe(BASE_FRAME_MS);
    expect(useQuality.getState().stage).toBe(0);
  });

  it('T is judged once, at the end of the warmup: faster frames later and a tab return change nothing', () => {
    const { env, loop, runTo, state, decisions } = tSetup();
    runTo(WARMUP_MS, 60);
    runTo(WARMUP_MS + 20000, 144);
    expect(state()?.frameMs).toBe(BASE_FRAME_MS);
    env.hidden = true;
    loop.onVisibility();
    env.hidden = false;
    loop.onVisibility();
    runTo(WARMUP_MS + 40000, 144);
    expect(state()?.frameMs).toBe(BASE_FRAME_MS);
    expect(decisions.filter((d) => d.startsWith('target'))).toHaveLength(1);
  });

  it('mobile: T stays 60 even on 120 Hz frames', () => {
    vi.stubGlobal('window', {
      innerWidth: 390,
      innerHeight: 844,
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }),
    });
    resetQualityStoreForTest();
    expect(useQuality.getState().tier).toBe('mobile');
    const { runTo, state } = tSetup();
    runTo(WARMUP_MS + 5000, 120);
    expect(state()?.frameMs).toBe(BASE_FRAME_MS);
    // Mobile line is still 27 fps: 40 is fine.
    runTo(WARMUP_MS + 30000, 40);
    expect(useQuality.getState().stage).toBe(0);
  });

  it('a slow-dropped dpr stage stays locked until the render pixels shrink 25 %', () => {
    useQuality.getState().setDeviceDpr(2); // ladder 1.5 / 1.25 / 1
    const { env, runTo, state, decisions } = tSetup();
    runTo(WARMUP_MS, 60);
    runTo(WARMUP_MS + 15000, (stage) => (stage === 0 ? 40 : 60));
    expect(useQuality.getState().stage).toBe(1);
    expect(state()?.locks).toEqual([{ stage: 0, pixels: 1_000_000 }]);
    runTo(WARMUP_MS + 120000, (stage) => (stage === 0 ? 40 : 60));
    expect(useQuality.getState().stage).toBe(1);
    env.pixels = 750_000;
    runTo(WARMUP_MS + 120000 + UP_HOLD_MS + 2 * SAMPLE_MS, 60);
    expect(state()?.locks).toEqual([]);
    expect(useQuality.getState().stage).toBe(0);
    expect(decisions.some((d) => d.startsWith('unlock stage 0'))).toBe(true);
  });
});

describe('createQualityLoop, one-off hitches and sustained slowness on desktop (QA #145)', () => {
  /** 60 fps frames (dpr 2 ladder) with one hitch of `hitchMs` at 20 s; frames pushed in real order. */
  function hitchRun(hitchMs: number | null, frameMs: number | ((stage: number) => number) = 1000 / 60, until = 120000) {
    useQuality.getState().setDeviceDpr(2);
    const meter = new FpsMeter();
    const tally = new RefreshTally();
    let state: QualityState | null = null;
    let clock = 0;
    const loop = createQualityLoop({
      meter,
      tally,
      pixels: () => 1_000_000,
      startedAt: () => 0,
      isHidden: () => false,
      now: () => clock,
      observe: {
        onState: (s) => {
          state = s;
        },
        onDecision: () => {},
      },
    });
    let next = SAMPLE_MS;
    let hitched = false;
    let maxStage = 0;
    while (clock < until) {
      let dt = typeof frameMs === 'number' ? frameMs : frameMs(useQuality.getState().stage);
      if (hitchMs !== null && !hitched && clock + dt >= 20000) {
        dt = hitchMs;
        hitched = true;
      }
      clock += dt;
      meter.push(dt / 1000);
      tally.push(dt / 1000);
      while (clock >= next) {
        const save = clock;
        clock = next;
        loop.tick();
        maxStage = Math.max(maxStage, useQuality.getState().stage);
        clock = save;
        next += SAMPLE_MS;
      }
    }
    const result = { stage: useQuality.getState().stage, locks: (state as QualityState | null)?.locks ?? [] };
    return Object.defineProperty(result, 'maxStage', { value: maxStage, enumerable: false }) as typeof result & {
      readonly maxStage: number;
    };
  }

  it.each([200, 300, 500, 1000])('a single %d ms hitch at 60 fps drops nothing and locks nothing', (ms) => {
    expect(hitchRun(ms)).toEqual({ stage: 0, locks: [] });
  });
  it('sustained 55.4 fps (just under 1000 / (T x 1.08)) drops and locks; 55.7 fps holds', () => {
    // Stage 0 runs at 55.4 fps; one stage down reaches 60 (the drop helps, so it is kept and locked).
    const slow = hitchRun(null, (stage) => (stage === 0 ? 1000 / 55.4 : 1000 / 60), 30000);
    expect(slow.stage).toBeGreaterThan(0);
    expect(slow.locks.map((l) => l.stage)).toContain(0);
    expect(hitchRun(null, 1000 / 55.7, 60000)).toEqual({ stage: 0, locks: [] });
  });

  /** 16.7 / 33.3 ms frames only (vsync quantization), `pct` % at 33 ms spread evenly. */
  const quantizedFrames = (pct: number) => {
    let i = 0;
    return () => {
      i += 1;
      return Math.floor((i * pct) / 100) > Math.floor(((i - 1) * pct) / 100) ? 1000 / 30 : 1000 / 60;
    };
  };
  it.each([8, 10, 20, 30, 45])('vsync-quantized frames with %d percent at 33 ms drop a stage', (pct) => {
    // The drop is tried (then undone and floored: the frames stay quantized whatever the stage).
    expect(hitchRun(null, quantizedFrames(pct), 30000).maxStage).toBeGreaterThan(0);
  });
  it('vsync-quantized frames with 7 % at 33 ms (~56.1 fps) hold', () => {
    expect(hitchRun(null, quantizedFrames(7), 60000)).toEqual({ stage: 0, locks: [] });
  });
  it.each([5, 10, 14])('%d hitches of 200 ms, 150 ms apart, drop nothing', (k) => {
    const at = Array.from({ length: k }, (_, j) => 20000 + j * 150);
    let clock = 0;
    const r = hitchRun(null, () => {
      const hit = at.some((a) => clock < a && clock + 1000 / 60 >= a);
      const d = hit ? 200 : 1000 / 60;
      clock += d;
      return d;
    });
    expect(r).toEqual({ stage: 0, locks: [] });
  });
});

describe('createQualityLoop, T re-judged when the display changes (#146)', () => {
  function rSetup(tier: 'desktop' | 'mobile' = 'desktop') {
    if (tier === 'mobile') {
      vi.stubGlobal('window', {
        innerWidth: 390,
        innerHeight: 844,
        devicePixelRatio: 2,
        matchMedia: (q: string) => ({ matches: q.includes('pointer: coarse') }),
      });
      resetQualityStoreForTest();
    }
    const meter = new FpsMeter();
    const tally = new RefreshTally();
    const env = { t: 0, key: 'a' };
    let state: QualityState | null = null;
    const decisions: string[] = [];
    const loop = createQualityLoop({
      meter,
      tally,
      displayKey: () => env.key,
      startedAt: () => 0,
      isHidden: () => false,
      now: () => env.t,
      observe: {
        onState: (s) => {
          state = s;
        },
        onDecision: (d) => decisions.push(d.text),
      },
    });
    const runTo = (until: number, ms: number) => {
      while (env.t < until) {
        for (let i = 0; i < SAMPLE_MS / ms; i++) {
          meter.push(ms / 1000);
          tally.push(ms / 1000);
        }
        env.t += SAMPLE_MS;
        loop.tick();
      }
    };
    return { env, runTo, state: () => state, decisions };
  }
  const frameMs = (s: QualityState | null) => s?.frameMs;

  it('120 Hz window moved to a 60 Hz monitor: T follows down and the 60 fps is no longer slow', () => {
    const { env, runTo, state } = rSetup();
    runTo(WARMUP_MS, 1000 / 120);
    expect(frameMs(state())).toBeCloseTo(1000 / 120, 6);
    const postBefore = useQuality.getState().post;
    env.key = 'b';
    runTo(env.t + WARMUP_MS + SAMPLE_MS * 2, 1000 / 60);
    expect(frameMs(state())).toBe(BASE_FRAME_MS);
    runTo(env.t + 30000, 1000 / 60);
    expect(useQuality.getState().stage).toBe(0);
    expect(useQuality.getState().post).toBe(postBefore);
  });

  it('no decision runs while the new display is being measured', () => {
    const { env, runTo, state } = rSetup();
    runTo(WARMUP_MS, 1000 / 120);
    env.key = 'b';
    runTo(env.t + WARMUP_MS - SAMPLE_MS * 2, 1000 / 60);
    expect(frameMs(state())).toBeCloseTo(1000 / 120, 6);
    expect(useQuality.getState().stage).toBe(0);
  });

  it('60 Hz window moved to a 120 Hz monitor: T goes up', () => {
    const { env, runTo, state } = rSetup();
    runTo(WARMUP_MS, 1000 / 60);
    env.key = 'b';
    runTo(env.t + WARMUP_MS + SAMPLE_MS * 2, 1000 / 120);
    expect(frameMs(state())).toBeCloseTo(1000 / 120, 6);
  });

  it('an 85 Hz monitor is judged 85, not 90', () => {
    const { env, runTo, state } = rSetup();
    runTo(WARMUP_MS, 1000 / 60);
    env.key = 'b';
    runTo(env.t + WARMUP_MS + SAMPLE_MS * 2, 1000 / 85);
    expect(frameMs(state())).toBeCloseTo(1000 / 85, 6);
  });

  it('GPU saturation after a display change (33 ms frames only) does not lower T', () => {
    const { env, runTo, state } = rSetup();
    runTo(WARMUP_MS, 1000 / 120);
    env.key = 'b';
    runTo(env.t + WARMUP_MS * 3, 33);
    expect(frameMs(state())).toBeCloseTo(1000 / 120, 6);
  });

  it('no display change: faster frames later still change nothing', () => {
    const { runTo, state } = rSetup();
    runTo(WARMUP_MS, 1000 / 60);
    runTo(WARMUP_MS + 20000, 1000 / 144);
    expect(frameMs(state())).toBe(BASE_FRAME_MS);
  });

  it('mobile keeps T = 60 whatever the display does', () => {
    const { env, runTo, state } = rSetup('mobile');
    runTo(WARMUP_MS, 1000 / 120);
    env.key = 'b';
    runTo(env.t + WARMUP_MS * 2, 1000 / 120);
    expect(frameMs(state())).toBe(BASE_FRAME_MS);
  });
});
