import { describe, expect, it } from 'vitest';
import { PERF_SNAPSHOT, describeGpu, describeLadder, formatPerfSummary, type PerfSnapshot } from './perfSummary';
import { POST_FULL, initialQuality } from './quality';
import { usePerfTools } from './perfTools';

const snap: PerfSnapshot = {
  screen: { w: 1440, h: 900 },
  deviceDpr: 2,
  dpr: 2,
  fps: 48,
  frameMs: 20.8,
  cpuMs: 6.3,
  gpu: {
    frameMs: 19.5,
    segments: [
      { name: 'scene', ms: 8.1 },
      { name: 'shadow', ms: 0 },
      { name: 'n8ao', ms: 6.2 },
    ],
  },
  gpuSupported: true,
  draws: { scene: 80, post: 22, tris: 120000 },
  programs: 30,
  quality: { stage: 1, tier: 'desktop', post: 1 },
};

describe('formatPerfSummary', () => {
  const t = usePerfTools.getInitialState();

  it('is one fenced block with screen, dpr, fps, GPU, toggles and ladder', () => {
    const text = formatPerfSummary(
      snap,
      { ...t, passes: { ...t.passes, bloom: false }, ladderOff: true, dprOverride: 1 },
      null,
      [{ t: 12000, kind: 'drop', text: 'drop 0→1 fps 48<50' }],
      0,
    );
    expect(text.startsWith('```\n') && text.endsWith('\n```')).toBe(true);
    expect(text.match(/```/g)).toHaveLength(2);
    expect(text).toContain('screen 1440x900 | device dpr 2 | render dpr 2');
    expect(text).toContain('48 fps | frame interval 20.8 ms | CPU 6.3 ms');
    expect(text).toContain('GPU 19.50 ms/frame');
    expect(text).toContain('  scene 8.10 ms');
    expect(text).not.toContain('shadow 0.00');
    expect(text).toContain('passes off: Bloom');
    expect(text).toContain('dpr: fixed 1');
    expect(text).toContain('ladder: off');
    expect(text).toContain('  12s drop 0→1 fps 48<50');
  });

  it('without a GPU timer says so and keeps the CPU ms', () => {
    const text = formatPerfSummary({ ...snap, gpu: null, gpuSupported: false }, t, null, [], 0);
    expect(text).toContain('GPU timer: none');
    expect(text).toContain('frame interval 20.8 ms');
    expect(formatPerfSummary({ ...snap, cpuMs: null }, t, null, [], 0)).toContain('| CPU -');
    expect(text).toContain('decisions: none');
  });

  it('a supported timer with no reading yet is not "none"', () => {
    expect(describeGpu(null, true)[0]).toContain('reading');
  });

  it('has no snapshot before the HUD ran', () => {
    expect(PERF_SNAPSHOT.current).toBeNull();
  });
});

describe('describeLadder', () => {
  it('shows floor, dropCheck and the timers as elapsed seconds', () => {
    const s = {
      ...initialQuality(0, POST_FULL),
      stage: 2,
      floor: { stage: 2, fps: 30.4 },
      dropCheck: { from: 1, fps: 44 },
      belowSince: 7000,
      aboveSince: null,
    };
    expect(describeLadder(s, 9500)).toEqual([
      'ladder: stage 2 post full',
      'floor: stage 2 @ 30 fps',
      'dropCheck: from 1 @ 44 fps',
      'below 2.5s / above -',
    ]);
  });

  it('before the ladder started', () => {
    expect(describeLadder(null, 0)).toEqual(['ladder: not started']);
  });
});
