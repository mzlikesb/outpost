/**
 * The overview pulled back a little (#150 user decision 12/3, #138): a module built on any cell of the
 * ring, the near row and the left/right ends included, is on screen in the first view, and the sky
 * still shows above the ground on a phone.
 */
import { describe, expect, it } from 'vitest';
import { BUILDABLE_CELLS, BUILDABLE_KINDS, CELL } from '../../shared/build';
import { HOME_AZIMUTH, overviewPose } from './cameraPath';
import { overviewFov, portraitMix, project, type Vec3 } from './framing';
import { GROUND_RADIUS, LAYOUT, MODEL_BOUNDS, OVERVIEW_BOTTOM_UI, OVERVIEW_MARGIN, OVERVIEW_TARGET } from './layout';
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

describe('overview frames every buildable cell (#150 12/3)', () => {
  for (const vp of VIEWPORTS) {
    it(`${vp.name}: a module on any cell is inside the free area (sides, under the HUD, over the bottom UI)`, () => {
      const portrait = portraitMix(vp.w / vp.h) > 0;
      const bottom = vp.h - (portrait ? OVERVIEW_BOTTOM_UI : OVERVIEW_MARGIN.bottom);
      for (const c of BUILDABLE_CELLS) {
        for (const p of modulePoints(c.cx, c.cz)) {
          const s = screen(vp.w, vp.h, p);
          expect(s.x, `cell ${c.cx},${c.cz} x`).toBeGreaterThanOrEqual(OVERVIEW_MARGIN.side - 0.5);
          expect(s.x, `cell ${c.cx},${c.cz} x`).toBeLessThanOrEqual(vp.w - OVERVIEW_MARGIN.side + 0.5);
          expect(s.y, `cell ${c.cx},${c.cz} y`).toBeGreaterThanOrEqual(OVERVIEW_MARGIN.top - 0.5);
          expect(s.y, `cell ${c.cx},${c.cz} y`).toBeLessThanOrEqual(bottom + 0.5);
        }
      }
    });
  }

  for (const vp of VIEWPORTS.slice(0, 2)) {
    it(`${vp.name}: the sky still shows (the far edge of the ground is below the HUD line, #138)`, () => {
      const edge = screen(vp.w, vp.h, { x: 0, y: 0, z: -GROUND_RADIUS });
      expect(edge.y).toBeGreaterThan(OVERVIEW_MARGIN.top);
    });
  }
});
