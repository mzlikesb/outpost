import { describe, expect, it } from 'vitest';
import {
  AIM_OFFSET_PX,
  BAND_HEIGHT_PX,
  CHIP_GAP,
  DRAG_START_PX,
  CHIP_H,
  CHIP_LIFT,
  CHIP_ROW_W,
  CHIP_W,
  EDGE_PX,
  GHOST_GRAB_PX,
  HUD_BOTTOM_PX,
  TRAY_RESERVE_PX,
  CLICK_SWALLOW_MS,
  aimOffset,
  flickDrag,
  swallowClick,
  aimPoint,
  buildInsets,
  chipLayout,
  chipOverlaps,
  chipRects,
  dragStarted,
  inCancelBand,
  regrabCell,
  regrabHit,
  regrabPoint,
  releaseOutcome,
  type ChipBox,
} from './buildGesture';

describe('buildInsets', () => {
  it('puts the tray and the band above the bottom safe area', () => {
    expect(buildInsets(390, 664, 34)).toEqual({
      width: 390,
      height: 664,
      hudBottom: HUD_BOTTOM_PX,
      trayTop: 664 - 34 - TRAY_RESERVE_PX,
      bandTop: 664 - 34 - BAND_HEIGHT_PX,
    });
  });

  it('without a safe area the band sits on the screen edge', () => {
    expect(buildInsets(1280, 800, 0).bandTop).toBe(800 - BAND_HEIGHT_PX);
  });
});

describe('aim offset by pointerType (C.3)', () => {
  it('touch and pen aim 72 px above the finger, a mouse aims at itself', () => {
    expect(aimOffset('touch')).toBe(AIM_OFFSET_PX);
    expect(aimOffset('pen')).toBe(AIM_OFFSET_PX);
    expect(aimOffset('mouse')).toBe(0);
    expect(aimOffset('')).toBe(0);
  });

  it('aimPoint lifts only y', () => {
    expect(aimPoint({ x: 100, y: 500 }, 'touch')).toEqual({ x: 100, y: 500 - AIM_OFFSET_PX });
    expect(aimPoint({ x: 100, y: 500 }, 'mouse')).toEqual({ x: 100, y: 500 });
  });
});

describe('drag start and short tap (R6)', () => {
  const start = { x: 50, y: 50 };
  it('under 6 px is still a tap', () => {
    expect(dragStarted(start, { x: 55.99, y: 50 })).toBe(false);
    expect(dragStarted(start, { x: 50, y: 50 })).toBe(false);
  });
  it('6 px or more is a drag (Euclidean)', () => {
    expect(dragStarted(start, { x: 56, y: 50 })).toBe(true);
    expect(dragStarted(start, { x: 53.6, y: 54.8 })).toBe(true);
    expect(dragStarted(start, { x: 53.5, y: 54.7 })).toBe(false);
  });
});

describe('cancel band and release (C.3)', () => {
  const bandTop = 574;
  it('the band starts at its top edge', () => {
    expect(inCancelBand({ x: 0, y: bandTop }, bandTop)).toBe(true);
    expect(inCancelBand({ x: 0, y: bandTop - 0.01 }, bandTop)).toBe(false);
  });

  it('finger on the band cancels even over a good cell', () => {
    expect(releaseOutcome({ finger: { x: 10, y: bandTop }, inCanvas: true, bandTop, verdict: 'ok' })).toBe('cancel');
  });

  it('finger off the canvas cancels', () => {
    expect(releaseOutcome({ finger: { x: -1, y: 300 }, inCanvas: false, bandTop, verdict: 'ok' })).toBe('cancel');
  });

  it('just above the band, the aimed cell decides', () => {
    const finger = { x: 10, y: bandTop - 0.01 };
    expect(releaseOutcome({ finger, inCanvas: true, bandTop, verdict: 'ok' })).toBe('drop');
    expect(releaseOutcome({ finger, inCanvas: true, bandTop, verdict: 'occupied' })).toBe('cancel');
    expect(releaseOutcome({ finger, inCanvas: true, bandTop, verdict: 'noParts' })).toBe('cancel');
    expect(releaseOutcome({ finger, inCanvas: true, bandTop, verdict: null })).toBe('cancel');
  });
});

