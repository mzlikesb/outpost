/**
 * Screen rules of the build drag (plan 012 C.2-C.4, tasks R3 and R6). Pure: `BuildUi.tsx` feeds it
 * pointer positions and `scene/buildPose.ts` uses the same insets to frame the build view.
 */
import { isBuildableCell, type Cell, type PlaceVerdict } from '../../shared/build';

/** A press on a tray tile becomes a drag at this distance (px); below it, it was a tap (R6). */
export const DRAG_START_PX = 6;
/** Touch and pen aim this far above the finger, so the ghost is never under it (C.3). */
export const AIM_OFFSET_PX = 72;
/** Air kept between the finger aiming at the lowest cell and the cancel band (C.2). */
export const AIM_SLACK_PX = 24;
/** The cancel band the tray folds into while dragging, above the bottom safe area (C.3). */
export const BAND_HEIGHT_PX = 56;
/** A drag starting this close to the resting ghost moves it (C.4). */
export const GHOST_GRAB_PX = 44;
/** The open tray and its bottom gutter, above the bottom safe area (R3). */
export const TRAY_RESERVE_PX = 92;
/** Bottom of the top HUD block (HUD, banner, status line), as the overview keeps it free. */
export const HUD_BOTTOM_PX = 130;
/** Gap kept to a screen edge, the HUD and the tray. */
export const EDGE_PX = 8;
/** [짓기] and [취소]: one row of two 44 px chips. */
export const CHIP_W = 64;
export const CHIP_H = 44;
export const CHIP_GAP = 8;
export const CHIP_ROW_W = CHIP_W * 2 + CHIP_GAP;
/** Space between the ghost and its chips. */
export const CHIP_LIFT = 10;

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where the build overlay sits on a `width` x `height` viewport (CSS px, y down). */
export interface BuildInsets {
  width: number;
  height: number;
  /** Nothing of the build view goes above this line. */
  hudBottom: number;
  /** Top of the open tray. */
  trayTop: number;
  /** Top of the cancel band. */
  bandTop: number;
}

/** The insets for a viewport whose bottom `safeBottom` px are the home-indicator area. */
export function buildInsets(width: number, height: number, safeBottom: number): BuildInsets {
  void width;
  void height;
  void safeBottom;
  throw new Error('TODO 012-3a');
}

/** `AIM_OFFSET_PX` for `touch` and `pen`, 0 for `mouse` (and anything else). */
export function aimOffset(pointerType: string): number {
  void pointerType;
  throw new Error('TODO 012-3a');
}

/** The point the cell is picked under: `aimOffset` above the finger. */
export function aimPoint(finger: Pt, pointerType: string): Pt {
  void finger;
  void pointerType;
  throw new Error('TODO 012-3a');
}

/** True once the pointer is `DRAG_START_PX` or more from where it went down. */
export function dragStarted(start: Pt, now: Pt): boolean {
  void start;
  void now;
  throw new Error('TODO 012-3a');
}

/** The finger is on the cancel band (its top edge included). */
export function inCancelBand(finger: Pt, bandTop: number): boolean {
  void finger;
  void bandTop;
  throw new Error('TODO 012-3a');
}

/**
 * Letting go of a new drag (C.3): `cancel` when the finger is on the cancel band or off the canvas,
 * otherwise by the aimed cell: `drop` only for an `ok` verdict (`verdict` null: no cell aimed).
 */
export function releaseOutcome(input: {
  finger: Pt;
  inCanvas: boolean;
  bandTop: number;
  verdict: PlaceVerdict | null;
}): 'drop' | 'cancel' {
  void input;
  throw new Error('TODO 012-3a');
}

/** Top-left of the chip row, and whether it went under the ghost. */
export interface ChipBox {
  left: number;
  top: number;
  flipped: boolean;
}

/**
 * The [짓기]·[취소] row for a ghost whose top projects to `top` and whose foot projects to `foot`
 * (C.4): centred `CHIP_LIFT` above the top; under the foot instead when that would reach into
 * `hudBottom + EDGE_PX`; pushed sideways to stay `EDGE_PX` inside the screen. Writes into `out`
 * when given (the scene calls it every frame) and returns it.
 */
export function chipLayout(top: Pt, foot: Pt, insets: BuildInsets, out?: ChipBox): ChipBox {
  void top;
  void foot;
  void insets;
  void out;
  throw new Error('TODO 012-3a');
}

/** The two chips' rectangles, [짓기] then [취소]. */
export function chipRects(box: ChipBox): [Rect, Rect] {
  void box;
  throw new Error('TODO 012-3a');
}

/**
 * A press at `pointer` grabs the resting ghost (C.4, R6): within `GHOST_GRAB_PX` (inclusive) of
 * where the ghost projects, and not on a chip.
 */
export function regrabHit(pointer: Pt, ghost: Pt, chips: readonly Rect[]): boolean {
  void pointer;
  void ghost;
  void chips;
  throw new Error('TODO 012-3a');
}

/** Re-drag is relative (C.4): the ghost's own screen point at the start plus how far the finger moved. */
export function regrabPoint(ghostAtStart: Pt, pointerStart: Pt, pointerNow: Pt): Pt {
  void ghostAtStart;
  void pointerStart;
  void pointerNow;
  throw new Error('TODO 012-3a');
}

/** The cell a re-drag lands on: `candidate` when it is in the table, else the last valid one. */
export function regrabCell(candidate: Cell | null, last: Cell): Cell {
  void candidate;
  void last;
  void isBuildableCell;
  throw new Error('TODO 012-3a');
}
