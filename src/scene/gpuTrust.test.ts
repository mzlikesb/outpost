import { describe, expect, it } from 'vitest';
import {
  GPU_OVER_INTERVAL,
  GPU_READING_STALE_MS,
  GPU_WARN_STREAK,
  initialGpuTrust,
  stepGpuTrust,
  type GpuTrustSample,
  type GpuTrustState,
} from './gpuTrust';

// 011 D + tasks R6: the `?perf` HUD warns that the GPU timer is off when "reading..." lasts over 3 s,
// or the GPU ms/frame is over 1.5x the frame interval. Both are judged once per HUD refresh (0.5 s,
// both numbers are that refresh's averages); the warning turns on after 2 hits in a row and off after
// 2 misses in a row.

const T0 = 10_000;
const FRAME = 16.7;

/** One HUD refresh. `gpuMs` null: the timer gave no reading this refresh ("reading..."). */
const at = (now: number, gpuMs: number | null, frameMs = FRAME, supported = true): GpuTrustSample => ({
  now,
  supported,
  gpuMs,
  frameMs,
});

function feed(s: GpuTrustState, samples: GpuTrustSample[]): GpuTrustState {
  return samples.reduce(stepGpuTrust, s);
}

describe('gpuTrust constants', () => {
  it('match the plan', () => {
    expect(GPU_READING_STALE_MS).toBe(3000);
    expect(GPU_OVER_INTERVAL).toBe(1.5);
    expect(GPU_WARN_STREAK).toBe(2);
  });
});

describe('initialGpuTrust', () => {
  it('starts without a warning', () => {
    expect(initialGpuTrust(T0).warn).toBe(false);
  });
});

describe('"reading..." over 3 s', () => {
  // Refreshes every 500 ms with no reading at all since the HUD started at T0.
  it('3000 ms of "reading..." is not yet over: no hit at exactly 3 s', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 2500, null), at(T0 + 3000, null)]);
    expect(s.warn).toBe(false);
  });

  it('two refreshes just past 3 s turn it on', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 3001, null), at(T0 + 3501, null)]);
    expect(s.warn).toBe(true);
  });

  it('one refresh past 3 s is not enough (needs 2 in a row)', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 2999, null), at(T0 + 3001, null)]);
    expect(s.warn).toBe(false);
  });

  it('counts from the last reading, not from the start', () => {
    // A reading at T0 + 2000 restarts the clock: 2000 + 3000 = 5000 is the edge.
    let s = feed(initialGpuTrust(T0), [at(T0 + 2000, 10)]);
    s = feed(s, [at(T0 + 4500, null), at(T0 + 5000, null)]);
    expect(s.warn).toBe(false);
    s = feed(s, [at(T0 + 5001, null), at(T0 + 5501, null)]);
    expect(s.warn).toBe(true);
  });

  it('an unsupported timer never warns (no "reading...", the HUD says there is no timer)', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 4000, null, FRAME, false), at(T0 + 4500, null, FRAME, false)]);
    expect(s.warn).toBe(false);
  });
});

describe('GPU ms over 1.5x the frame interval', () => {
  it('exactly 1.5x is not over', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 30, 20), at(T0 + 1000, 30, 20)]);
    expect(s.warn).toBe(false);
  });

  it('just over 1.5x twice in a row turns it on', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 30.01, 20), at(T0 + 1000, 30.01, 20)]);
    expect(s.warn).toBe(true);
  });

  it('just under 1.5x stays off', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 29.99, 20), at(T0 + 1000, 29.99, 20)]);
    expect(s.warn).toBe(false);
  });

  it('a GPU ms below the interval (a normal reading) is fine', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 12, FRAME), at(T0 + 1000, 14, FRAME)]);
    expect(s.warn).toBe(false);
  });

  it('the #134 headless case (525 ms at 54 fps) warns', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 525, 18.5), at(T0 + 1000, 525, 18.5)]);
    expect(s.warn).toBe(true);
  });

  it('hit, miss, hit does not turn it on (the streak resets)', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 40, 20), at(T0 + 1000, 10, 20), at(T0 + 1500, 40, 20)]);
    expect(s.warn).toBe(false);
  });
});

describe('turning off', () => {
  const on = () => feed(initialGpuTrust(T0), [at(T0 + 500, 40, 20), at(T0 + 1000, 40, 20)]);

  it('one good refresh keeps it on', () => {
    const s = feed(on(), [at(T0 + 1500, 10, 20)]);
    expect(s.warn).toBe(true);
  });

  it('two good refreshes in a row turn it off', () => {
    const s = feed(on(), [at(T0 + 1500, 10, 20), at(T0 + 2000, 10, 20)]);
    expect(s.warn).toBe(false);
  });

  it('good, bad, good keeps it on (the miss streak resets)', () => {
    const s = feed(on(), [at(T0 + 1500, 10, 20), at(T0 + 2000, 40, 20), at(T0 + 2500, 10, 20)]);
    expect(s.warn).toBe(true);
  });

  it('a "reading..." refresh under 3 s after a reading counts as good', () => {
    // On after the over-1.5x rule; then a fresh reading at 1500 and a "reading..." at 2000.
    const s = feed(on(), [at(T0 + 1500, 10, 20), at(T0 + 2000, null, 20)]);
    expect(s.warn).toBe(false);
  });

  it('the stale rule and the ratio rule share one streak', () => {
    // Stale hit (no reading for over 3 s) then a ratio hit: two hits in a row.
    const s = feed(initialGpuTrust(T0), [at(T0 + 3200, null, 20), at(T0 + 3700, 45, 20)]);
    expect(s.warn).toBe(true);
  });
});

describe('purity', () => {
  it('does not change the state it is given', () => {
    const s0 = initialGpuTrust(T0);
    const copy = { ...s0 };
    stepGpuTrust(s0, at(T0 + 500, 40, 20));
    expect(s0).toEqual(copy);
  });
});
