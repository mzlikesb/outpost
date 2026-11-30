/** Both numbers are judged once per HUD refresh (011 D). */
export const GPU_READING_STALE_MS = 3000;
export const GPU_OVER_INTERVAL = 1.5;
export const GPU_WARN_STREAK = 2;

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
  /** Refreshes in a row that disagree with the current `warn`. */
  streak: number;
}

export function initialGpuTrust(now: number): GpuTrustState {
  return { warn: false, lastReadingAt: now, streak: 0 };
}

/** One refresh. Turns the warning on after 2 hits in a row and off after 2 misses in a row. */
export function stepGpuTrust(state: GpuTrustState, sample: GpuTrustSample): GpuTrustState {
  if (!sample.supported) return { warn: false, lastReadingAt: sample.now, streak: 0 };
  const lastReadingAt = sample.gpuMs === null ? state.lastReadingAt : sample.now;
  const hit =
    sample.gpuMs === null
      ? sample.now - state.lastReadingAt > GPU_READING_STALE_MS
      : sample.gpuMs > sample.frameMs * GPU_OVER_INTERVAL;
  if (hit === state.warn) return { warn: state.warn, lastReadingAt, streak: 0 };
  const streak = state.streak + 1;
  if (streak >= GPU_WARN_STREAK) return { warn: hit, lastReadingAt, streak: 0 };
  return { warn: state.warn, lastReadingAt, streak };
}
