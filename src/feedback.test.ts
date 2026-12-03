import { describe, expect, it } from 'vitest';
import {
  TOAST_MS,
  bottomStack,
  classifyRepaired,
  AFTERGLOW_MS,
  effectsFor,
  hintVisible,
  initialFeedback,
  gotPartFollowUp,
  reduceFeedback,
  toastNote,
  toastText,
  type FeedbackEvent,
  type FeedbackState,
} from './feedback';
import type { HoldState } from './hold';

const idle: HoldState = { kind: 'idle' };
const holding: HoldState = { kind: 'holding', faultId: 'f1', startedAt: 0 };
const pending: HoldState = { kind: 'pending', faultId: 'f1', sentAt: 1000 };

function run(events: FeedbackEvent[], start: FeedbackState = initialFeedback): FeedbackState {
  return events.reduce(reduceFeedback, start);
}

describe('toastText', () => {
  it('names the module with the right particle', () => {
    expect(toastText({ kind: 'mine', moduleId: 'oxygen' })).toBe('내가 고쳤어요 +1');
    expect(toastText({ kind: 'helped', moduleId: 'oxygen' })).toBe('함께 고쳤어요 +1');
    expect(toastText({ kind: 'beaten', moduleId: 'oxygen' })).toBe('같이 눌렀는데 다른 사람이 한발 먼저 고쳤어요');
    expect(toastText({ kind: 'other', moduleId: 'generator' })).toBe('누군가 발전기를 고쳤어요');
    expect(toastText({ kind: 'other', moduleId: 'greenhouse' })).toBe('누군가 온실을 고쳤어요');
    expect(toastText({ kind: 'other', moduleId: 'greenhouse', part: true })).toBe(
      '누군가 기지 창고의 부품 1개로 온실을 고쳤어요',
    );
    expect(toastText({ kind: 'taken', moduleId: null })).toBe('누군가 먼저 주웠어요 · 기지 창고 +1');
    expect(toastText({ kind: 'got', moduleId: null })).toBe('부품을 얻었어요 · 고장 난 모듈을 눌러 고쳐요');
    expect(toastText({ kind: 'mine', moduleId: 'greenhouse', part: true })).toBe('내가 고쳤어요 +1');
    expect(toastText({ kind: 'fault', moduleId: 'oxygen' })).toBe('산소 탱크가 고장 났어요');
    expect(toastText({ kind: 'fault', moduleId: 'comms' })).toBe('통신탑이 고장 났어요');
  });
});

describe('toastNote (plan 009 B.6)', () => {
  it('my repair says it took a part; nothing else does', () => {
    expect(toastNote('mine')).toBe('부품 1개 사용');
    for (const kind of ['helped', 'beaten', 'other', 'fault'] as const) expect(toastNote(kind)).toBeNull();
  });
});

describe('classifyRepaired', () => {
  const msg = (mine: boolean, helped = false, faultId = 'f1') => ({ faultId, mine, helped });

  it('is mine whenever the server says so', () => {
    for (const hold of [idle, holding, pending]) {
      expect(classifyRepaired(hold, msg(true))).toBe('mine');
    }
  });

  it('is helped whenever the server says I was holding it (#56), whatever this tab thinks', () => {
    for (const hold of [idle, holding, pending]) {
      expect(classifyRepaired(hold, msg(false, true))).toBe('helped');
    }
  });

  it('is beaten when I was holding or pending on that fault, other otherwise', () => {
    expect(classifyRepaired(holding, msg(false))).toBe('beaten');
    expect(classifyRepaired(pending, msg(false))).toBe('beaten');
    expect(classifyRepaired(idle, msg(false))).toBe('other');
    expect(classifyRepaired(holding, msg(false, false, 'f2'))).toBe('other');
  });
});

describe('effectsFor', () => {
  it('sweeps on every repair, bursts only on mine, pings and glows only on someone else', () => {
    expect(effectsFor('mine')).toEqual({ sweep: true, burst: true, soft: false, ringPing: false, afterglow: false });
    expect(effectsFor('beaten')).toEqual({ sweep: true, burst: false, soft: false, ringPing: true, afterglow: true });
    expect(effectsFor('other')).toEqual({ sweep: true, burst: false, soft: false, ringPing: true, afterglow: true });
  });

  it('helped bursts softly: no flash, a smaller punch and fewer sparks (#56)', () => {
    expect(effectsFor('helped')).toEqual({ sweep: true, burst: true, soft: true, ringPing: false, afterglow: false });
  });

  it('the afterglow lasts three seconds (playtest #47: someone else was here)', () => {
    expect(AFTERGLOW_MS).toBe(3000);
  });
});