describe('chipLayout (C.4)', () => {
  const ins = buildInsets(390, 844, 0);
  const floor = HUD_BOTTOM_PX + EDGE_PX;

  it('sits centred above the ghost top', () => {
    const b = chipLayout({ x: 200, y: 400 }, { x: 200, y: 440 }, ins);
    expect(b).toEqual({ left: 200 - CHIP_ROW_W / 2, top: 400 - CHIP_LIFT - CHIP_H, flipped: false });
  });

  it('flips under the foot only when the row would reach into the HUD gap', () => {
    const atLine = floor + CHIP_LIFT + CHIP_H; // row top exactly on the line: stays above
    expect(chipLayout({ x: 200, y: atLine }, { x: 200, y: atLine + 40 }, ins).flipped).toBe(false);
    const b = chipLayout({ x: 200, y: atLine - 0.5 }, { x: 200, y: atLine + 40 }, ins);
    expect(b.flipped).toBe(true);
    expect(b.top).toBe(atLine + 40 + CHIP_LIFT);
  });

  it('is pushed in at both screen edges, and only there', () => {
    const half = CHIP_ROW_W / 2;
    expect(chipLayout({ x: EDGE_PX + half, y: 400 }, { x: 0, y: 440 }, ins).left).toBe(EDGE_PX);
    expect(chipLayout({ x: 10, y: 400 }, { x: 10, y: 440 }, ins).left).toBe(EDGE_PX);
    expect(chipLayout({ x: 385, y: 400 }, { x: 385, y: 440 }, ins).left).toBe(390 - EDGE_PX - CHIP_ROW_W);
    expect(chipLayout({ x: 390 - EDGE_PX - half, y: 400 }, { x: 0, y: 440 }, ins).left).toBe(
      390 - EDGE_PX - CHIP_ROW_W,
    );
  });

  it('writes into `out` and returns it (no allocation per frame)', () => {
    const out: ChipBox = { left: 0, top: 0, flipped: true };
    expect(chipLayout({ x: 200, y: 400 }, { x: 200, y: 440 }, ins, out)).toBe(out);
    expect(out.flipped).toBe(false);
  });

  it('chipRects: [짓기] then [취소], 44 px tall, side by side', () => {
    const [build, cancel] = chipRects({ left: 100, top: 300, flipped: false });
    expect(build).toEqual({ left: 100, top: 300, right: 100 + CHIP_W, bottom: 300 + CHIP_H });
    expect(cancel).toEqual({ left: 100 + CHIP_W + CHIP_GAP, top: 300, right: 100 + CHIP_ROW_W, bottom: 300 + CHIP_H });
  });
});

describe('chipLayout around fault labels (#177)', () => {
  const ins = buildInsets(390, 844, 0);
  const top = { x: 200, y: 400 };
  const foot = { x: 200, y: 440 };
  const base = chipLayout(top, foot, ins);
  const rowTop = base.top;
  const rowLeft = base.left;
  const label = (l: number, t: number, w = 100, h = 30) => ({ left: l, top: t, right: l + w, bottom: t + h });

  it('no labels: the same box as before', () => {
    expect(chipLayout(top, foot, ins, undefined, [])).toEqual(base);
  });

  it('a label on the row sends the row under the foot', () => {
    const b = chipLayout(top, foot, ins, undefined, [label(rowLeft, rowTop)]);
    expect(b.flipped).toBe(true);
    expect(b.top).toBe(foot.y + CHIP_LIFT);
    expect(b.left).toBe(rowLeft);
  });

  it('touching edges is not an overlap (label bottom exactly on the row top)', () => {
    const l = label(rowLeft, rowTop - 30, 100, 30);
    expect(chipOverlaps(rowLeft, rowTop, [l])).toBe(false);
    expect(chipLayout(top, foot, ins, undefined, [l])).toEqual(base);
    // one px lower and it overlaps
    expect(chipOverlaps(rowLeft, rowTop, [label(rowLeft, rowTop - 29, 100, 30)])).toBe(true);
    expect(chipOverlaps(rowLeft + CHIP_ROW_W, rowTop, [label(rowLeft, rowTop, CHIP_ROW_W, 30)])).toBe(false);
  });

  it('labels above and below: slides sideways clear of both', () => {
    const above = label(rowLeft - 20, rowTop - 10, 120, 30);
    const below = label(rowLeft - 20, foot.y + CHIP_LIFT, 120, 30);
    const b = chipLayout(top, foot, ins, undefined, [above, below]);
    expect(chipOverlaps(b.left, b.top, [above, below])).toBe(false);
    expect(b.left).toBeGreaterThanOrEqual(EDGE_PX);
    expect(b.left + CHIP_ROW_W).toBeLessThanOrEqual(390 - EDGE_PX);
  });

  it('wide labels above and below the ghost at the edge: stacks the row clear of both', () => {
    const edge = { x: 20, y: 400 };
    const edgeFoot = { x: 20, y: 440 };
    const plain = chipLayout(edge, edgeFoot, ins);
    const wide = [label(8, plain.top - 10, 374, 30), label(8, edgeFoot.y + CHIP_LIFT, 374, 30)];
    const b = chipLayout(edge, edgeFoot, ins, undefined, wide);
    expect(chipOverlaps(b.left, b.top, wide)).toBe(false);
    expect(b.top).toBeGreaterThanOrEqual(HUD_BOTTOM_PX + EDGE_PX);
  });

  it('nowhere clear: keeps the plain place rather than leaving the screen', () => {
    const wall = label(0, 0, 390, 844);
    expect(chipLayout(top, foot, ins, undefined, [wall])).toEqual(base);
  });

  it('writes into out', () => {
    const out: ChipBox = { left: 0, top: 0, flipped: false };
    expect(chipLayout(top, foot, ins, out, [label(rowLeft, rowTop)])).toBe(out);
    expect(out.flipped).toBe(true);
  });
});

