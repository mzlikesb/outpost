import { describe, expect, it } from 'vitest';
import {
  POST_FULL,
  POST_OFF,
  SAMPLE_MS,
  THRESHOLDS,
  buildLadder,
  initialQuality,
  stepQuality,
  type QualityState,
} from './quality';
import { explainStep, pushDecision, type Decision } from './qualityReason';

const th = THRESHOLDS.desktop;
const ladder = buildLadder('desktop', 2);

/** Samples every SAMPLE_MS from `from` to `to` at `fps`; returns the end state and every decision. */
function drive(start: QualityState, from: number, to: number, fps: number) {
  let s = start;
  const found: Decision[] = [];
  for (let t = from; t <= to; t += SAMPLE_MS) {
    const e = { type: 'sample', t, fps } as const;
    const next = stepQuality(s, e, ladder, th);
    const d = explainStep(s, next, e, th, t);
    if (d) found.push(d);
    s = next;
  }
  return { s, found };
}

describe('explainStep', () => {
  it('drop: slow for the hold, with the numbers', () => {
    const { s, found } = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    expect(s.stage).toBe(1);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'drop', text: 'drop 0→1 fps 40<50' });
  });

  it('post step: N8AO goes before any stage', () => {
    const { s, found } = drive(initialQuality(0, POST_FULL), 5000, 8000, 40);
    expect(s.post).toBe(1);
    expect(s.stage).toBe(0);
    expect(found[0]).toMatchObject({ kind: 'post', text: 'post N8AO off fps 40<50' });
  });

  it('undo drop: the drop bought less than the gain', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    const { s, found } = drive(dropped.s, 8500, 12000, 41);
    expect(s.stage).toBe(0);
    expect(found[0]).toMatchObject({ kind: 'undo' });
    expect(found[0]?.text).toContain('undo drop 1→0: gain<1.1');
  });

  it('keep: the drop helped, its check clears with no stage change', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    const { s, found } = drive(dropped.s, 8500, 12000, 55);
    expect(s.stage).toBe(1);
    expect(found).toHaveLength(1);
    expect(found[0]?.kind).toBe('keep');
  });

  it('up: above the up threshold for the hold', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    const { s, found } = drive(dropped.s, 8500, 30000, 60);
    expect(s.stage).toBe(0);
    expect(found.map((d) => d.kind)).toEqual(['keep', 'up']);
    expect(found[1]?.text).toBe('up 1→0 fps 60>58 for 6s');
  });

  it('probe: settled just under the up threshold, still tried', () => {
    const dropped = drive(initialQuality(0, POST_OFF), 5000, 8000, 40);
    const { s, found } = drive(dropped.s, 8500, 40000, 55);
    expect(s.stage).toBe(0);
    expect(found.map((d) => d.kind)).toEqual(['keep', 'probe']);
    expect(found[1]?.text).toBe('probe up 1→0 fps 55≥54 for 20s');
  });

  it('says nothing when nothing was decided', () => {
    expect(drive(initialQuality(0, POST_OFF), 5000, 20000, 60).found).toEqual([]);
  });

  it('a composer failure from outside is a post decision', () => {
    const s = initialQuality(0, POST_FULL);
    const e = { type: 'post', level: POST_OFF } as const;
    const d = explainStep(s, stepQuality(s, e, ladder, th), e, th, 9);
    expect(d).toMatchObject({ kind: 'post', t: 9 });
  });
});

describe('pushDecision', () => {
  it('keeps the newest five, newest first', () => {
    let list: Decision[] = [];
    for (let i = 0; i < 7; i++) list = pushDecision(list, { t: i, kind: 'drop', text: String(i) });
    expect(list.map((d) => d.t)).toEqual([6, 5, 4, 3, 2]);
  });
});
