import { describe, expect, it } from 'vitest';
import {
  BUILDABLE_CELLS,
  BUILDABLE_KINDS,
  BUILD_INNER,
  BUILD_OUTER,
  CONFLICT_DISTANCE,
  MAX_PLACED,
  PLACED_TAP_HALF,
  PLACED_RADIUS,
  conflicts,
  type PlacedModule,
} from '../../shared/build';
import { LAYOUT, MODEL_BOUNDS } from './layout';
import {
  PLINTH_CAPACITY,
  PLINTH_HEIGHT,
  PLINTH_RADIUS,
  placedTapBoxes,
  placedTransform,
  plinthInstances,
} from './placed';

const mod = (id: string, cx: number, cz: number, kind: PlacedModule['kind'] = 'comms'): PlacedModule => ({
  id,
  kind,
  cx,
  cz,
  placedAt: 1,
  reqId: `r${id}`,
});

describe('placedTransform: a cell to where the model stands (plan 012 D.4)', () => {
  it('puts the model on the cell centre, on top of the plinth', () => {
    expect(placedTransform(mod('a', 0, 4))).toEqual({ x: 0, y: PLINTH_HEIGHT, z: 12, scale: 3, rotationY: 0 });
    expect(placedTransform(mod('b', -4, 0, 'oxygen'))).toEqual({
      x: -12,
      y: PLINTH_HEIGHT,
      z: 0,
      scale: 3.5,
      rotationY: 0,
    });
    expect(placedTransform(mod('c', 3, -3))).toMatchObject({ x: 9, z: -9 });
  });

  it('never gives -0 (stable keys and equality)', () => {
    const t = placedTransform(mod('a', 0, -4));
    expect(Object.is(t.x, -0)).toBe(false);
  });

  it('uses the base layout scale of the same model, unrotated (the tap box R8 checked is axis-aligned)', () => {
    for (const kind of BUILDABLE_KINDS) {
      const t = placedTransform(mod('a', 0, 4, kind));
      expect(t.scale).toBe(LAYOUT[kind].scale);
      expect(t.rotationY).toBe(0);
    }
  });

  it('every buildable cell lands in the build ring round the generator', () => {
    for (const c of BUILDABLE_CELLS) {
      const t = placedTransform(mod('a', c.cx, c.cz));
      const r = Math.hypot(t.x, t.z);
      expect(r).toBeGreaterThanOrEqual(BUILD_INNER);
      expect(r).toBeLessThanOrEqual(BUILD_OUTER);
    }
  });
});

describe('plinthInstances: the hex plinths, one InstancedMesh (plan 012 D.4, E)', () => {
  it('one instance per placed module, in list order, at its cell', () => {
    const list = [mod('a', 0, 4), mod('b', -4, 0, 'oxygen'), mod('c', 2, -4)];
    const inst = plinthInstances(list);
    expect(inst).toHaveLength(3);
    expect(inst.map((t) => [t.x, t.z])).toEqual([
      [0, 12],
      [-12, 0],
      [6, -12],
    ]);
  });

  it('is empty for no modules', () => {
    expect(plinthInstances([])).toEqual([]);
  });

  it('a unit hex scaled to the plinth: on the ground, its top where the model stands, never rotated', () => {
    const [t] = plinthInstances([mod('a', 0, 4)]);
    expect(t).toEqual({
      x: 0,
      y: PLINTH_HEIGHT / 2,
      z: 12,
      rx: 0,
      ry: 0,
      rz: 0,
      sx: PLINTH_RADIUS,
      sy: PLINTH_HEIGHT,
      sz: PLINTH_RADIUS,
    });
  });

  it('the same for both kinds (one shared plinth)', () => {
    const [o] = plinthInstances([mod('a', 0, 4, 'oxygen')]);
    const [c] = plinthInstances([mod('a', 0, 4, 'comms')]);
    expect(o).toEqual(c);
  });

  it('holds the most modules that can stand', () => {
    expect(PLINTH_CAPACITY).toBe(MAX_PLACED);
  });

  it('never fills more plinths than it holds (a placed message is appended without a cap check)', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => mod(`m${i}`, 0, 4, 'oxygen'));
    expect(plinthInstances(many(PLINTH_CAPACITY - 1))).toHaveLength(PLINTH_CAPACITY - 1);
    expect(plinthInstances(many(PLINTH_CAPACITY))).toHaveLength(PLINTH_CAPACITY);
    expect(plinthInstances(many(PLINTH_CAPACITY + 1))).toHaveLength(PLINTH_CAPACITY);
  });

  it('is wider than either model and stays inside its own footprint (two plinths never touch)', () => {
    for (const kind of BUILDABLE_KINDS) {
      const b = MODEL_BOUNDS[kind];
      expect(PLINTH_RADIUS).toBeGreaterThanOrEqual(Math.max(b.halfX, b.halfZ) * LAYOUT[kind].scale);
    }
    expect(PLINTH_RADIUS).toBeLessThanOrEqual(PLACED_RADIUS);
    expect(PLINTH_RADIUS * 2).toBeLessThan(CONFLICT_DISTANCE);
  });

  it('is low: a plinth, not a platform', () => {
    expect(PLINTH_HEIGHT).toBeGreaterThan(0);
    expect(PLINTH_HEIGHT).toBeLessThanOrEqual(0.25);
  });

  it('two diagonal neighbours (allowed together) keep their plinths apart', () => {
    const a = mod('a', 0, 4);
    const b = mod('b', 1, 3);
    expect(conflicts(a, b)).toBe(false);
    const [pa, pb] = plinthInstances([a, b]);
    expect(Math.hypot(pa!.x - pb!.x, pa!.z - pb!.z)).toBeGreaterThan(PLINTH_RADIUS * 2);
  });
});

describe('placed module tap boxes (#174 QA: a wide box must not steal a base module tap)', () => {
  it('each kind has a body box the size of the model and a wider margin box', () => {
    for (const kind of BUILDABLE_KINDS) {
      const s = LAYOUT[kind].scale;
      const [body, margin] = placedTapBoxes(kind);
      expect(body).toEqual({
        part: 'body',
        halfX: MODEL_BOUNDS[kind].halfX * s,
        halfZ: MODEL_BOUNDS[kind].halfZ * s,
        height: MODEL_BOUNDS[kind].height * s,
      });
      expect(margin).toEqual({
        part: 'margin',
        halfX: PLACED_TAP_HALF[kind].x,
        halfZ: PLACED_TAP_HALF[kind].z,
        height: LAYOUT[kind].tapHeight * s,
      });
      expect(body!.halfX).toBeLessThan(margin!.halfX);
      expect(body!.halfZ).toBeLessThan(margin!.halfZ);
    }
  });
});
