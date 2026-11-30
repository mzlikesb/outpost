import { DROP_GAIN, PROBE_MS, UP_HOLD_MS, type QualityEvent, type QualityState, type Thresholds } from './quality';

/** `?perf`: one ladder decision with the numbers that caused it. */
export interface Decision {
  /** `performance.now()` when it happened. */
  t: number;
  kind: 'drop' | 'undo' | 'keep' | 'post' | 'up' | 'probe';
  text: string;
}

/** What turning the post axis one step down switches off. */
const POST_STEP_NAMES = ['N8AO', 'Bloom', 'composer'];
const DECISIONS_KEPT = 5;

/** Newest first, at most `DECISIONS_KEPT`. */
export function pushDecision(list: readonly Decision[], d: Decision): Decision[] {
  return [d, ...list].slice(0, DECISIONS_KEPT);
}

/**
 * Why `stepQuality` turned `prev` into `next`, read from the two states and the event (the
 * transition stays a pure function with no logging inside). Null when nothing was decided.
 * Stage numbers: higher is lower quality, so a drop goes 1 -> 2.
 */
export function explainStep(
  prev: QualityState,
  next: QualityState,
  e: QualityEvent,
  th: Thresholds,
  t: number,
): Decision | null {
  if (e.type === 'post') {
    return next.post > prev.post
      ? { t, kind: 'post', text: `post ${POST_STEP_NAMES[prev.post]} off (composer failed)` }
      : null;
  }
  if (e.type !== 'sample') return null;
  const fps = Math.round(e.fps);
  if (next.post > prev.post) {
    return { t, kind: 'post', text: `post ${POST_STEP_NAMES[prev.post]} off fps ${fps}<${th.down}` };
  }
  if (next.stage > prev.stage) {
    return { t, kind: 'drop', text: `drop ${prev.stage}→${next.stage} fps ${fps}<${th.down}` };
  }
  if (next.stage < prev.stage) {
    if (prev.dropCheck !== null) {
      const need = Math.round(prev.dropCheck.fps * DROP_GAIN);
      return { t, kind: 'undo', text: `undo drop ${prev.stage}→${next.stage}: gain<${DROP_GAIN} (fps ${fps}<${need})` };
    }
    const byThreshold = e.fps > th.up && prev.aboveSince !== null && e.t - prev.aboveSince >= UP_HOLD_MS;
    return byThreshold
      ? { t, kind: 'up', text: `up ${prev.stage}→${next.stage} fps ${fps}>${th.up} for ${UP_HOLD_MS / 1000}s` }
      : {
          t,
          kind: 'probe',
          text: `probe up ${prev.stage}→${next.stage} fps ${fps}≥${(th.down + th.up) / 2} for ${PROBE_MS / 1000}s`,
        };
  }
  if (prev.dropCheck !== null && next.dropCheck === null && !e.forced) {
    return { t, kind: 'keep', text: `drop ${prev.dropCheck.from}→${prev.stage} kept: gain≥${DROP_GAIN} (fps ${fps})` };
  }
  return null;
}
