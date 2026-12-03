/**
 * How far the overview pulls back for built modules (#150 12/3, #174 12/3, #138):
 * - wide screens: a module on the near row (camera side) or at the left/right ends is on screen;
 * - portrait phones: only the front row is framed, the side ends and the far row may be cut, and the
 *   camera stays within 10% of the overview before building (`13a94d4`);
 * - the sky still shows over the ground on a phone.
 */
import { describe, expect, it } from 'vitest';
import { BUILDABLE_CELLS, BUILDABLE_KINDS, CELL } from '../../shared/build';
import { HOME_AZIMUTH, overviewDirAt, overviewPose } from './cameraPath';
import { liftedFit, overviewFov, portraitMix, project, type Vec3 } from './framing';
import {
  FLOOR_RING_POINTS,
  FRONT_ROW_DEPTH,
  GROUND_RADIUS,
  LABEL_POINTS,
  LAYOUT,
  MODEL_BOUNDS,
  OVERVIEW_BOTTOM_UI,
  OVERVIEW_MARGIN,
  OVERVIEW_POINTS,
  OVERVIEW_TARGET,
  placedOverviewPoints,
} from './layout';
import { PLINTH_HEIGHT } from './placed';

const VIEWPORTS = [
  { name: 'phone 390x844', w: 390, h: 844 },
  { name: 'phone browser 390x664', w: 390, h: 664 },
  { name: 'PC 1280x800', w: 1280, h: 800 },
] as const;

/** A built module's footprint corners and top on `cell`, as it stands (model bounds, on the plinth). */
function modulePoints(cx: number, cz: number): Vec3[] {
  return BUILDABLE_KINDS.flatMap((kind) => {
    const b = MODEL_BOUNDS[kind];
    const s = LAYOUT[kind].scale;
    const x = cx * CELL;
    const z = cz * CELL;
    return [
      { x: x - b.halfX * s, y: 0, z },
      { x: x + b.halfX * s, y: 0, z },
      { x, y: 0, z: z - b.halfZ * s },
      { x, y: 0, z: z + b.halfZ * s },
      { x, y: b.height * s + PLINTH_HEIGHT, z },
    ];
  });
}

function screen(w: number, h: number, p: Vec3) {
  const fov = overviewFov(w / h);
  const pose = overviewPose(HOME_AZIMUTH, fov, w, h);
  const n = project(
    {
      target: OVERVIEW_TARGET,
      dir: pose.dir,
      fovDeg: fov,
      width: w,
      height: h,
      margin: OVERVIEW_MARGIN,
      lift: pose.lift,
    },
    pose.distance,
    p,
  );
  return { x: ((n.x + 1) / 2) * w, y: ((1 - n.y) / 2) * h };
}

/** HOME_AZIMUTH looks from +z: the near row and the side ends are the cells at cz >= 0, the front row cz = 4. */
const NEAR = BUILDABLE_CELLS.filter((c) => c.cz >= 0);
const FRONT = BUILDABLE_CELLS.filter((c) => c.cz * CELL >= FRONT_ROW_DEPTH);
const FAR = BUILDABLE_CELLS.filter((c) => c.cz < 0);
const PHONES = [VIEWPORTS[0], VIEWPORTS[1]] as const;
const PC = VIEWPORTS[2];

function freeBottom(w: number, h: number): number {
  return h - (portraitMix(w / h) > 0 ? OVERVIEW_BOTTOM_UI : OVERVIEW_MARGIN.bottom);
}

function insideFree(vp: { w: number; h: number }, cells: readonly { cx: number; cz: number }[]) {
  for (const c of cells) {
    for (const p of modulePoints(c.cx, c.cz)) {
      const s = screen(vp.w, vp.h, p);
      expect(s.x, `cell ${c.cx},${c.cz} x`).toBeGreaterThanOrEqual(OVERVIEW_MARGIN.side - 0.5);
      expect(s.x, `cell ${c.cx},${c.cz} x`).toBeLessThanOrEqual(vp.w - OVERVIEW_MARGIN.side + 0.5);
      expect(s.y, `cell ${c.cx},${c.cz} y`).toBeGreaterThanOrEqual(OVERVIEW_MARGIN.top - 0.5);
      expect(s.y, `cell ${c.cx},${c.cz} y`).toBeLessThanOrEqual(freeBottom(vp.w, vp.h) + 0.5);
    }
  }
}

/** The portrait overview before building (`13a94d4`): the same fit without any built cell. */
function distanceBefore(w: number, h: number): number {
  const fovDeg = overviewFov(w / h);
  const spec = {
    target: OVERVIEW_TARGET,
    dir: overviewDirAt(HOME_AZIMUTH, portraitMix(w / h)),
    fovDeg,
    width: w,
    height: h,
    margin: {
      side: Math.max(OVERVIEW_MARGIN.side, Math.ceil(w * 0.045)),
      top: OVERVIEW_MARGIN.top,
      bottom: OVERVIEW_BOTTOM_UI,
    },
  };
  return liftedFit(spec, [...OVERVIEW_POINTS, ...LABEL_POINTS], FLOOR_RING_POINTS).distance;
}

