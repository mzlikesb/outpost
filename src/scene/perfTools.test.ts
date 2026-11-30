import { beforeEach, describe, expect, it } from 'vitest';
import { effectiveDpr, usePerfTools } from './perfTools';

beforeEach(() => {
  usePerfTools.setState(usePerfTools.getInitialState(), true);
});

describe('perf tools store', () => {
  it('starts with the scene as it is without ?perf', () => {
    const s = usePerfTools.getState();
    expect(Object.values(s.passes).every(Boolean)).toBe(true);
    expect(s).toMatchObject({ shadow: true, shadowSize: null, dprOverride: null, ladderOff: false });
    expect(effectiveDpr(s.ladderOff, s.dprOverride, 1.5)).toBe(1.5);
  });

  it('switches one pass without touching the others', () => {
    usePerfTools.getState().setPass('bloom', false);
    const { passes } = usePerfTools.getState();
    expect(passes.bloom).toBe(false);
    expect(passes.n8ao && passes.smaa && passes.tone).toBe(true);
  });

  it('a manual dpr stops the ladder and wins over its dpr', () => {
    usePerfTools.getState().setDpr(1);
    const s = usePerfTools.getState();
    expect(s.ladderOff).toBe(true);
    expect(effectiveDpr(s.ladderOff, s.dprOverride, 2)).toBe(1);
  });

  it('the manual dpr is ignored while the ladder runs, and dropped when it is turned on', () => {
    expect(effectiveDpr(false, 1, 2)).toBe(2);
    usePerfTools.getState().setDpr(1);
    usePerfTools.getState().setLadderOff(false);
    expect(usePerfTools.getState()).toMatchObject({ ladderOff: false, dprOverride: null });
  });

  it('auto keeps the ladder stopped but follows its dpr', () => {
    usePerfTools.getState().setDpr(2);
    usePerfTools.getState().setDpr(null);
    const s = usePerfTools.getState();
    expect(s.ladderOff).toBe(true);
    expect(effectiveDpr(s.ladderOff, s.dprOverride, 1.25)).toBe(1.25);
  });

  it('shadow switch and size', () => {
    usePerfTools.getState().setShadow(false);
    usePerfTools.getState().setShadowSize(512);
    expect(usePerfTools.getState()).toMatchObject({ shadow: false, shadowSize: 512 });
  });

  it('logs decisions newest first, five at most', () => {
    for (let i = 0; i < 6; i++) usePerfTools.getState().logDecision({ t: i, kind: 'drop', text: `d${i}` });
    expect(usePerfTools.getState().decisions.map((d) => d.text)).toEqual(['d5', 'd4', 'd3', 'd2', 'd1']);
  });
});
