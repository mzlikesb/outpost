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
  return {
    width,
    height,
    hudBottom: HUD_BOTTOM_PX,
    trayTop: height - safeBottom - TRAY_RESERVE_PX,
    bandTop: height - safeBottom - BAND_HEIGHT_PX,
  };
}

/** `AIM_OFFSET_PX` for `touch` and `pen`, 0 for `mouse` (and anything else). */
export function aimOffset(pointerType: string): number {
  return pointerType === 'touch' || pointerType === 'pen' ? AIM_OFFSET_PX : 0;
}

/** The point the cell is picked under: `aimOffset` above the finger. */
export function aimPoint(finger: Pt, pointerType: string): Pt {
  return { x: finger.x, y: finger.y - aimOffset(pointerType) };
}

/** True once the pointer is `DRAG_START_PX` or more from where it went down. */
export function dragStarted(start: Pt, now: Pt): boolean {
  // Epsilon: 3.6 / 4.8 offsets sit exactly on the threshold and round just below it.
  return Math.hypot(now.x - start.x, now.y - start.y) >= DRAG_START_PX - 1e-9;
}

/**
 * A release with no move in between that is already `DRAG_START_PX` away (a quick flick): it is a
 * drag, judged at the release point (#176 playtest). A drag that already started is not one.
 */
export function flickDrag(started: boolean, start: Pt, end: Pt): boolean {
  return !started && dragStarted(start, end);
}

/** The finger is on the cancel band (its top edge included). */
export function inCancelBand(finger: Pt, bandTop: number): boolean {
  return finger.y >= bandTop;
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
  if (input.verdict === null || !input.inCanvas || inCancelBand(input.finger, input.bandTop)) return 'cancel';
  return input.verdict === 'ok' ? 'drop' : 'cancel';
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
export function chipLayout(
  top: Pt,
  foot: Pt,
  insets: BuildInsets,
  out?: ChipBox,
  labels: readonly Rect[] = NO_RECTS,
): ChipBox {
  const half = CHIP_ROW_W / 2;
  const o = out ?? { left: 0, top: 0, flipped: false };
  const above = top.y - CHIP_LIFT - CHIP_H;
  o.flipped = above < insets.hudBottom + EDGE_PX;
  o.top = o.flipped ? foot.y + CHIP_LIFT : above;
  o.left = Math.min(Math.max(top.x - half, EDGE_PX), insets.width - EDGE_PX - CHIP_ROW_W);
  if (labels.length > 0 && chipOverlaps(o.left, o.top, labels))
    clearOfLabels(o, above, foot.y + CHIP_LIFT, insets, labels);
  return o;
}

const NO_RECTS: readonly Rect[] = [];

/** The chip row at (`left`, `top`) covers part of a label (touching edges do not count). */
export function chipOverlaps(left: number, top: number, labels: readonly Rect[]): boolean {
  for (const r of labels) {
    if (left < r.right && left + CHIP_ROW_W > r.left && top < r.bottom && top + CHIP_H > r.top) return true;
  }
  return false;
}

/**
 * Moves the row off the fault labels (#177): the other side of the ghost, then beside each label,
 * on either side, on both sides of the ghost. Keeps the plain place when nothing is clear, and
 * never leaves the screen or reaches into the HUD gap. No allocation: this runs every frame.
 */
function clearOfLabels(
  o: ChipBox,
  aboveTop: number,
  belowTop: number,
  insets: BuildInsets,
  labels: readonly Rect[],
): void {
  const minLeft = EDGE_PX;
  const maxLeft = insets.width - EDGE_PX - CHIP_ROW_W;
  const aboveOk = aboveTop >= insets.hudBottom + EDGE_PX;
  const baseLeft = o.left;
  for (let pass = 0; pass < 2; pass++) {
    // pass 0: the row's own x; pass 1: beside each label.
    const lefts = pass === 0 ? 1 : labels.length * 2;
    for (let i = 0; i < lefts; i++) {
      let left = baseLeft;
      if (pass === 1) {
        const r = labels[i >> 1];
        if (!r) continue;
        left = i % 2 === 0 ? r.left - EDGE_PX - CHIP_ROW_W : r.right + EDGE_PX;
      }
      if (left < minLeft || left > maxLeft) continue;
      for (let side = 0; side < 2; side++) {
        const flipped = side === 0 ? o.flipped : !o.flipped;
        if (!flipped && !aboveOk) continue;
        const t = flipped ? belowTop : aboveTop;
        if (chipOverlaps(left, t, labels)) continue;
        o.left = left;
        o.top = t;
        o.flipped = flipped;
        return;
      }
    }
  }
  // Wide labels on both sides: stack the row just above or just below a label, still inside the screen.
  const minTop = insets.hudBottom + EDGE_PX;
  const maxTop = insets.trayTop - CHIP_H;
  for (const r of labels) {
    for (let side = 0; side < 2; side++) {
      const t = side === 0 ? r.top - EDGE_PX - CHIP_H : r.bottom + EDGE_PX;
      if (t < minTop || t > maxTop || chipOverlaps(baseLeft, t, labels)) continue;
      o.left = baseLeft;
      o.top = t;
      return;
    }
  }
  // Nothing clear: keep the plain place.
}

/** The two chips' rectangles, [짓기] then [취소]. */
export function chipRects(box: ChipBox): [Rect, Rect] {
  const { left, top } = box;
  return [
    { left, top, right: left + CHIP_W, bottom: top + CHIP_H },
    { left: left + CHIP_W + CHIP_GAP, top, right: left + CHIP_ROW_W, bottom: top + CHIP_H },
  ];
}

/**
 * A press at `pointer` grabs the resting ghost (C.4, R6): within `GHOST_GRAB_PX` (inclusive) of
 * where the ghost projects, and not on a chip.
 */
export function regrabHit(pointer: Pt, ghost: Pt, chips: readonly Rect[]): boolean {
  if (Math.hypot(pointer.x - ghost.x, pointer.y - ghost.y) > GHOST_GRAB_PX) return false;
  return !chips.some((r) => pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom);
}

/** Re-drag is relative (C.4): the ghost's own screen point at the start plus how far the finger moved. */
export function regrabPoint(ghostAtStart: Pt, pointerStart: Pt, pointerNow: Pt): Pt {
  return { x: ghostAtStart.x + pointerNow.x - pointerStart.x, y: ghostAtStart.y + pointerNow.y - pointerStart.y };
}

/** The cell a re-drag lands on: `candidate` when it is in the table, else the last valid one. */
export function regrabCell(candidate: Cell | null, last: Cell): Cell {
  return candidate !== null && isBuildableCell(candidate) ? candidate : last;
}

/**
 * After a mouse drag (new or re-drag) ends, the browser still fires a `click` on the canvas, and R3F
 * answers it with the hits of the earlier press: a re-drag let go over a module opened its panel and
 * closed building (QA #172). The click that follows within this window is eaten.
 */
export const CLICK_SWALLOW_MS = 400;

/** True when a click at `now` follows a drag that ended at `armedAt` (null: none) closely enough to eat. */
export function swallowClick(armedAt: number | null, now: number): boolean {
  return armedAt !== null && now - armedAt <= CLICK_SWALLOW_MS;
}
