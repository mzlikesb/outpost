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

function specFor(fovDeg: number, width: number, height: number, safe: number): FrameSpec {
  return {
    target: OVERVIEW_TARGET,
    dir: dirAt(0, BUILD_POLAR),
    fovDeg,
    width,
    height,
    margin: {
      side: GHOST_GRAB_PX + EDGE_PX,
      top: HUD_BOTTOM_PX + EDGE_PX,
      bottom: safe + Math.max(TRAY_RESERVE_PX + GHOST_GRAB_PX, BAND_HEIGHT_PX + AIM_OFFSET_PX + AIM_SLACK_PX),
    },
  };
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
  const spec = specFor(fovDeg, width, height, safeBottom);
  const { distance, lift } = liftedFit(spec, ringPoints(), []);
  return { fov: fovDeg, polar: BUILD_POLAR, distance, lift };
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
