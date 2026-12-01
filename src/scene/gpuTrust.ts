/**
 * Whether the `?perf` HUD's GPU timer can be trusted (plan 011 D, tasks R6). Judged once per HUD
 * refresh (0.5 s; both numbers are that refresh's averages). A refresh is a hit when "reading..."
 * has lasted over 3 s since the last reading, or the GPU ms/frame is over 1.5x the frame interval
 * (GPU time cannot be longer than the interval). A "reading..." refresh within 3 s of a reading is
 * neutral: it neither counts nor breaks a streak, so a timer that gives a wrong value every other
 * refresh still warns. The warning turns on after 2 hits in a row and off after 2 misses in a row.
 */
export const GPU_READING_STALE_MS = 3000;
export const GPU_OVER_INTERVAL = 1.5;
export const GPU_WARN_STREAK = 2;
/** Refreshes further apart than this (3 HUD intervals: tab hidden, no frames) start over. */
export const GPU_TRUST_GAP_MS = 1500;

export interface GpuTrustSample {
  now: number;
  /** A GPU timer exists on this device. */
  supported: boolean;
  /** This refresh's GPU ms/frame; null: the timer gave no reading ("reading..."). */
  gpuMs: number | null;
  /** This refresh's average frame interval. */
  frameMs: number;
}

export interface GpuTrustState {
  warn: boolean;
  /** When the timer last gave a reading (the start time before the first one). */
  lastReadingAt: number;
  /** The previous refresh; null before the first. */
  lastSampleAt: number | null;
  /** Refreshes in a row that disagree with the current `warn`. */
  streak: number;
}

export function initialGpuTrust(now: number): GpuTrustState {
  return { warn: false, lastReadingAt: now, lastSampleAt: null, streak: 0 };
}

/** One refresh. Never changes `state`. */
export function stepGpuTrust(state: GpuTrustState, sample: GpuTrustSample): GpuTrustState {
  const { now, gpuMs } = sample;
  if (!sample.supported) return initialGpuTrust(now);
  // A long gap: the old clock and streak say nothing about now (the tab was hidden).
  const s = state.lastSampleAt !== null && now - state.lastSampleAt > GPU_TRUST_GAP_MS ? initialGpuTrust(now) : state;
  let hit: boolean | null;
  if (gpuMs === null) hit = now - s.lastReadingAt > GPU_READING_STALE_MS ? true : null;
  else hit = gpuMs > sample.frameMs * GPU_OVER_INTERVAL;
  const lastReadingAt = gpuMs === null ? s.lastReadingAt : now;
  const base = { warn: s.warn, lastReadingAt, lastSampleAt: now };
  if (hit === null) return { ...base, streak: s.streak };
  if (hit === s.warn) return { ...base, streak: 0 };
  const streak = s.streak + 1;
  if (streak >= GPU_WARN_STREAK) return { ...base, warn: hit, streak: 0 };
  return { ...base, streak };
}
