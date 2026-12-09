import {
  WINDOW_SEC,
  DESKTOP_CLAMP,
  BASE_FRAME_MS,
  WARMUP_MS,
  REDETECT_MIN_FRAMES,
  initialQuality,
  stepQuality,
  type FpsMeter,
  type RefreshTally,
  type QualityEvent,
  type QualityState,
} from './quality';
import { explainStep, type Decision } from './qualityReason';
import { getTier, useQuality } from './qualityStore';

/** `?perf` only: sees every state the loop reaches and every decision. */
export interface QualityObserver {
  onState: (s: QualityState) => void;
  onDecision: (d: Decision) => void;
}

/** What the `?perf` toggle reports instead of the measured FPS. */
export const FORCED_FPS = 5;

export interface QualityLoopDeps {
  meter: FpsMeter;
  /** Frame intervals of the warmup; closed once, at its end, to set T (desktop). */
  tally?: RefreshTally;
  /** Names the display the window is on (screen size and position, dpr); a change re-judges T. */
  displayKey?: () => string;
  /** Pixels the canvas renders now (for the dpr stage locks). */
  pixels?: () => number;
  /** Time of the first frame after the load finished; null before that. */
  startedAt: () => number | null;
  isHidden: () => boolean;
  now: () => number;
  /** `?perf`: the ladder is stopped (no sampling, no decisions) while this says true. */
  paused?: () => boolean;
  observe?: QualityObserver;
}

export interface QualityLoop {
  /** One sampling step (every `SAMPLE_MS`). */
  tick: () => void;
  /** The tab was hidden or shown. */
  onVisibility: () => void;
}

/** The controller's wiring without React or a renderer: meter + store + `stepQuality`. */
export function createQualityLoop({
  meter,
  tally,
  displayKey,
  pixels,
  startedAt,
  isHidden,
  now,
  paused,
  observe,
}: QualityLoopDeps): QualityLoop {
  let targetSet = false;
  let key = displayKey?.();
  /** When the T re-judge window ends (null: none running). */
  let redetectAt: number | null = null;
  let state: QualityState | null = null;
  let forced = useQuality.getState().forceLow;
  let wasPaused = false;

  const apply = (e: QualityEvent) => {
    if (!state) return;
    const q = useQuality.getState();
    const prev = state;
    state = stepQuality(state, e, q.ladder, getTier());
    if (observe) {
      observe.onState(state);
      for (const d of explainStep(prev, state, e, getTier(), now())) observe.onDecision(d);
    }
    if (state.stage !== q.stage) q.setStage(state.stage);
    if (state.post !== q.post) q.setPost(state.post);
  };

  return {
    tick: () => {
      if (paused?.()) {
        wasPaused = true;
        return;
      }
      const t0 = startedAt();
      if (t0 === null) return;
      const t = now();
      if (!state) {
        state = initialQuality(t0, useQuality.getState().post);
        observe?.onState(state);
        if (isHidden()) apply({ type: 'hidden', t });
      }
      // Resumed after a pause: what was measured before says nothing about now (same as the toggle).
      if (wasPaused) {
        wasPaused = false;
        apply({ type: 'override', t });
      }
      // The composer failed after the start: the session went plain, the axis is spent.
      const post = useQuality.getState().post;
      if (post > state.post) apply({ type: 'post', level: post });
      const force = useQuality.getState().forceLow;
      if (force !== forced) {
        forced = force;
        apply({ type: 'override', t });
      }
      // T is judged once, at the first tick after the warmup (mobile keeps 60 Hz).
      if (!targetSet && t >= t0 + WARMUP_MS && getTier() === 'desktop') {
        targetSet = true;
        apply({ type: 'target', frameMs: tally ? tally.close() : BASE_FRAME_MS });
      }
      // The display changed (monitor, dpr): measure T again; decisions wait meanwhile.
      if (targetSet && displayKey && tally && getTier() === 'desktop') {
        const k = displayKey();
        if (k !== key) {
          key = k;
          tally.reset();
          redetectAt = t + WARMUP_MS;
          apply({ type: 'redetect', t });
        }
        if (redetectAt !== null && t >= redetectAt && tally.frames() >= REDETECT_MIN_FRAMES) {
          // A rate no interval names (GPU-bound) leaves T as it is.
          const found = tally.found();
          redetectAt = null;
          tally.close();
          if (found !== null) apply({ type: 'target', frameMs: found, redetect: true });
        }
      }
      const fps = force ? FORCED_FPS : meter.average(WINDOW_SEC);
      if (fps !== null) {
        const px = pixels?.();
        // Desktop also reports the clamped-mean rate (what slowness is judged by).
        const slowFps =
          getTier() === 'desktop'
            ? force
              ? FORCED_FPS
              : meter.clampedFps(WINDOW_SEC, (DESKTOP_CLAMP * state.frameMs) / 1000)
            : null;
        apply({
          type: 'sample',
          t,
          fps,
          forced: force,
          ...(slowFps !== null && { slowFps }),
          ...(px !== undefined && { pixels: px }),
        });
      }
    },
    onVisibility: () => {
      meter.reset();
      apply({ type: isHidden() ? 'hidden' : 'visible', t: now() });
    },
  };
}