describe('overview and built cells (#174, 12/3)', () => {
  it('HOME_AZIMUTH looks from +z (what NEAR and FRONT assume)', () => {
    expect(HOME_AZIMUTH).toBe(0);
    expect(FRONT.map((c) => c.cz)).toEqual(FRONT.map(() => 4));
    expect(FRONT.length).toBeGreaterThan(0);
  });

  it(`${PC.name}: a module on a near or side-end cell is inside the free area`, () => {
    insideFree(PC, NEAR);
  });

  it(`${PC.name}: pulled back no further than that: a near or side-end module touches a margin line`, () => {
    let tightest = Infinity;
    for (const c of NEAR) {
      for (const p of modulePoints(c.cx, c.cz)) {
        const s = screen(PC.w, PC.h, p);
        tightest = Math.min(
          tightest,
          s.x - OVERVIEW_MARGIN.side,
          PC.w - OVERVIEW_MARGIN.side - s.x,
          s.y - OVERVIEW_MARGIN.top,
          freeBottom(PC.w, PC.h) - s.y,
        );
      }
    }
    expect(tightest).toBeGreaterThanOrEqual(-0.5);
    expect(tightest).toBeLessThanOrEqual(2);
  });

  for (const vp of PHONES) {
    it(`${vp.name}: a module on the front row is inside the free area`, () => {
      insideFree(vp, FRONT);
    });

    it(`${vp.name}: the camera stays within 10% of the overview before building`, () => {
      const before = distanceBefore(vp.w, vp.h);
      const now = overviewPose(HOME_AZIMUTH, overviewFov(vp.w / vp.h), vp.w, vp.h).distance;
      expect(now).toBeGreaterThanOrEqual(before - 1e-6);
      expect(now).toBeLessThanOrEqual(before * 1.1);
    });
  }

  for (const vp of VIEWPORTS) {
    it(`${vp.name}: a far-row module may be cut, but its foot is still on screen`, () => {
      for (const c of FAR) {
        const s = screen(vp.w, vp.h, { x: c.cx * CELL, y: 0, z: c.cz * CELL });
        expect(s.x).toBeGreaterThan(0);
        expect(s.x).toBeLessThan(vp.w);
        expect(s.y).toBeGreaterThan(0);
        expect(s.y).toBeLessThan(vp.h);
      }
    });
  }

  it(`${PHONES[0].name}: the sky shows over the ground, as a thin band (#138)`, () => {
    const edge = screen(PHONES[0].w, PHONES[0].h, { x: 0, y: 0, z: -GROUND_RADIUS });
    expect(edge.y).toBeGreaterThan(OVERVIEW_MARGIN.top);
    expect(edge.y).toBeLessThanOrEqual(0.32 * PHONES[0].h);
  });

  it('placedOverviewPoints: side ends on the centre line, the front row from the ring inner radius', () => {
    const has = (dir: { x: number; z: number }, x: number, z: number, minDepth?: number) =>
      placedOverviewPoints(dir, minDepth).some((p) => p.x === x && p.z === z && p.y > 0);
    // Wide screens, from +z: (-4,0) is a side end, (3,3) near, (0,-4) and (3,-3) behind.
    expect(has({ x: 0, z: 1 }, -12, 0)).toBe(true);
    expect(has({ x: 0, z: 1 }, 9, 9)).toBe(true);
    expect(has({ x: 0, z: 1 }, 0, -12)).toBe(false);
    expect(has({ x: 0, z: 1 }, 9, -9)).toBe(false);
    // Turned to look from +x: (4,2) near, (-4,0) behind, (0,4) and (0,-4) side ends.
    expect(has({ x: 1, z: 0 }, 12, 6)).toBe(true);
    expect(has({ x: 1, z: 0 }, -12, 0)).toBe(false);
    expect(has({ x: 1, z: 0 }, 0, 12)).toBe(true);
    expect(has({ x: 1, z: 0 }, 0, -12)).toBe(true);
    // Portrait, from +z: the front row (depth 12) only; (3,3) at depth 9 and the side ends are out.
    expect(has({ x: 0, z: 1 }, 0, 12, FRONT_ROW_DEPTH)).toBe(true);
    expect(has({ x: 0, z: 1 }, 6, 12, FRONT_ROW_DEPTH)).toBe(true);
    expect(has({ x: 0, z: 1 }, 9, 9, FRONT_ROW_DEPTH)).toBe(false);
    expect(has({ x: 0, z: 1 }, -12, 0, FRONT_ROW_DEPTH)).toBe(false);
  });
});
