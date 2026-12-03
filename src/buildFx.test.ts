import { describe, expect, it } from 'vitest';
import type { PlacedModule } from '../shared/build';
import {
  DROP_HEIGHT,
  DROP_MS,
  FX_KEEP_MS,
  LAND_MS,
  LAND_PUNCH,
  SINK_DEPTH,
  SINK_MS,
  landPose,
  moverPose,
  newFx,
  presenceText,
  pushBuildFx,
  mergePresence,
  sinkPose,
  type BuildFx,
  type Pose,
} from './buildFx';

/** The landing and demolish motions (plan 012 D.1, D.2) and the "someone built" toast (D.2). Pure. */

const pose = (): Pose => ({ dy: 0, scale: 1 });
const m = (id: string, kind: 'comms' | 'oxygen' = 'comms'): PlacedModule => ({
  id,
  kind,
  cx: 0,
  cz: 4,
  placedAt: 0,
  reqId: `r${id}`,
});

describe('landPose', () => {
  it('starts up in the air at full size and ends on the ground at full size', () => {
    expect(landPose(0, pose())).toEqual({ dy: DROP_HEIGHT, scale: 1 });
    expect(landPose(LAND_MS, pose())).toEqual({ dy: 0, scale: 1 });
    expect(landPose(LAND_MS + 5000, pose())).toEqual({ dy: 0, scale: 1 });
  });

  it('before it starts it is still up in the air (a frame can come before the message time)', () => {
    expect(landPose(-16, pose())).toEqual({ dy: DROP_HEIGHT, scale: 1 });
  });

  it('falls the whole way by DROP_MS, faster and faster (gravity), never below the ground', () => {
    let prevDy = DROP_HEIGHT;
    let prevStep = 0;
    for (let t = 10; t <= DROP_MS; t += 10) {
      const p = landPose(t, pose());
      expect(p.dy).toBeLessThanOrEqual(prevDy);
      expect(p.dy).toBeGreaterThanOrEqual(0);
      const stepDown = prevDy - p.dy;
      expect(stepDown).toBeGreaterThanOrEqual(prevStep - 1e-9);
      prevStep = stepDown;
      prevDy = p.dy;
    }
    expect(landPose(DROP_MS, pose()).dy).toBe(0);
  });

  it('punches after touching down: up to LAND_PUNCH, never past it, back to 1', () => {
    let peak = 1;
    for (let t = DROP_MS; t <= LAND_MS; t += 5) {
      const p = landPose(t, pose());
      expect(p.dy).toBe(0);
      expect(p.scale).toBeGreaterThanOrEqual(1);
      expect(p.scale).toBeLessThanOrEqual(LAND_PUNCH);
      peak = Math.max(peak, p.scale);
    }
    expect(peak).toBeGreaterThan(1 + (LAND_PUNCH - 1) * 0.9);
    expect(landPose(DROP_MS - 1, pose()).scale).toBe(1);
  });

  it('writes into the given object and returns it (no allocation per frame)', () => {
    const out = pose();
    expect(landPose(100, out)).toBe(out);
  });
});

describe('sinkPose', () => {
  it('shrinks and sinks from full size on the ground, steadily, and is gone at SINK_MS', () => {
    expect(sinkPose(0, pose())).toEqual({ dy: 0, scale: 1 });
    let prev = { dy: 0, scale: 1 };
    for (let t = 20; t < SINK_MS; t += 20) {
      const p = { ...sinkPose(t, pose()) };
      expect(p.scale).toBeLessThan(prev.scale);
      expect(p.scale).toBeGreaterThan(0);
      expect(p.dy).toBeLessThan(prev.dy);
      expect(p.dy).toBeGreaterThan(-SINK_DEPTH);
      prev = p;
    }
    expect(sinkPose(SINK_MS, pose())).toEqual({ dy: -SINK_DEPTH, scale: 0 });
    expect(sinkPose(SINK_MS + 1000, pose())).toEqual({ dy: -SINK_DEPTH, scale: 0 });
    expect(sinkPose(-16, pose())).toEqual({ dy: 0, scale: 1 });
  });

  it('writes into the given object', () => {
    const out = pose();
    expect(sinkPose(100, out)).toBe(out);
  });
});

