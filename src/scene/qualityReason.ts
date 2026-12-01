import {
  DROP_GAIN,
  PROBE_MS,
  UNLOCK_SHRINK,
  UP_HOLD_MS,
  thresholdsFor,
  type QualityEvent,
  type QualityState,
  type Tier,
} from './quality';

/** `?perf`: one ladder decision with the numbers that caused it. */
export interface Decision {
  /** `performance.now()` when it happened. */
  t: number;
  kind: 'drop' | 'undo' | 'keep' | 'post' | 'up' | 'probe' | 'target' | 'unlock';
  text: string;
}

/** What turning the post axis one step down switches off. */
const POST_STEP_NAMES = ['N8AO', 'Bloom', 'composer'];
const DECISIONS_KEPT = 5;

/** Newest first, at most `DECISIONS_KEPT`. */
export function pushDecision(list: readonly Decision[], d: Decision): Decision[] {
  return [d, ...list].slice(0, DECISIONS_KEPT);
}

/** One decimal, so 55.5556 reads 55.6 and 60 reads 60. */
const fmt = (n: number): string => String(Math.round(n * 10) / 10);
const mp = (pixels: number): string => (pixels / 1e6).toFixed(2);

/**
 * Why `stepQuality` turned `prev` into `next`, read from the two states and the event (the
 * transition stays a pure function with no logging inside). Empty when nothing was decided.
 * Every lock released by a sample comes first, then the step's own decision.
 * Stage numbers: higher is lower quality, so a drop goes 1 -> 2.
 */
export function explainStep(
  prev: QualityState,
  next: QualityState,
  e: QualityEvent,
  tier: Tier,
  t: number,
): Decision[] {
  const out: Decision[] = [];
  if (e.type === 'sample' && e.pixels !== undefined) {
    for (const freed of prev.locks) {
      if (next.locks.includes(freed) || freed.pixels === null) continue;
      out.push({
        t,
        kind: 'unlock',
        text: `unlock stage ${freed.stage}: ${mp(e.pixels)} MP ≤ ${(1 - UNLOCK_SHRINK) * 100}% of ${mp(freed.pixels)} MP`,
      });
    }
  }
  const step = stepDecision(prev, next, e, tier, t);
  if (step) out.push(step);
  return out;
}

function stepDecision(prev: QualityState, next: QualityState, e: QualityEvent, tier: Tier, t: number): Decision | null {
  if (e.type === 'target') {
    return {
      t,
      kind: 'target',
      text: `target T ${fmt(next.frameMs)} ms (${Math.round(1000 / next.frameMs)} Hz)`,
    };
  }
  if (e.type === 'post') {
    return next.post > prev.post
      ? { t, kind: 'post', text: `post ${POST_STEP_NAMES[prev.post]} off (composer failed)` }
      : null;
  }
  if (e.type === 'hidden') {
    if (prev.dropCheck === null) return null;
    const added = next.locks.length > prev.locks.length ? next.locks[next.locks.length - 1] : undefined;
    const lock = added ? `, lock stage ${added.stage}` : '';
    return { t, kind: 'keep', text: `drop ${prev.dropCheck.from}→${prev.stage} kept: tab hidden${lock}` };
  }
  if (e.type !== 'sample') return null;
  const th = thresholdsFor(tier, prev.frameMs);
  // What the step judged slowness and a drop's effect by (desktop: the clamped mean).
  const judged = tier === 'desktop' ? (e.slowFps ?? e.fps) : e.fps;
  const fps = fmt(judged);
  // Desktop: the clamped value hides a sub-30 mean, so show the mean next to it when they differ.
  const meanNote =
    tier === 'desktop' && e.slowFps !== undefined && Math.abs(judged - e.fps) >= 0.5 ? ` (mean ${fmt(e.fps)})` : '';
  if (next.post > prev.post) {
    return { t, kind: 'post', text: `post ${POST_STEP_NAMES[prev.post]} off fps ${fps}<${fmt(th.down)}${meanNote}` };
  }
  if (next.stage > prev.stage) {
    return { t, kind: 'drop', text: `drop ${prev.stage}→${next.stage} fps ${fps}<${fmt(th.down)}${meanNote}` };
  }
  if (next.stage < prev.stage) {
    if (prev.dropCheck !== null) {
      const need = fmt(Math.min(prev.dropCheck.fps * DROP_GAIN, th.settle));
      return { t, kind: 'undo', text: `undo drop ${prev.stage}→${next.stage}: fps ${fmt(e.fps)}<${need}` };
    }
    const meanFps = fmt(e.fps);
    const byThreshold = e.fps > th.up && prev.aboveSince !== null && e.t - prev.aboveSince >= UP_HOLD_MS;
    return byThreshold
      ? { t, kind: 'up', text: `up ${prev.stage}→${next.stage} fps ${meanFps}>${fmt(th.up)} for ${UP_HOLD_MS / 1000}s` }
      : {
          t,
          kind: 'probe',
          text: `probe up ${prev.stage}→${next.stage} fps ${meanFps}≥${fmt((th.down + th.up) / 2)} for ${PROBE_MS / 1000}s`,
        };
  }
  if (prev.dropCheck !== null && next.dropCheck === null && !e.forced) {
    const gain = prev.dropCheck.fps * DROP_GAIN;
    const cmp = e.fps >= gain ? `fps ${fmt(e.fps)}≥${fmt(gain)}` : `fps ${fps}≥${fmt(th.settle)}`;
    const added = next.locks.length > prev.locks.length ? next.locks[next.locks.length - 1] : undefined;
    const lock = added ? `, lock stage ${added.stage}` : '';
    return { t, kind: 'keep', text: `drop ${prev.dropCheck.from}→${prev.stage} kept: ${cmp}${lock}` };
  }
  return null;
}