describe('reduceFeedback', () => {
  it('a repair toasts and records an effect on that module', () => {
    const s = run([{ type: 'repaired', outcome: 'mine', moduleId: 'comms', now: 100 }]);
    expect(s.toast).toEqual({ kind: 'mine', moduleId: 'comms', until: 100 + TOAST_MS, combo: 1, part: false });
    expect(s.effect).toEqual({ outcome: 'mine', moduleId: 'comms', seq: 1, at: 100 });
  });

  it('bumps seq on every repair, latest toast wins', () => {
    const s = run([
      { type: 'repaired', outcome: 'other', moduleId: 'oxygen', now: 100 },
      { type: 'repaired', outcome: 'beaten', moduleId: 'habitat', now: 200 },
    ]);
    expect(s.effect).toEqual({ outcome: 'beaten', moduleId: 'habitat', seq: 2, at: 200 });
    expect(s.toast?.kind).toBe('beaten');
  });

  it('a new fault toasts with its module and leaves the effect alone', () => {
    const repairedOnce = run([{ type: 'repaired', outcome: 'other', moduleId: 'oxygen', now: 100 }]);
    const s = run([{ type: 'fault', moduleId: 'greenhouse', now: 500 }], repairedOnce);
    expect(s.toast).toEqual({ kind: 'fault', moduleId: 'greenhouse', until: 500 + TOAST_MS, combo: 0, part: false });
    expect(s.effect).toBe(repairedOnce.effect);
  });

  it('hides the toast once its time is up, and returns the same state otherwise', () => {
    const shown = run([{ type: 'fault', moduleId: 'oxygen', now: 0 }]);
    expect(run([{ type: 'tick', now: TOAST_MS - 1 }], shown)).toBe(shown);
    expect(run([{ type: 'tick', now: TOAST_MS }], shown).toast).toBeNull();
    expect(reduceFeedback(initialFeedback, { type: 'tick', now: 5 })).toBe(initialFeedback);
  });

  it('dismisses the hint for good on the first tap', () => {
    const s = run([{ type: 'moduleTapped' }]);
    expect(s.hintDismissed).toBe(true);
    expect(reduceFeedback(s, { type: 'moduleTapped' })).toBe(s);
  });
});

describe('hint', () => {
  it('shows only after loading, while something is broken, until a tap', () => {
    expect(hintVisible(true, initialFeedback, true)).toBe(true);
    expect(hintVisible(false, initialFeedback, true)).toBe(false);
    expect(hintVisible(true, initialFeedback, false)).toBe(false);
    expect(hintVisible(true, { ...initialFeedback, hintDismissed: true }, true)).toBe(false);
  });
});

describe('bottomStack', () => {
  it('orders panel, then toast, then hint from the bottom edge', () => {
    expect(bottomStack({ panel: true, toast: true, hint: true })).toEqual(['panel', 'toast', 'hint']);
    expect(bottomStack({ panel: false, toast: true, hint: true })).toEqual(['toast', 'hint']);
    expect(bottomStack({ panel: false, toast: false, hint: false })).toEqual([]);
  });
});

describe('a repair that used a part (009-2 playtest)', () => {
  it('the toast carries it; one without says nothing', () => {
    const used = reduceFeedback(initialFeedback, {
      type: 'repaired',
      outcome: 'other',
      moduleId: 'greenhouse',
      now: 0,
      part: true,
    });
    expect(used.toast).toMatchObject({ kind: 'other', part: true });
    const old = reduceFeedback(initialFeedback, { type: 'repaired', outcome: 'other', moduleId: 'greenhouse', now: 0 });
    expect(old.toast?.part).toBe(false);
  });
});

describe('got (#143: a part in the store, then what to do)', () => {
  it('toasts the next action with no module', () => {
    const s = reduceFeedback(initialFeedback, { type: 'got', now: 10 });
    expect(s.toast).toEqual({ kind: 'got', moduleId: null, until: 10 + TOAST_MS, combo: 0, part: false });
    expect(toastNote('got')).toBeNull();
  });

  it('is asked for only when my pick-up took the store from 0 to 1 while something is broken', () => {
    const ok = { mine: true, before: 0, after: 1, faulted: true };
    expect(gotPartFollowUp(ok)).toBe(true);
    expect(gotPartFollowUp({ ...ok, before: 1, after: 2 })).toBe(false);
    expect(gotPartFollowUp({ ...ok, mine: false })).toBe(false);
    expect(gotPartFollowUp({ ...ok, faulted: false })).toBe(false);
    expect(gotPartFollowUp({ ...ok, before: undefined })).toBe(false);
    expect(gotPartFollowUp({ ...ok, after: 0 })).toBe(false);
  });
});

describe('taken (009-2 playtest 3: a tap where someone else just took the piece)', () => {
  it('toasts that someone else got there first', () => {
    const s = reduceFeedback(initialFeedback, { type: 'taken', now: 10 });
    expect(s.toast).toEqual({ kind: 'taken', moduleId: null, until: 10 + TOAST_MS, combo: 0, part: false });
    expect(toastNote('taken')).toBeNull();
  });
});

describe('note toasts (012-3b: build and demolish answers)', () => {
  it('a note shows its own line for TOAST_MS, replacing the toast before it', () => {
    const s1 = run([
      { type: 'fault', moduleId: 'oxygen', now: 0 },
      { type: 'note', text: '다시 해 주세요', now: 100 },
    ]);
    expect(s1.toast).toMatchObject({ kind: 'note', until: 100 + TOAST_MS });
    expect(toastText(s1.toast!)).toBe('다시 해 주세요');
    expect(toastNote('note')).toBeNull();
    expect(run([{ type: 'tick', now: 100 + TOAST_MS }], s1).toast).toBeNull();
  });
});
