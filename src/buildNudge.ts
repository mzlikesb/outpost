/**
 * The one-time "build with the parts left" nudge (#174 playtest 2). Pure: once per session, with a part
 * in the store and nothing broken (or right after my repair), never while building is open; it waits
 * for the toast on screen.
 */
export type NudgeState = 'idle' | 'due' | 'done';

export interface NudgeCtx {
  ready: boolean;
  canBuild: boolean;
  buildOpen: boolean;
  parts: number;
  faults: number;
  repairedByMe: boolean;
  toastShowing: boolean;
}

export const NUDGE_TEXT = '남은 부품으로 모듈을 지어 보세요';
/** How long [건설] glows after the nudge (ms). */
export const NUDGE_GLOW_MS = 2400;

export function reduceNudge(state: NudgeState, ctx: NudgeCtx): { state: NudgeState; show: boolean } {
  if (state === 'done') return { state, show: false };
  if (ctx.buildOpen) return { state: 'done', show: false };
  const allowed = ctx.ready && ctx.canBuild && ctx.parts >= 1;
  if (state === 'idle') {
    if (!allowed || !(ctx.faults === 0 || ctx.repairedByMe)) return { state, show: false };
  } else if (!allowed) return { state: 'idle', show: false };
  if (ctx.toastShowing) return { state: 'due', show: false };
  return { state: 'done', show: true };
}
