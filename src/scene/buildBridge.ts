import { Plane, Raycaster, Vector2, Vector3, type Camera } from 'three';
import type { ChipBox, Pt } from '../ui/buildGesture';

/**
 * What the build overlay and the scene tell each other, outside React (like `pieceTrack`): the
 * overlay asks where a screen point lands on the ground, the scene writes where the ghost is on
 * screen every frame. Preallocated, so nothing allocates per frame.
 */
export const buildBridge: {
  /** The ground point (y = 0) under a client pixel, or null above the horizon. */
  pick: (clientX: number, clientY: number) => { x: number; z: number } | null;
  /** Client pixel of a world point, or null behind the camera. */
  project: (x: number, y: number, z: number) => Pt | null;
  /** The canvas element, for the "finger is off the canvas" rule. */
  canvas: HTMLElement | null;
  /** The resting ghost on screen, written by `BuildGhost`. */
  anchor: Pt;
  foot: Pt;
  /** The [짓기]/[취소] row; the scene moves it with `transform`. */
  chips: HTMLElement | null;
  chipBox: ChipBox;
} = {
  pick: () => null,
  project: () => null,
  canvas: null,
  anchor: { x: 0, y: 0 },
  foot: { x: 0, y: 0 },
  chips: null,
  chipBox: { left: 0, top: 0, flipped: false },
};

const ray = new Raycaster();
const ndc = new Vector2();
const ground = new Plane(new Vector3(0, 1, 0), 0);
const hit = new Vector3();
const pt = new Vector3();
const out = { x: 0, z: 0 };
const outPt = { x: 0, y: 0 };

export function bindBridge(camera: Camera, el: HTMLElement): () => void {
  buildBridge.canvas = el;
  buildBridge.pick = (cx, cy) => {
    const r = el.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(ground, hit)) return null;
    out.x = hit.x;
    out.z = hit.z;
    return out;
  };
  buildBridge.project = (x, y, z) => {
    const r = el.getBoundingClientRect();
    pt.set(x, y, z).project(camera);
    if (pt.z > 1) return null;
    outPt.x = r.left + ((pt.x + 1) / 2) * r.width;
    outPt.y = r.top + ((1 - pt.y) / 2) * r.height;
    return outPt;
  };
  return () => {
    buildBridge.canvas = null;
    buildBridge.pick = () => null;
    buildBridge.project = () => null;
  };
}
