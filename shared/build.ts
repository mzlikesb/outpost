/**
 * Base expansion rules (plan 012 A): where a module may be built, what blocks it, and how many may
 * stand. Shared by the server (`worker/state.ts` judges `place`) and the client (the ghost's colour),
 * so both judge with the same code. Nothing here reads `src/scene/`: the buildable cells are a
 * literal table, and `src/scene/buildCells.test.ts` recomputes it from the scene layout.
 *
 * The dev lead owns the signatures and `shared/build.test.ts`; bodies marked TODO are the dev task.
 */

/** Edge of one grid cell (world units): the panel field's spacing. */
export const CELL = 3;
/** Cells whose centre lies in this ring round the generator may be built on. */
export const BUILD_INNER = 11;
export const BUILD_OUTER = 14.5;

/** Footprint radius of a placed module, and the free gap kept between two of them. */
export const PLACED_RADIUS = 1.4;
export const PLACED_GAP = 0.3;
/** Two placed modules closer than this (centre to centre) overlap: side neighbours do, diagonals do not. */
export const CONFLICT_DISTANCE = PLACED_RADIUS * 2 + PLACED_GAP;

/**
 * Clearances the table keeps (plan 012 R8). The client test recomputes `BUILDABLE_CELLS` with these.
 * - From a base module: its footprint circle (model bounds x scale) + `MODULE_CLEARANCE`.
 * - From a solar panel: its circle + `PANEL_CLEARANCE`.
 * - From a rock or crater: its keep-out circle + `ROCK_CLEARANCE`.
 * - From a part spot: the placed module's tap box (`PLACED_TAP_HALF`, either kind) and the piece's
 *   tap box (`PART_TAP_HALF`) keep at least `PART_CLEARANCE` between them on the ground, so a tap
 *   never lands in both boxes at once.
 */
export const MODULE_CLEARANCE = PLACED_RADIUS + PLACED_GAP;
export const PANEL_CLEARANCE = PLACED_RADIUS + PLACED_GAP;
export const ROCK_CLEARANCE = PLACED_RADIUS;
export const PART_CLEARANCE = 0.5;
/** Half-size of a part piece's finger box (world units, axis-aligned; `src/scene/PartPiece.tsx`). */
export const PART_TAP_HALF = 0.6;

/** Module kinds a player can build: the existing small models, no new assets (plan 012 A.4). */
export const BUILDABLE_KINDS = ['oxygen', 'comms'] as const;
/** Not a `ModuleId`: a placed module stays out of the fault rules (decision 1). */
export type BuildKind = (typeof BUILDABLE_KINDS)[number];

/**
 * Ground half-size of a placed module's margin tap box (world units, not rotated): the base layout's
 * `tapHalf x scale` of the same model. `src/scene/buildCells.test.ts` checks it against `LAYOUT`.
 */
export const PLACED_TAP_HALF: Record<BuildKind, { x: number; z: number }> = {
  oxygen: { x: 1.75, z: 1.75 },
  comms: { x: 1.95, z: 1.8 },
};

/**
 * Most placed modules base-wide (plan 012 A.5). The smallest maximal non-overlapping set of
 * `BUILDABLE_CELLS` has this many, so below it a free cell always exists (`shared/build.test.ts`
 * searches every set). Change the table and that test says whether this still holds.
 */
export const MAX_PLACED = 9;

/** A grid cell; its centre is (`cx * CELL`, `cz * CELL`). */
export interface Cell {
  cx: number;
  cz: number;
}

/** One built module, as the server stores and sends it (plan 012 B.1). */
export interface PlacedModule {
  /** Made by the server (`rng.newId()`), `isPlacedId`. */
  id: string;
  kind: BuildKind;
  cx: number;
  cz: number;
  /** Server clock (epoch ms) when it was built. */
  placedAt: number;
  /** The requester's id for the `place` (`isReqId`); lets it find its own module in a later snapshot. */
  reqId: string;
}

/**
 * Every cell that may ever be built on: in the ring, off the base modules, panels, rocks and part
 * spots (with the clearances above). Literal, so the Worker needs nothing from `src/scene/`.
 */
