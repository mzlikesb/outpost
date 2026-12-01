import { describe, expect, it } from 'vitest';
import {
  GPU_OVER_INTERVAL,
  GPU_READING_STALE_MS,
  GPU_TRUST_GAP_MS,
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

/** HUD refreshes every 500 ms from `from` to `to`, both included. */
function every(from: number, to: number, gpuMs: number | null, frameMs = FRAME): GpuTrustSample[] {
  const out: GpuTrustSample[] = [];
  for (let t = from; t <= to; t += 500) out.push(at(t, gpuMs, frameMs));
  return out;
}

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
    // Refreshes every 500 ms. A reading at T0 + 2000 restarts the clock: 2000 + 3000 = 5000 is the edge.
    let s = feed(initialGpuTrust(T0), [
      at(T0 + 500, null),
      at(T0 + 1000, null),
      at(T0 + 1500, null),
      at(T0 + 2000, 10),
    ]);
    s = feed(s, every(T0 + 2500, T0 + 5000, null));
    expect(s.warn).toBe(false);
    s = feed(s, [at(T0 + 5500, null)]);
    expect(s.warn).toBe(false);
    s = feed(s, [at(T0 + 6000, null)]);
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

  // QA 질문 1: a "reading..." refresh within 3 s of the last reading is neutral. It neither counts
  // as good nor breaks a streak, so a timer that gives a wrong value every other refresh still warns.
  it('a "reading..." refresh under 3 s after a reading is neutral: the warning stays on', () => {
    const s = feed(on(), [at(T0 + 1500, 10, 20), at(T0 + 2000, null, 20)]);
    expect(s.warn).toBe(true);
    expect(feed(s, [at(T0 + 2500, 10, 20)]).warn).toBe(false);
  });

  it('good, "reading...", "reading..." keeps it on (neither counts)', () => {
    const s = feed(on(), [at(T0 + 1500, 10, 20), at(T0 + 2000, null, 20), at(T0 + 2500, null, 20)]);
    expect(s.warn).toBe(true);
  });

  it('the stale rule and the ratio rule share one streak', () => {
    // Stale hit (no reading for over 3 s) then a ratio hit: two hits in a row.
    const s = feed(initialGpuTrust(T0), [at(T0 + 3200, null, 20), at(T0 + 3700, 45, 20)]);
    expect(s.warn).toBe(true);
  });
});

describe('"reading..." between wrong values (QA 질문 1)', () => {
  it('wrong, "reading...", wrong turns it on', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 40, 20), at(T0 + 1000, null, 20), at(T0 + 1500, 40, 20)]);
    expect(s.warn).toBe(true);
  });

  it('wrong, then "reading..." until just past 3 s (a hit) also turns it on', () => {
    // The wrong value at 500 is the last reading; 3500 is exactly 3 s after it (neutral), 4000 is a hit.
    const s = feed(initialGpuTrust(T0), [at(T0 + 500, 40, 20), ...every(T0 + 1000, T0 + 3500, null, 20)]);
    expect(s.warn).toBe(false);
    expect(feed(s, [at(T0 + 4000, null, 20)]).warn).toBe(true);
  });
});

describe('a gap between refreshes starts over (QA 제안 1: tab hidden, no frames)', () => {
  it('the gap constant is 3 HUD intervals', () => {
    expect(GPU_TRUST_GAP_MS).toBe(1500);
  });

  it('after a long gap (tab hidden), "reading..." refreshes do not warn until 3 s after it', () => {
    // Last reading at T0 + 500; the tab was hidden, the next refresh comes 10 s later.
    let s = feed(initialGpuTrust(T0), [at(T0 + 500, 10, 20)]);
    s = feed(s, [at(T0 + 10_500, null, 20), at(T0 + 11_000, null, 20)]);
    expect(s.warn).toBe(false);
    // The clock restarted at 10_500: 13_500 is exactly 3 s, then two hits.
    s = feed(s, every(T0 + 11_500, T0 + 13_500, null, 20));
    expect(s.warn).toBe(false);
    s = feed(s, [at(T0 + 14_000, null, 20), at(T0 + 14_500, null, 20)]);
    expect(s.warn).toBe(true);
  });

  it('a gap of exactly 1.5 s is not a gap', () => {
    // Stale since T0; refreshes 1500 ms apart keep the clock, so the second stale one makes it 2.
    const s = feed(initialGpuTrust(T0), [at(T0 + 3001, null, 20), at(T0 + 4501, null, 20)]);
    expect(s.warn).toBe(true);
  });

  it('a gap just over 1.5 s resets the streak and the clock', () => {
    const s = feed(initialGpuTrust(T0), [at(T0 + 3001, null, 20), at(T0 + 4502, null, 20)]);
    expect(s.warn).toBe(false);
  });

  it('a gap also clears a warning that was on', () => {
    let s = feed(initialGpuTrust(T0), [at(T0 + 500, 40, 20), at(T0 + 1000, 40, 20)]);
    expect(s.warn).toBe(true);
    s = feed(s, [at(T0 + 2501, null, 20)]);
    expect(s.warn).toBe(false);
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
