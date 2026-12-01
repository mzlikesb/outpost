import { describe, expect, it } from 'vitest';
import { POST_FULL, POST_OFF, SAMPLE_MS, buildLadder, initialQuality, stepQuality, type QualityState } from './quality';
import { explainStep, pushDecision, type Decision } from './qualityReason';

const FULL = buildLadder('desktop', 2);
/** dpr 1: stages 0, 3, 4, no dpr drop, nothing locked. */
const ONE = buildLadder('desktop', 1);

/** Samples every SAMPLE_MS from `from` to `to` at `fps`; returns the end state and every decision. */
function drive(start: QualityState, from: number, to: number, fps: number, ladder = FULL, pixels = 1e6) {
  let s = start;
  const found: Decision[] = [];
  for (let t = from; t <= to; t += SAMPLE_MS) {
    const e = { type: 'sample', t, fps, pixels } as const;
    const next = stepQuality(s, e, ladder, 'desktop');
    found.push(...explainStep(s, next, e, 'desktop', t));
    s = next;
  }
  return { s, found };
}

describe('explainStep', () => {
  it('drop: slow for the hold, with the numbers', () => {
    const { s, found } = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    expect(s.stage).toBe(1);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'drop', text: 'drop 0→1 fps 40<55.6' });
  });

  it('post step: N8AO goes before any stage', () => {
    const { s, found } = drive(initialQuality(0, POST_FULL), 5000, 8000, 40);
    expect(s.post).toBe(1);
    expect(s.stage).toBe(0);
    expect(found[0]).toMatchObject({ kind: 'post', text: 'post N8AO off fps 40<55.6' });
  });

  it('undo drop: the drop bought less than the gain', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    const { s, found } = drive(dropped.s, 8500, 12000, 41);
    expect(s.stage).toBe(0);
    expect(found[0]).toMatchObject({ kind: 'undo' });
    // Needed min(40 x 1.1, (1000 / T) / 1.08) = 44.
    expect(found[0]?.text).toBe('undo drop 1→0: fps 41<44');
  });

  it('undo near the cap names the cap', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 52);
    const { found } = drive(dropped.s, 8500, 12000, 55);
    expect(found[0]?.text).toBe('undo drop 1→0: fps 55<55.6');
  });

  it('keep: the drop helped, its check clears with no stage change; a dpr stage is locked', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    const { s, found } = drive(dropped.s, 8500, 12000, 60);
    expect(s.stage).toBe(1);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'keep', text: 'drop 0→1 kept: fps 60≥44, lock stage 0' });
  });

  it('keep of a geometry drop locks nothing', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40, ONE);
    const { found } = drive(dropped.s, 8500, 12000, 60, ONE);
    expect(found[0]).toMatchObject({ kind: 'keep', text: 'drop 0→3 kept: fps 60≥44' });
  });

  it('up: above the up threshold for the hold', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40, ONE);
    const { s, found } = drive(dropped.s, 8500, 30000, 60, ONE);
    expect(s.stage).toBe(0);
    expect(found.map((d) => d.kind)).toEqual(['keep', 'up']);
    expect(found[1]?.text).toBe('up 3→0 fps 60>58.2 for 6s');
  });

  it('probe: settled just under the up threshold, still tried', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40, ONE);
    const { s, found } = drive(dropped.s, 8500, 40000, 57, ONE);
    expect(s.stage).toBe(0);
    expect(found.map((d) => d.kind)).toEqual(['keep', 'probe']);
    expect(found[1]?.text).toBe('probe up 3→0 fps 57≥56.9 for 20s');
  });

  it('unlock: the render pixels shrank 25 %', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    const kept = drive(dropped.s, 8500, 12000, 60);
    const { found } = drive(kept.s, 12500, 13000, 60, FULL, 750_000);
    expect(found[0]).toMatchObject({ kind: 'unlock', text: 'unlock stage 0: 0.75 MP ≤ 75% of 1.00 MP' });
  });

  it('target: T and its refresh rate', () => {
    const s = initialQuality(0, POST_OFF);
    const e = { type: 'target', frameMs: 1000 / 120 } as const;
    expect(explainStep(s, stepQuality(s, e, FULL, 'desktop'), e, 'desktop', 3)).toEqual([
      { t: 3, kind: 'target', text: 'target T 8.3 ms (120 Hz)' },
    ]);
  });

  it('says nothing when nothing was decided', () => {
    expect(drive(initialQuality(0, POST_OFF), 5000, 20000, 60).found).toEqual([]);
  });

  it('a composer failure from outside is a post decision', () => {
    const s = initialQuality(0, POST_FULL);
    const e = { type: 'post', level: POST_OFF } as const;
    const d = explainStep(s, stepQuality(s, e, FULL, 'desktop'), e, 'desktop', 9);
    expect(d).toEqual([expect.objectContaining({ kind: 'post', t: 9 })]);
  });
});

describe('explainStep: every unlock is logged, alongside the step decision (QA #145)', () => {
  it('two locks released in one sample: two unlock lines', () => {
    const s = {
      ...initialQuality(0, POST_OFF),
      stage: 2,
      locks: [
        { stage: 0, pixels: 1e6 },
        { stage: 1, pixels: 1e6 },
      ],
    };
    const e = { type: 'sample', t: 9000, fps: 60, pixels: 500_000 } as const;
    const found = explainStep(s, stepQuality(s, e, FULL, 'desktop'), e, 'desktop', 9000);
    expect(found.map((d) => d.text)).toEqual([
      'unlock stage 0: 0.50 MP ≤ 75% of 1.00 MP',
      'unlock stage 1: 0.50 MP ≤ 75% of 1.00 MP',
    ]);
  });
  it('an unlock in the same sample as a drop: both are logged, unlock first', () => {
    const s = {
      ...initialQuality(0, POST_OFF),
      stage: 1,
      belowSince: 5000,
      locks: [{ stage: 0, pixels: 1e6 }],
    };
    const e = { type: 'sample', t: 9000, fps: 40, pixels: 500_000 } as const;
    const next = stepQuality(s, e, FULL, 'desktop');
    expect(next.stage).toBe(2);
    expect(explainStep(s, next, e, 'desktop', 9000).map((d) => d.kind)).toEqual(['unlock', 'drop']);
  });
  it('hiding during a drop check: kept and locked, logged', () => {
    const s = { ...initialQuality(0, POST_OFF), stage: 1, dropCheck: { from: 0, fps: 40, pixels: 1e6 } };
    const e = { type: 'hidden', t: 9000 } as const;
    expect(explainStep(s, stepQuality(s, e, FULL, 'desktop'), e, 'desktop', 9000)).toEqual([
      { t: 9000, kind: 'keep', text: 'drop 0→1 kept: tab hidden, lock stage 0' },
    ]);
  });
});

describe('pushDecision', () => {
  it('keeps the newest five, newest first', () => {
    let list: Decision[] = [];
    for (let i = 0; i < 7; i++) list = pushDecision(list, { t: i, kind: 'drop', text: String(i) });
    expect(list.map((d) => d.t)).toEqual([6, 5, 4, 3, 2]);
  });
});
