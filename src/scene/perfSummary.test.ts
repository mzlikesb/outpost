import { describe, expect, it } from 'vitest';
import {
  GPU_WARN_TEXT,
  PERF_SNAPSHOT,
  describeGpu,
  describeLadder,
  formatPerfSummary,
  type PerfSnapshot,
} from './perfSummary';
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
  gpuWarn: false,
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
});

describe('GPU timer warning (011 D)', () => {
  const t = usePerfTools.getInitialState();
  const reading = { frameMs: 40, segments: [{ name: 'scene', ms: 30 }] };

  it('the warning text is the plan wording', () => {
    expect(GPU_WARN_TEXT).toBe('GPU 타이머 부정확 — 끄고 켜서 비교');
  });

  it('goes right under the GPU line, before the segments', () => {
    expect(describeGpu(reading, true, true)).toEqual([
      'GPU 40.00 ms/frame (부정확)',
      GPU_WARN_TEXT,
      '  scene 30.00 ms',
    ]);
  });

  it('goes under "reading..." too', () => {
    expect(describeGpu(null, true, true)).toEqual(['GPU: reading...', GPU_WARN_TEXT]);
  });

  it('is absent when off (the default) and without a timer', () => {
    expect(describeGpu(reading, true)).not.toContain(GPU_WARN_TEXT);
    expect(describeGpu(reading, true, false)).not.toContain(GPU_WARN_TEXT);
    expect(describeGpu(null, false, true)).toEqual(['GPU timer: none (frame interval and CPU ms only)']);
  });

  // 011 D: the copied summary says whether the GPU timer warning was on.
  it('says the GPU timer warning is off', () => {
    const text = formatPerfSummary(snap, t, null, [], 0);
    expect(text).toContain('GPU timer warning: off');
    expect(text).not.toContain(GPU_WARN_TEXT);
    expect(text).not.toContain('(부정확)');
  });

  it('says the GPU timer warning is on, with the warning under the GPU line', () => {
    const text = formatPerfSummary({ ...snap, gpuWarn: true }, t, null, [], 0);
    expect(text).toContain('GPU timer warning: on');
    // QA 제안 3: the copied value is marked, so an old reading under the warning is not read as true.
    expect(text).toContain('GPU 19.50 ms/frame (부정확)\n' + GPU_WARN_TEXT + '\n');
  });

  it('without a GPU timer there is no warning line', () => {
    const text = formatPerfSummary({ ...snap, gpu: null, gpuSupported: false, gpuWarn: true }, t, null, [], 0);
    expect(text).not.toContain('GPU timer warning');
    expect(text).not.toContain(GPU_WARN_TEXT);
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
      dropCheck: { from: 1, fps: 44, pixels: 3_163_032 },
      belowSince: 7000,
      aboveSince: null,
      frameMs: 1000 / 120,
      locks: [
        { stage: 0, pixels: 3_163_032 },
        { stage: 1, pixels: null },
      ],
    };
    expect(describeLadder(s, 9500)).toEqual([
      'ladder: stage 2 post full',
      'target: T 8.3 ms (120 Hz)',
      'locks: stage 0 @ 3.16 MP, stage 1 @ ? MP',
      'floor: stage 2 @ 30 fps',
      'dropCheck: from 1 @ 44 fps',
      'below 2.5s / above -',
    ]);
  });

  it('a fresh ladder: 60 Hz, no locks', () => {
    expect(describeLadder(initialQuality(0), 0).slice(1, 3)).toEqual(['target: T 16.7 ms (60 Hz)', 'locks: none']);
  });

  it('before the ladder started', () => {
    expect(describeLadder(null, 0)).toEqual(['ladder: not started']);
  });
});
