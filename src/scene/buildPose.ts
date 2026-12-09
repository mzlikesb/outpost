/**
 * The build view (plan 012 C.2, tasks R3): the camera while the tray is open. It looks at the
 * generator from a fixed tilt and distance with a fixed screen lift, so turning it round (the only
 * move allowed) leaves the ring of buildable cells exactly where it is on screen. The pose is fitted
 * so every cell, its ghost, the ghost's chips and the finger aiming at it stay clear of the HUD, the
 * open tray, the cancel band and the screen sides. Pure math, unit tested on three viewports.
 */
import { BUILD_OUTER } from '../../shared/build';
import {
  AIM_OFFSET_PX,
  AIM_SLACK_PX,
  BAND_HEIGHT_PX,
  EDGE_PX,
  GHOST_GRAB_PX,
  HUD_BOTTOM_PX,
  TRAY_RESERVE_PX,
  type BuildInsets,
  type Pt,
} from '../ui/buildGesture';
import { liftedFit, project, type FrameSpec, type Vec3 } from './framing';
import { OVERVIEW_TARGET } from './layout';

/** Polar angle (from straight up) of the build view: steeper than the overview, so the ring reads as a ring. */
export const BUILD_POLAR = (40 * Math.PI) / 180;
/** Ghost heights (world): its grab point and its top, where the chips hang. */
export const GHOST_ANCHOR_Y = 1;
export const GHOST_TOP_Y = 2.6;

/** Camera direction for `azimuth`, same convention as `cameraPath.overviewDirAt`. */
function dirAt(azimuth: number, polar: number): Vec3 {
  return { x: Math.sin(azimuth) * Math.sin(polar), y: Math.cos(polar), z: Math.cos(azimuth) * Math.sin(polar) };
}

/** The ring of buildable cells at ground, grab-point and top heights: what must stay clear. */
function ringPoints(): Vec3[] {
  const pts: Vec3[] = [];
  for (const y of [0, GHOST_ANCHOR_Y, GHOST_TOP_Y]) {
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      pts.push({ x: Math.sin(a) * BUILD_OUTER, y, z: Math.cos(a) * BUILD_OUTER });
    }
  }
  return pts;
}

function specFor(fovDeg: number, width: number, height: number, safe: number, polar: number, room: number): FrameSpec {
  return {
    target: OVERVIEW_TARGET,
    dir: dirAt(0, polar),
    fovDeg,
    width,
    height,
    margin: {
      side: GHOST_GRAB_PX + EDGE_PX,
      top: (HUD_BOTTOM_PX + EDGE_PX) * room,
      bottom: safe + Math.max(TRAY_RESERVE_PX + GHOST_GRAB_PX, BAND_HEIGHT_PX + AIM_OFFSET_PX + AIM_SLACK_PX) * room,
    },
  };
}

/** Tilts tried in order: the usual one first, then flatter (the ring reads flatter, needs less height). */
const POLAR_STEPS = [BUILD_POLAR, ...Array.from({ length: 10 }, (_, i) => BUILD_POLAR + ((i + 1) * 3 * Math.PI) / 180)];
/** Share of the HUD and tray room kept, in order. 1 is the full rule. */
const ROOM_STEPS = [1, 0.8, 0.6, 0.4, 0.2];
/**
 * Farthest camera a fit may use. `liftedFit` also "fits" at a huge distance where the ring is a dot,
 * and returns 400 when nothing fits; both are rejected. The tallest reference phone needs 74.
 */
const FIT_FAR = 80;
/** Share of the free width the ring must span for a far fit to count as valid (and not a dot). */
const FILL_WIDTH = 0.95;

/**
 * A fit past `FIT_FAR` is still valid when the width is what limits it (a tall, narrow phone: the
 * ring spans the free width, so it is not drawn tiny). A dot or a failed fit spans far less.
 */
function fillsWidth(spec: FrameSpec, distance: number, lift: number): boolean {
  let min = Infinity;
  let max = -Infinity;
  for (const p of ringPoints()) {
    const x = ((project({ ...spec, lift }, distance, p).x + 1) / 2) * spec.width;
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  return max - min >= (spec.width - 2 * spec.margin.side) * FILL_WIDTH;
}

export interface BuildPose {
  fov: number;
  polar: number;
  distance: number;
  /** CameraControls focal offset `y = -lift * distance`, as `framing.FrameSpec.lift`. */
  lift: number;
}

/** The build view for a `width` x `height` viewport whose bottom `safeBottom` px are the home-indicator area. */
export function buildPose(fovDeg: number, width: number, height: number, safeBottom: number): BuildPose {
  const ring = ringPoints();
  // A low, wide screen (a phone on its side) has no room for the ring at the usual tilt: the HUD and
  // the open tray leave a thin strip, and the ring's depth does not fit it, so the fit finds no
  // distance and the camera ends up far off, looking at sky (#173). Flatten the tilt first (the
  // ring squashes), then give up part of the HUD/tray room: the closest approximation, not exact.
  for (const room of ROOM_STEPS) {
    for (const polar of POLAR_STEPS) {
      const spec = specFor(fovDeg, width, height, safeBottom, polar, room);
      const { distance, lift } = liftedFit(spec, ring, []);
      if (distance <= FIT_FAR || fillsWidth(spec, distance, lift)) return { fov: fovDeg, polar, distance, lift };
    }
  }
  // Even a squashed ring without margins does not fit (a screen shorter than the ring is deep).
  const { distance, lift } = liftedFit(
    specFor(fovDeg, width, height, 0, POLAR_STEPS[POLAR_STEPS.length - 1]!, 0),
    ring,
    [],
  );
  return { fov: fovDeg, polar: POLAR_STEPS[POLAR_STEPS.length - 1]!, distance, lift };
}

/** Screen point (CSS px, y down) of world point `p` in the build view turned to `azimuth`. */
export function buildScreen(pose: BuildPose, azimuth: number, insets: BuildInsets, p: Vec3): Pt {
  const dir = dirAt(azimuth, pose.polar);
  const spec: FrameSpec = {
    target: OVERVIEW_TARGET,
    dir,
    fovDeg: pose.fov,
    width: insets.width,
    height: insets.height,
    margin: { side: 0, top: 0, bottom: 0 },
    lift: pose.lift,
  };
  const n = project(spec, pose.distance, p);
  return { x: ((n.x + 1) / 2) * insets.width, y: ((1 - n.y) / 2) * insets.height };
}

/** camera-controls `ACTION` values the build view uses. */
export const ACTION_NONE = 0;
export const ACTION_ROTATE = 1;
export const ACTION_TOUCH_ROTATE = 64;

/** What CameraControls may do in the build view (C.2): turn round, nothing else. */
export interface BuildLocks {
  minPolarAngle: number;
  maxPolarAngle: number;
  minDistance: number;
  maxDistance: number;
  mouseButtons: { left: number; middle: number; right: number; wheel: number };
  touches: { one: number; two: number; three: number };
}

export function buildLocks(pose: BuildPose): BuildLocks {
  return {
    minPolarAngle: pose.polar,
    maxPolarAngle: pose.polar,
    minDistance: pose.distance,
    maxDistance: pose.distance,
    mouseButtons: { left: ACTION_ROTATE, middle: ACTION_NONE, right: ACTION_NONE, wheel: ACTION_NONE },
    touches: { one: ACTION_TOUCH_ROTATE, two: ACTION_NONE, three: ACTION_NONE },
  };
}
