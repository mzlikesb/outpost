/**
 * The overview pulled back only as far as needed (#150 12/3, #174 12/3 option 2, #138): a module built
 * on the near row (camera side) or at the left/right ends is on screen in the first view; the far row
 * (solar field side) may be cut a little; the sky still shows on a phone without a wide empty band.
 */
import { describe, expect, it } from 'vitest';
import { BUILDABLE_CELLS, BUILDABLE_KINDS, CELL } from '../../shared/build';
import { HOME_AZIMUTH, overviewPose } from './cameraPath';
import { overviewFov, portraitMix, project, type Vec3 } from './framing';
import {
  GROUND_RADIUS,
  LAYOUT,
  MODEL_BOUNDS,
  OVERVIEW_BOTTOM_UI,
  OVERVIEW_MARGIN,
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

/** HOME_AZIMUTH looks from +z: the near row and the side ends are the cells at cz >= 0. */
const NEAR = BUILDABLE_CELLS.filter((c) => c.cz >= 0);
const FAR = BUILDABLE_CELLS.filter((c) => c.cz < 0);

function freeBottom(w: number, h: number): number {
  return h - (portraitMix(w / h) > 0 ? OVERVIEW_BOTTOM_UI : OVERVIEW_MARGIN.bottom);
}

describe('overview frames the near row and the side ends of the built cells (#174, 12/3)', () => {
  it('HOME_AZIMUTH looks from +z (what NEAR assumes)', () => {
    expect(HOME_AZIMUTH).toBe(0);
  });

  for (const vp of VIEWPORTS) {
    it(`${vp.name}: a module on a near or side-end cell is inside the free area`, () => {
      for (const c of NEAR) {
        for (const p of modulePoints(c.cx, c.cz)) {
          const s = screen(vp.w, vp.h, p);
          expect(s.x, `cell ${c.cx},${c.cz} x`).toBeGreaterThanOrEqual(OVERVIEW_MARGIN.side - 0.5);
          expect(s.x, `cell ${c.cx},${c.cz} x`).toBeLessThanOrEqual(vp.w - OVERVIEW_MARGIN.side + 0.5);
          expect(s.y, `cell ${c.cx},${c.cz} y`).toBeGreaterThanOrEqual(OVERVIEW_MARGIN.top - 0.5);
          expect(s.y, `cell ${c.cx},${c.cz} y`).toBeLessThanOrEqual(freeBottom(vp.w, vp.h) + 0.5);
        }
      }
    });

    it(`${vp.name}: pulled back no further than that: a near or side-end module touches a margin line`, () => {
      // The tightest point sits on a margin line (side, HUD or bottom UI) (inside by at most 2 px): one step closer would cut it.
      let tightest = Infinity;
      for (const c of NEAR) {
        for (const p of modulePoints(c.cx, c.cz)) {
          const s = screen(vp.w, vp.h, p);
          tightest = Math.min(
            tightest,
            s.x - OVERVIEW_MARGIN.side,
            vp.w - OVERVIEW_MARGIN.side - s.x,
            s.y - OVERVIEW_MARGIN.top,
            freeBottom(vp.w, vp.h) - s.y,
          );
        }
      }
      expect(tightest).toBeGreaterThanOrEqual(-0.5);
      expect(tightest).toBeLessThanOrEqual(2);
    });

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

  for (const vp of VIEWPORTS.slice(0, 2)) {
    it(`${vp.name}: the sky shows over the ground, as a thin band (#138)`, () => {
      const edge = screen(vp.w, vp.h, { x: 0, y: 0, z: -GROUND_RADIUS });
      expect(edge.y).toBeGreaterThan(OVERVIEW_MARGIN.top);
      expect(edge.y).toBeLessThanOrEqual(0.32 * vp.h);
    });
  }

  it('placedOverviewPoints: cells on the centre line count as side ends, cells behind it do not', () => {
    const has = (dir: { x: number; z: number }, x: number, z: number) =>
      placedOverviewPoints(dir).some((p) => p.x === x && p.z === z && p.y > 0);
    // From +z: (-4,0) is a side end, (3,3) near, (0,-4) and (3,-3) behind.
    expect(has({ x: 0, z: 1 }, -12, 0)).toBe(true);
    expect(has({ x: 0, z: 1 }, 9, 9)).toBe(true);
    expect(has({ x: 0, z: 1 }, 0, -12)).toBe(false);
    expect(has({ x: 0, z: 1 }, 9, -9)).toBe(false);
    // Turned to look from +x: (4,2) near, (-4,0) behind, (0,4) and (0,-4) side ends.
    expect(has({ x: 1, z: 0 }, 12, 6)).toBe(true);
    expect(has({ x: 1, z: 0 }, -12, 0)).toBe(false);
    expect(has({ x: 1, z: 0 }, 0, 12)).toBe(true);
    expect(has({ x: 1, z: 0 }, 0, -12)).toBe(true);
  });
});
