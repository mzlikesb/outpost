import { describe, expect, it } from 'vitest';
import { BUILD_OUTER, BUILDABLE_CELLS, cellCenter } from '../../shared/build';
import {
  AIM_OFFSET_PX,
  AIM_SLACK_PX,
  EDGE_PX,
  GHOST_GRAB_PX,
  buildInsets,
  chipLayout,
  chipRects,
} from '../ui/buildGesture';
import {
  ACTION_NONE,
  ACTION_ROTATE,
  ACTION_TOUCH_ROTATE,
  BUILD_POLAR,
  GHOST_ANCHOR_Y,
  GHOST_TOP_Y,
  buildLocks,
  buildPose,
  buildScreen,
} from './buildPose';
import { HOME_AZIMUTH } from './cameraPath';
import { overviewFov } from './framing';

/** tasks R3: a phone, a real phone browser (address bar, home indicator), a PC. */
const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844, safe: 0 },
  { name: '390x664 + safe 34', width: 390, height: 664, safe: 34 },
  { name: '1280x800', width: 1280, height: 800, safe: 0 },
  // Tall, narrow phones: the fit is limited by width, so the camera is far (over 80) yet valid (#194).
  { name: '320x740', width: 320, height: 740, safe: 0 },
  { name: '360x800', width: 360, height: 800, safe: 0 },
  { name: '390x900', width: 390, height: 900, safe: 0 },
  { name: '320x900', width: 320, height: 900, safe: 0 },
] as const;

/** Every 7.5 degrees, and the overview's own azimuth. */
const AZIMUTHS = [...Array.from({ length: 48 }, (_, i) => (i / 48) * Math.PI * 2), HOME_AZIMUTH];

const ring = (r: number, y: number) =>
  Array.from({ length: 64 }, (_, i) => {
    const a = (i / 64) * Math.PI * 2;
    return { x: Math.sin(a) * r, y, z: Math.cos(a) * r };
  });

describe.each(VIEWPORTS)('build view framing on $name (R3)', ({ width, height, safe }) => {
  const fov = overviewFov(width / height);
  const pose = buildPose(fov, width, height, safe);
  const ins = buildInsets(width, height, safe);

  it('keeps the overview field of view and the fixed tilt', () => {
    expect(pose.fov).toBe(fov);
    expect(pose.polar).toBe(BUILD_POLAR);
    expect(pose.distance).toBeGreaterThan(0);
  });

  it('every cell, its 44 px ghost circle and its chips stay inside the free area at every azimuth', () => {
    for (const az of AZIMUTHS) {
      for (const cell of BUILDABLE_CELLS) {
        const c = cellCenter(cell);
        const foot = buildScreen(pose, az, ins, { x: c.x, y: 0, z: c.z });
        const anchor = buildScreen(pose, az, ins, { x: c.x, y: GHOST_ANCHOR_Y, z: c.z });
        const top = buildScreen(pose, az, ins, { x: c.x, y: GHOST_TOP_Y, z: c.z });
        // Sides: the grab circle round the ghost.
        expect(anchor.x - GHOST_GRAB_PX).toBeGreaterThanOrEqual(0);
        expect(anchor.x + GHOST_GRAB_PX).toBeLessThanOrEqual(width);
        // Bottom: the ghost circle and its foot clear the open tray.
        expect(anchor.y + GHOST_GRAB_PX).toBeLessThanOrEqual(ins.trayTop);
        expect(foot.y).toBeLessThanOrEqual(ins.trayTop);
        // Top: the ghost stays under the HUD.
        expect(top.y).toBeGreaterThanOrEqual(ins.hudBottom);
        // Aiming at the cell keeps the finger above the cancel band.
        expect(foot.y + AIM_OFFSET_PX + AIM_SLACK_PX).toBeLessThanOrEqual(ins.bandTop);
        // Chips (flipped or not, pushed in or not) stay on screen, under the HUD, over the tray.
        for (const r of chipRects(chipLayout(top, foot, ins))) {
          expect(r.left).toBeGreaterThanOrEqual(EDGE_PX);
          expect(r.right).toBeLessThanOrEqual(width - EDGE_PX);
          expect(r.top).toBeGreaterThanOrEqual(ins.hudBottom);
          expect(r.bottom).toBeLessThanOrEqual(ins.trayTop);
        }
      }
    }
  });

  it('the whole 14.5 ring: lowest point leaves 72 + 24 px over the band, highest is under the HUD', () => {
    for (const az of [0, HOME_AZIMUTH, 2]) {
      const ys = ring(BUILD_OUTER, 0).map((p) => buildScreen(pose, az, ins, p).y);
      const xs = ring(BUILD_OUTER, 0).map((p) => buildScreen(pose, az, ins, p).x);
      expect(Math.max(...ys) + AIM_OFFSET_PX + AIM_SLACK_PX).toBeLessThanOrEqual(ins.bandTop);
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(ins.hudBottom);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(GHOST_GRAB_PX);
      expect(Math.max(...xs)).toBeLessThanOrEqual(width - GHOST_GRAB_PX);
    }
  });

  it('turning round does not move the ring on screen (a circle round the look-at axis)', () => {
    const lowest = (az: number) => Math.max(...ring(BUILD_OUTER, 0).map((p) => buildScreen(pose, az, ins, p).y));
    expect(lowest(1.3)).toBeCloseTo(lowest(HOME_AZIMUTH), 0);
  });

  it('uses the room: the ring is not drawn tiny (cells at least 20 px apart)', () => {
    const a = buildScreen(pose, HOME_AZIMUTH, ins, { x: 0, y: 0, z: -12 });
    const b = buildScreen(pose, HOME_AZIMUTH, ins, { x: 3, y: 0, z: -12 });
    // A 320 px wide phone is width-limited: the cells cannot be 20 px apart there, 18 is its share.
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(Math.min(20, width / 17));
  });
});

