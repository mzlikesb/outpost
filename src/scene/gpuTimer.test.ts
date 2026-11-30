import { describe, expect, it } from 'vitest';
import { createGpuTimer, type TimerGl } from './gpuTimer';

/** A fake GL: each query gets the ns its segment is told to cost; results are ready after `lag` polls. */
function fakeGl(opts: { ext?: boolean; disjoint?: boolean } = {}) {
  const log: string[] = [];
  let nextId = 0;
  let open: number | null = null;
  const ns = new Map<number, number>();
  let lastBegun = -1;
  const hold = new Set<number>();
  const gl: TimerGl & { cost: number; hold: Set<number> } = {
    hold,
    QUERY_RESULT: 1,
    QUERY_RESULT_AVAILABLE: 2,
    cost: 1e6,
    getExtension: (n) =>
      opts.ext === false || n !== 'EXT_disjoint_timer_query_webgl2'
        ? null
        : { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 },
    createQuery: () => nextId++,
    beginQuery: (_t, q) => {
      if (open !== null) throw new Error('nested query');
      open = q as number;
      lastBegun = open;
      ns.set(open, gl.cost);
      log.push(`b${open}`);
    },
    endQuery: () => {
      open = null;
      log.push('e');
    },
    getQueryParameter: (q, p) =>
      p === 2 ? !hold.has(q as number) && (q !== lastBegun || open === null) : ns.get(q as number),
    getParameter: () => opts.disjoint === true,
  };
  return { gl, log };
}

describe('createGpuTimer', () => {
  it('is null without the extension or without a context', () => {
    expect(createGpuTimer(fakeGl({ ext: false }).gl)).toBeNull();
    expect(createGpuTimer(null)).toBeNull();
    expect(createGpuTimer(undefined)).toBeNull();
  });

  it('is null on WebGL1 (no createQuery)', () => {
    const { gl } = fakeGl();
    expect(createGpuTimer({ ...gl, createQuery: undefined } as unknown as TimerGl)).toBeNull();
  });
});

describe('GpuTimer', () => {
  it('measures a segment per frame and averages over frames', () => {
    const timer = createGpuTimer(fakeGl().gl)!;
    const a = timer.nameIndex('a');
    for (let i = 0; i < 3; i++) {
      timer.newFrame();
      timer.begin(a);
      timer.end();
    }
    timer.newFrame();
    timer.poll();
    const r = timer.take()!;
    expect(r.frameMs).toBeCloseTo(1);
    expect(r.segments).toEqual([{ name: 'a', ms: 1 }]);
    expect(timer.take()).toBeNull();
  });

  it('a nested segment pauses the outer one (one query at a time) and both are counted', () => {
    const { gl, log } = fakeGl();
    const timer = createGpuTimer(gl)!;
    const scene = timer.nameIndex('scene');
    const shadow = timer.nameIndex('shadow');
    timer.newFrame();
    timer.begin(scene);
    timer.begin(shadow);
    timer.end();
    timer.end();
    timer.newFrame();
    expect(log).toEqual(['b0', 'e', 'b1', 'e', 'b2', 'e']);
    timer.poll();
    const r = timer.take()!;
    // scene ran as two stretches around the shadow pass, all in one frame.
    expect(r.segments).toEqual([
      { name: 'scene', ms: 2 },
      { name: 'shadow', ms: 1 },
    ]);
    expect(r.frameMs).toBeCloseTo(3);
  });

  it('a frame counts only once all its segments are read (no partial sums)', () => {
    const { gl } = fakeGl();
    const timer = createGpuTimer(gl)!;
    const a = timer.nameIndex('a');
    timer.newFrame();
    timer.begin(a);
    timer.end();
    timer.begin(a);
    timer.end();
    timer.newFrame();
    gl.hold.add(1);
    timer.poll();
    expect(timer.take()).toBeNull();
    gl.hold.delete(1);
    timer.poll();
    expect(timer.take()!.frameMs).toBeCloseTo(2);
  });

  it('an unfinished frame is not counted even when all its queries are read', () => {
    const timer = createGpuTimer(fakeGl().gl)!;
    timer.newFrame();
    timer.begin(timer.nameIndex('a'));
    timer.end();
    timer.poll();
    expect(timer.take()).toBeNull();
    timer.newFrame();
    timer.poll();
    expect(timer.take()!.frameMs).toBeCloseTo(1);
  });

  it('drops a disjoint reading instead of reporting it', () => {
    const timer = createGpuTimer(fakeGl({ disjoint: true }).gl)!;
    timer.newFrame();
    timer.begin(timer.nameIndex('a'));
    timer.end();
    timer.poll();
    expect(timer.take()).toBeNull();
  });

  it('does not read a query that is still open', () => {
    const timer = createGpuTimer(fakeGl().gl)!;
    timer.newFrame();
    timer.begin(timer.nameIndex('a'));
    timer.poll();
    expect(timer.take()).toBeNull();
  });
});