describe('regrab (C.4, R6)', () => {
  const ghost = { x: 200, y: 400 };
  it('grabs within 44 px, inclusive, and not beyond', () => {
    expect(regrabHit({ x: 200 + GHOST_GRAB_PX, y: 400 }, ghost, [])).toBe(true);
    expect(regrabHit({ x: 200 + GHOST_GRAB_PX + 0.01, y: 400 }, ghost, [])).toBe(false);
    expect(regrabHit({ x: 200, y: 400 }, ghost, [])).toBe(true);
  });

  it('a press on a chip is the chip, even inside the radius', () => {
    const chips = chipRects({ left: 150, top: 380, flipped: false });
    expect(regrabHit({ x: 160, y: 390 }, ghost, chips)).toBe(false);
    // Just outside the chip, still inside the radius.
    expect(regrabHit({ x: 190, y: 380 + CHIP_H + 0.5 }, ghost, chips)).toBe(true);
  });

  it('is relative: at the start the point is the ghost itself, then it moves with the finger', () => {
    expect(regrabPoint(ghost, { x: 230, y: 420 }, { x: 230, y: 420 })).toEqual(ghost);
    expect(regrabPoint(ghost, { x: 230, y: 420 }, { x: 260, y: 400 })).toEqual({ x: 230, y: 380 });
  });

  it('stays on the last valid cell off the table', () => {
    const last = { cx: 0, cz: 4 };
    expect(regrabCell(null, last)).toBe(last);
    expect(regrabCell({ cx: 0, cz: 0 }, last)).toBe(last);
    expect(regrabCell({ cx: 1, cz: 4 }, last)).toEqual({ cx: 1, cz: 4 });
  });
});

describe('swallowClick (QA #172: a mouse drag ending over a module opened its panel)', () => {
  it('eats the click that follows a drag within the window, inclusive', () => {
    expect(swallowClick(1000, 1000)).toBe(true);
    expect(swallowClick(1000, 1000 + CLICK_SWALLOW_MS)).toBe(true);
  });
  it('lets a later click through, and nothing is armed without a drag', () => {
    expect(swallowClick(1000, 1000 + CLICK_SWALLOW_MS + 1)).toBe(false);
    expect(swallowClick(null, 1000)).toBe(false);
  });
});

describe('a quick flick with no move in between (#176 playtest)', () => {
  const start = { x: 100, y: 700 };
  it('a release DRAG_START_PX or more away is a drag even without a move; under it is a tap', () => {
    expect(flickDrag(false, start, { x: 100, y: 700 - DRAG_START_PX })).toBe(true);
    expect(flickDrag(false, start, { x: 100, y: 700 - (DRAG_START_PX - 0.5) })).toBe(false);
    expect(flickDrag(false, start, { x: 400, y: 200 })).toBe(true);
  });

  it('a drag that already started is not a new flick', () => {
    expect(flickDrag(true, start, { x: 400, y: 200 })).toBe(false);
  });
});
