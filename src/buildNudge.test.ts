import { describe, expect, it } from 'vitest';
import { NUDGE_TEXT, reduceNudge, type NudgeCtx, type NudgeState } from './buildNudge';

/**
 * The one-time "build with the parts left" nudge (#174 playtest 2: nobody found [건설]). Once per
 * session, after a repair of mine with a part left, or whenever nothing is broken and a part is in the
 * store; never while building is open; it waits for the current toast to go.
 */

const ctx = (over: Partial<NudgeCtx> = {}): NudgeCtx => ({
  ready: true,
  canBuild: true,
  buildOpen: false,
  parts: 1,
  faults: 0,
  repairedByMe: false,
  toastShowing: false,
  ...over,
});

function run(state: NudgeState, ctxs: NudgeCtx[]): { state: NudgeState; shown: number } {
  let shown = 0;
  for (const c of ctxs) {
    const r = reduceNudge(state, c);
    state = r.state;
    if (r.show) shown++;
  }
  return { state, shown };
}

describe('reduceNudge', () => {
  it('nothing broken and a part in the store: shows once', () => {
    const r = run('idle', [ctx(), ctx(), ctx()]);
    expect(r.shown).toBe(1);
    expect(r.state).toBe('done');
  });

  it('parts 0 never; parts 1 is enough', () => {
    expect(run('idle', [ctx({ parts: 0 })]).shown).toBe(0);
    expect(run('idle', [ctx({ parts: 1 })]).shown).toBe(1);
  });

  it('with a fault left: not on its own, but right after a repair of mine with a part left', () => {
    expect(run('idle', [ctx({ faults: 1 })]).shown).toBe(0);
    expect(run('idle', [ctx({ faults: 1, repairedByMe: true })]).shown).toBe(1);
    expect(run('idle', [ctx({ faults: 1, repairedByMe: true, parts: 0 })]).shown).toBe(0);
  });

  it('waits for the toast on screen (my repair toast is the payoff), then shows while still allowed', () => {
    const r1 = run('idle', [ctx({ faults: 1, repairedByMe: true, toastShowing: true })]);
    expect(r1.shown).toBe(0);
    expect(r1.state).toBe('due');
    // The repair is no longer "just now", and a fault is left: it still shows once the toast goes.
    const r2 = run(r1.state, [ctx({ faults: 1, toastShowing: false })]);
    expect(r2.shown).toBe(1);
    expect(r2.state).toBe('done');
  });

  it('a due nudge whose parts were spent meanwhile goes back to waiting', () => {
    const r = run('idle', [ctx({ toastShowing: true }), ctx({ parts: 0 })]);
    expect(r.shown).toBe(0);
    expect(r.state).toBe('idle');
  });

  it("never while building is open; opening building on one's own ends it for the session", () => {
    const r = run('idle', [ctx({ buildOpen: true }), ctx()]);
    expect(r.shown).toBe(0);
    expect(r.state).toBe('done');
    const due = run('idle', [ctx({ toastShowing: true }), ctx({ buildOpen: true }), ctx()]);
    expect(due.shown).toBe(0);
  });

  it('not before the scene is in, nor while building is locked (socket down, incompatible)', () => {
    expect(run('idle', [ctx({ ready: false })]).shown).toBe(0);
    expect(run('idle', [ctx({ canBuild: false })]).shown).toBe(0);
    expect(run('idle', [ctx({ toastShowing: true }), ctx({ canBuild: false })]).shown).toBe(0);
  });

  it('done stays done', () => {
    expect(run('done', [ctx(), ctx({ repairedByMe: true })]).shown).toBe(0);
  });

  it('says what to do with the parts', () => {
    expect(NUDGE_TEXT).toBe('남은 부품으로 모듈을 지어 보세요');
  });
});
