/**
 * The build view (plan 012 C.2, tasks R3): the camera while the tray is open. It looks at the
 * generator from a fixed tilt and distance with a fixed screen lift, so turning it round (the only
 * move allowed) leaves the ring of buildable cells exactly where it is on screen. The pose is fitted
 * so every cell, its ghost, the ghost's chips and the finger aiming at it stay clear of the HUD, the
 * open tray, the cancel band and the screen sides. Pure math, unit tested on three viewports.
 */
import type { Vec3 } from './framing';
import type { BuildInsets, Pt } from '../ui/buildGesture';

/** Polar angle (from straight up) of the build view: steeper than the overview, so the ring reads as a ring. */
export const BUILD_POLAR = (40 * Math.PI) / 180;
/** Ghost heights (world): its grab point and its top, where the chips hang. */
export const GHOST_ANCHOR_Y = 1;
export const GHOST_TOP_Y = 2.6;

export interface BuildPose {
  fov: number;
  polar: number;
  distance: number;
  /** CameraControls focal offset `y = -lift * distance`, as `framing.FrameSpec.lift`. */
  lift: number;
}

/** The build view for a `width` x `height` viewport whose bottom `safeBottom` px are the home-indicator area. */
export function buildPose(fovDeg: number, width: number, height: number, safeBottom: number): BuildPose {
  void fovDeg;
  void width;
  void height;
  void safeBottom;
  throw new Error('TODO 012-3a');
}

/** Screen point (CSS px, y down) of world point `p` in the build view turned to `azimuth`. */
export function buildScreen(pose: BuildPose, azimuth: number, insets: BuildInsets, p: Vec3): Pt {
  void pose;
  void azimuth;
  void insets;
  void p;
  throw new Error('TODO 012-3a');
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
  void pose;
  throw new Error('TODO 012-3a');
}