describe('build view fails where it should (boundary of the fit)', () => {
  it('a bigger safe area pushes the ring up, keeping the band rule', () => {
    const fov = overviewFov(390 / 664);
    const a = buildPose(fov, 390, 664, 0);
    const b = buildPose(fov, 390, 664, 34);
    const lowY = (p: typeof a, safe: number) =>
      Math.max(...ring(BUILD_OUTER, 0).map((q) => buildScreen(p, 0, buildInsets(390, 664, safe), q).y));
    expect(lowY(b, 34)).toBeLessThan(lowY(a, 0));
    expect(lowY(b, 34) + AIM_OFFSET_PX + AIM_SLACK_PX).toBeLessThanOrEqual(buildInsets(390, 664, 34).bandTop);
  });
});

describe('buildLocks (C.2: turn round only)', () => {
  it('pins tilt and distance and leaves only rotate on one finger / left button', () => {
    const pose = { fov: 62, polar: BUILD_POLAR, distance: 58, lift: 0.03 };
    expect(buildLocks(pose)).toEqual({
      minPolarAngle: BUILD_POLAR,
      maxPolarAngle: BUILD_POLAR,
      minDistance: 58,
      maxDistance: 58,
      mouseButtons: { left: ACTION_ROTATE, middle: ACTION_NONE, right: ACTION_NONE, wheel: ACTION_NONE },
      touches: { one: ACTION_TOUCH_ROTATE, two: ACTION_NONE, three: ACTION_NONE },
    });
  });
});

/** #173: low, wide screens (a phone on its side). The camera must look at the base, not the sky. */
describe.each([
  { name: '667x320', width: 667, height: 320, safe: 0 },
  { name: '844x390', width: 844, height: 390, safe: 0 },
  { name: '932x430', width: 932, height: 430, safe: 0 },
  { name: '1280x500', width: 1280, height: 500, safe: 0 },
  { name: '667x375 + safe 21', width: 667, height: 375, safe: 21 },
])('build view on a low screen $name (#173)', ({ width, height, safe }) => {
  const pose = buildPose(overviewFov(width / height), width, height, safe);
  const ins = buildInsets(width, height, safe);
  const screen = (az: number) => ring(BUILD_OUTER, 0).map((p) => buildScreen(pose, az, ins, p));

  it('has a finite, near camera (not the 400 search ceiling)', () => {
    expect(pose.distance).toBeLessThan(150);
    expect(Number.isFinite(pose.lift)).toBe(true);
    expect(pose.lift).toBeGreaterThanOrEqual(0);
  });

  it('the whole 14.5 ring (top, bottom, left, right) is on screen at every azimuth', () => {
    for (const az of AZIMUTHS) {
      const pts = screen(az);
      expect(Math.min(...pts.map((q) => q.x))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...pts.map((q) => q.x))).toBeLessThanOrEqual(width);
      expect(Math.min(...pts.map((q) => q.y))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...pts.map((q) => q.y))).toBeLessThanOrEqual(height - safe);
    }
  });

  it('the ring is not drawn tiny (cells at least 10 px apart)', () => {
    const a = buildScreen(pose, HOME_AZIMUTH, ins, { x: 0, y: 0, z: -12 });
    const b = buildScreen(pose, HOME_AZIMUTH, ins, { x: 3, y: 0, z: -12 });
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(10);
  });
});

describe('build view on the three reference viewports is unchanged by the low-screen fallback (#173)', () => {
  it('keeps the usual tilt', () => {
    for (const [w, h, s] of [
      [390, 844, 0],
      [390, 664, 34],
      [1280, 800, 0],
      [320, 740, 0],
    ] as const) {
      expect(buildPose(overviewFov(w / h), w, h, s).polar).toBe(BUILD_POLAR);
    }
  });
});