describe('pushBuildFx / newFx', () => {
  const land = (seq: number, at: number, mine = false): BuildFx => ({
    seq,
    type: 'land',
    module: m(`m${seq}`),
    mine,
    at,
  });

  it('appends with the next seq and drops what finished playing long ago', () => {
    let list: readonly BuildFx[] = [];
    list = pushBuildFx(list, { type: 'land', module: m('a'), mine: false }, 0);
    list = pushBuildFx(list, { type: 'sink', module: m('b'), mine: false }, 100);
    expect(list.map((f) => [f.seq, f.type, f.module.id, f.at])).toEqual([
      [1, 'land', 'a', 0],
      [2, 'sink', 'b', 100],
    ]);
    // FX_KEEP_MS after the first, it is dropped; the second is still kept one ms before its own limit.
    list = pushBuildFx(list, { type: 'land', module: m('c'), mine: true }, FX_KEEP_MS);
    expect(list.map((f) => f.seq)).toEqual([2, 3]);
    list = pushBuildFx(list, { type: 'land', module: m('d'), mine: true }, FX_KEEP_MS + 99);
    expect(list.map((f) => f.seq)).toEqual([2, 3, 4]);
  });

  it('keeps every motion playing long enough', () => {
    expect(FX_KEEP_MS).toBeGreaterThan(Math.max(LAND_MS, SINK_MS));
  });

  it('newFx lists only the events after the previous list (for the scene and the camera shake)', () => {
    const a = [land(1, 0), land(2, 10, true)];
    expect(newFx(a, a)).toEqual([]);
    const b = [...a, land(3, 20, true)];
    expect(newFx(a, b).map((f) => f.seq)).toEqual([3]);
    expect(newFx([], a).map((f) => f.seq)).toEqual([1, 2]);
    // Older ones trimmed from the front are not new.
    expect(newFx(b, [land(3, 20, true)])).toEqual([]);
  });
});

describe('the "someone built" toast (D.2)', () => {
  it('one: the module and the verb', () => {
    const p = mergePresence(null, 'built', 'comms', 0, false);
    expect(presenceText(p)).toBe('누군가 통신탑을 지었어요');
    expect(presenceText(mergePresence(null, 'demolished', 'oxygen', 0, false))).toBe('누군가 산소 탱크를 철거했어요');
  });

  it('two in a row while the toast is still up merge into one line', () => {
    const p1 = mergePresence(null, 'built', 'comms', 0, false);
    const p2 = mergePresence(p1, 'built', 'comms', 100, true);
    expect(presenceText(p2)).toBe('누군가 통신탑 2개를 지었어요');
    const p3 = mergePresence(p2, 'built', 'oxygen', 200, true);
    expect(presenceText(p3)).toBe('누군가 모듈 3개를 지었어요');
    expect(
      presenceText(
        mergePresence(mergePresence(null, 'demolished', 'oxygen', 0, false), 'demolished', 'oxygen', 1, true),
      ),
    ).toBe('누군가 산소 탱크 2개를 철거했어요');
  });

  it('does not merge once its toast is gone or replaced, nor across verbs', () => {
    const p1 = mergePresence(null, 'built', 'comms', 0, false);
    expect(presenceText(mergePresence(p1, 'built', 'comms', 100, false))).toBe('누군가 통신탑을 지었어요');
    expect(presenceText(mergePresence(p1, 'demolished', 'comms', 100, true))).toBe('누군가 통신탑을 철거했어요');
  });
});

describe('prefers-reduced-motion (no fall, punch or sink)', () => {
  it('a landing is at rest from the first frame', () => {
    for (const t of [-16, 0, 1, DROP_MS / 2, DROP_MS, (DROP_MS + LAND_MS) / 2, LAND_MS])
      expect(landPose(t, pose(), true)).toEqual({ dy: 0, scale: 1 });
  });

  it('a demolished module is gone from the first frame', () => {
    for (const t of [-16, 0, 1, SINK_MS / 2, SINK_MS])
      expect(sinkPose(t, pose(), true)).toEqual({ dy: -SINK_DEPTH, scale: 0 });
  });

  it('without the flag nothing changes', () => {
    expect(landPose(0, pose(), false)).toEqual({ dy: DROP_HEIGHT, scale: 1 });
    expect(sinkPose(0, pose(), false)).toEqual({ dy: 0, scale: 1 });
  });
});

describe('moverPose: a module is moved only by its own live motion (Codex #176)', () => {
  const ev = (seq: number, type: 'land' | 'sink', id: string, at: number): BuildFx => ({
    seq,
    type,
    module: m(id),
    mine: false,
    at,
  });

  it('a module whose motion was trimmed away (or never had one) is at rest', () => {
    // a's landing was cut by pushBuildFx while the tab was hidden; only b's event is left.
    expect(moverPose([ev(2, 'land', 'b', 0)], 'a', 100, false, pose())).toEqual({ dy: 0, scale: 1 });
    expect(moverPose([], 'a', 100, false, pose())).toEqual({ dy: 0, scale: 1 });
  });

  it('its own event drives it; the newest of its events wins', () => {
    expect(moverPose([ev(1, 'land', 'a', 0)], 'a', 0, false, pose())).toEqual({ dy: DROP_HEIGHT, scale: 1 });
    expect(moverPose([ev(1, 'land', 'a', 0), ev(2, 'sink', 'a', 0)], 'a', SINK_MS, false, pose())).toEqual({
      dy: -SINK_DEPTH,
      scale: 0,
    });
    expect(moverPose([ev(1, 'land', 'a', 0)], 'a', 0, true, pose())).toEqual({ dy: 0, scale: 1 });
  });
});
