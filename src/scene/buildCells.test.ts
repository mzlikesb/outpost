/**
 * `shared/build.ts` keeps the buildable cells as a literal table so the Worker needs nothing from
 * `src/scene/` (plan 012 A.2). This test recomputes the table from the scene layout with the same
 * clearances (R8). Move a module, a panel, a rock or a part spot and it says which cells to change;
 * then `shared/build.test.ts` says whether `MAX_PLACED` still holds.
 */
import { describe, expect, it } from 'vitest';
import {
  BUILDABLE_CELLS,
  BUILDABLE_KINDS,
  BUILD_INNER,
  BUILD_OUTER,
  CELL,
  MODULE_CLEARANCE,
  PANEL_CLEARANCE,
  PART_CLEARANCE,
  PART_TAP_HALF,
  PLACED_TAP_HALF,
  ROCK_CLEARANCE,
  cellCenter,
  type Cell,
} from '../../shared/build';
import { PART_SPOTS } from '../../shared/parts';
import { MODULE_IDS } from '../../shared/protocol';
import { LAYOUT, MODEL_BOUNDS } from './layout';
import { PANELS } from './panels';
import { PROP_KEEP_OUT } from './scatter';

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Each base module's footprint circle: model bounds at its scale. */
const MODULE_CIRCLES = MODULE_IDS.map((id) => ({
  x: LAYOUT[id].x,
  z: LAYOUT[id].z,
  r: Math.max(MODEL_BOUNDS[id].halfX, MODEL_BOUNDS[id].halfZ) * LAYOUT[id].scale,
}));

/** Why a cell cannot be built on (null when it can). */
function blockedBy(c: Cell): string | null {
  const p = cellCenter(c);
  const r = Math.hypot(p.x, p.z);
  if (r < BUILD_INNER || r > BUILD_OUTER) return 'outside the ring';
  for (const m of MODULE_CIRCLES) if (dist(p, m) < m.r + MODULE_CLEARANCE) return 'a base module';
  for (const q of PANELS) if (dist(p, q) < q.r + PANEL_CLEARANCE) return 'a panel';
  for (const k of PROP_KEEP_OUT) if (dist(p, k) < k.r + ROCK_CLEARANCE) return 'a rock';
  for (const kind of BUILDABLE_KINDS) {
    const h = PLACED_TAP_HALF[kind];
    for (const [sx, sz] of PART_SPOTS) {
      const gap = Math.max(Math.abs(p.x - sx) - h.x - PART_TAP_HALF, Math.abs(p.z - sz) - h.z - PART_TAP_HALF);
      if (gap < PART_CLEARANCE) return 'a part spot';
    }
  }
  return null;
}

describe('BUILDABLE_CELLS (plan 012 A.2, R8)', () => {
  it('is what the scene layout gives, in the same order (cx, then cz)', () => {
    const n = Math.ceil(BUILD_OUTER / CELL);
    const computed: Cell[] = [];
    for (let cx = -n; cx <= n; cx++)
      for (let cz = -n; cz <= n; cz++) if (!blockedBy({ cx, cz })) computed.push({ cx, cz });
    expect(BUILDABLE_CELLS).toEqual(computed);
  });

  it('PLACED_TAP_HALF is the base layout tap box of the same model at its scale, not rotated', () => {
    for (const kind of BUILDABLE_KINDS) {
      const l = LAYOUT[kind];
      expect(l.rotationY).toBe(0);
      expect(PLACED_TAP_HALF[kind].x).toBeCloseTo(l.tapHalf[0] * l.scale, 6);
      expect(PLACED_TAP_HALF[kind].z).toBeCloseTo(l.tapHalf[2] * l.scale, 6);
    }
  });
});
