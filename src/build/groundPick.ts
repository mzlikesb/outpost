import type { CameraControls } from '@react-three/drei';

/**
 * Hands the scene's camera maths to the HTML overlay: `pick` turns a screen point into the ground
 * point (x, z) under it (null at the horizon), `controls` is the camera rig so a drag can freeze it.
 * Written by `BuildBridge`, read by `BuildUi` and the placed modules' long press.
 */
export const ground: {
  pick: ((clientX: number, clientY: number) => { x: number; z: number } | null) | null;
  controls: CameraControls | null;
} = { pick: null, controls: null };
