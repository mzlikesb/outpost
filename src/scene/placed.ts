/**
 * Where a placed module stands and how its hex plinth is drawn (plan 012 D.4). Pure: the scene reads it.
 */
import { LAYOUT, MODEL_BOUNDS, PLINTH_HEIGHT } from './layout';
import type { InstanceTransform } from './instances';
import {
  MAX_PLACED,
  PLACED_RADIUS,
  PLACED_TAP_HALF,
  cellCenter,
  type BuildKind,
  type PlacedModule,
} from '../../shared/build';

/** Hex circumradius: as wide as the larger model footprint, never past a module's own `PLACED_RADIUS`. */
export const PLINTH_RADIUS = PLACED_RADIUS;
/** A plinth, not a platform: the model stands on top of it. */
export { PLINTH_HEIGHT };
/** One instance per module that can stand. */
export const PLINTH_CAPACITY = MAX_PLACED;

export interface PlacedTransform {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotationY: number;
}

/** The model's group transform: on the cell centre, on the plinth, the base layout's scale, unrotated. */
export function placedTransform(m: PlacedModule): PlacedTransform {
  const c = cellCenter(m);
  // `+ 0` turns -0 into 0.
  return { x: c.x + 0, y: PLINTH_HEIGHT, z: c.z + 0, scale: LAYOUT[m.kind].scale, rotationY: 0 };
}

/** The plinth instances in list order: a unit hex scaled up, its top at the model's feet. */
/** One plinth per placed module, at most `PLINTH_CAPACITY` (a `placed` message is appended without a cap check). */
export function plinthInstances(list: readonly PlacedModule[]): InstanceTransform[] {
  return list.slice(0, PLINTH_CAPACITY).map((m) => {
    const c = cellCenter(m);
    return {
      x: c.x + 0,
      y: PLINTH_HEIGHT / 2,
      z: c.z + 0,
      rx: 0,
      ry: 0,
      rz: 0,
      sx: PLINTH_RADIUS,
      sy: PLINTH_HEIGHT,
      sz: PLINTH_RADIUS,
    };
  });
}

/** One invisible tap box of a placed module, world units, standing on the ground at the cell centre. */
export interface PlacedTapBox {
  part: 'body' | 'margin';
  halfX: number;
  halfZ: number;
  height: number;
}

/**
 * A placed module's two tap boxes, like a base module's (`Module.tsx` `TapBox`, #47 / #105): `body` the
 * size of the model and a wider `margin` for fingers. Only a body beats another module's body, so the
 * margin of a module in front never takes a tap on the base module behind it (#174 QA).
 */
export function placedTapBoxes(kind: BuildKind): [PlacedTapBox, PlacedTapBox] {
  const s = LAYOUT[kind].scale;
  const b = MODEL_BOUNDS[kind];
  return [
    { part: 'body', halfX: b.halfX * s, halfZ: b.halfZ * s, height: b.height * s },
    {
      part: 'margin',
      halfX: PLACED_TAP_HALF[kind].x,
      halfZ: PLACED_TAP_HALF[kind].z,
      height: LAYOUT[kind].tapHeight * s,
    },
  ];
}