// prettier-ignore
export const BUILDABLE_CELLS: readonly Cell[] = [
  { cx: -4, cz: 0 }, { cx: -4, cz: 1 }, { cx: -4, cz: 2 }, { cx: -3, cz: 3 },
  { cx: -2, cz: 4 }, { cx: -1, cz: -4 }, { cx: -1, cz: 4 }, { cx: 0, cz: -4 },
  { cx: 0, cz: 4 }, { cx: 1, cz: -4 }, { cx: 1, cz: 4 }, { cx: 2, cz: -4 },
  { cx: 2, cz: 4 }, { cx: 3, cz: -3 }, { cx: 3, cz: 3 }, { cx: 4, cz: 2 },
];

/** Why a `place` is turned away, in the order `placeVerdict` checks (where first, then how many). */
export type PlaceRejectReason = 'invalid' | 'occupied' | 'full' | 'blackout' | 'noParts';
export type PlaceVerdict = 'ok' | PlaceRejectReason;
/** Every reason a `buildRejected` may carry: a `place` one, or `gone` (the module to demolish is not there). */
export type BuildRejectReason = PlaceRejectReason | 'gone';

/** The cell a ground point (x, z) falls in (nearest centre). Never -0. */
export function snapToCell(x: number, z: number): Cell {
  throw new Error(`TODO ${x} ${z}`);
}

/** The centre of `c` on the ground. */
export function cellCenter(c: Cell): { x: number; z: number } {
  throw new Error(`TODO ${c.cx}`);
}

/** True when `c` is in `BUILDABLE_CELLS` (integer coordinates only). */
export function isBuildableCell(c: Cell): boolean {
  throw new Error(`TODO ${c.cx}`);
}

export function isBuildKind(v: unknown): v is BuildKind {
  throw new Error(`TODO ${String(v)}`);
}

/** 1-16 characters of `[A-Za-z0-9]` (plan 012 B.4). */
export function isReqId(v: unknown): v is string {
  throw new Error(`TODO ${String(v)}`);
}

/** 1-64 characters of `[A-Za-z0-9-]` (a UUID fits; plan 012 B.7). */
export function isPlacedId(v: unknown): v is string {
  throw new Error(`TODO ${String(v)}`);
}

/** Two cells' modules overlap: centres closer than `CONFLICT_DISTANCE`. The same cell conflicts with itself. */
export function conflicts(a: Cell, b: Cell): boolean {
  throw new Error(`TODO ${a.cx} ${b.cx}`);
}

/** Cells of `BUILDABLE_CELLS` that conflict with none of `placed`, in table order. */
export function freeCells(placed: readonly Cell[]): Cell[] {
  throw new Error(`TODO ${placed.length}`);
}

/**
 * Whether `kind` may be built on `cell` now (plan 012 A.6). Order:
 * `invalid` (cell not in the table, or an unknown kind) → `occupied` (conflicts with a placed one)
 * → `full` (`MAX_PLACED` stand, or no free cell at all) → `blackout` → `noParts` (`parts < 1`) → `ok`.
 */
export function placeVerdict(
  placed: readonly Cell[],
  parts: number,
  blackout: boolean,
  cell: Cell,
  kind: unknown,
): PlaceVerdict {
  throw new Error(`TODO ${placed.length} ${parts} ${blackout} ${cell.cx} ${String(kind)}`);
}

/** One stored or received entry, or null when any field is malformed (`id`, `kind`, a cell in the table, `placedAt` finite and >= 0, `reqId`). */
export function parsePlacedModule(v: unknown): PlacedModule | null {
  throw new Error(`TODO ${String(v)}`);
}

/**
 * The list as read from storage (plan 012 B.1): not an array → []. Keeps entries in order that
 * parse (`parsePlacedModule`), whose `id` has not appeared yet, that conflict with no entry kept
 * before them, and while fewer than `MAX_PLACED` are kept. Returns new objects with exactly the
 * `PlacedModule` fields.
 */
export function sanitizePlaced(v: unknown): PlacedModule[] {
  throw new Error(`TODO ${String(v)}`);
}
