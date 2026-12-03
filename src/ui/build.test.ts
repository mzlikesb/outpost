import { describe, expect, it } from 'vitest';
import { MAX_PLACED } from '../../shared/build';
import {
  cleanupFor,
  dragLineCell,
  trayMeta,
  gridShown,
  initialBuild,
  reduceBuild,
  shownGhost,
  stackPad,
  buildToggleShown,
  TILE_COST,
  TOGGLE_RESERVE_PX,
  SLOT_LINE_PX,
  trayNotice,
  verdictText,
  missReason,
  slotLine,
  hintInStack,
  STACK_SIDE_PX,
  MISS_MS,
  MISS_OFF_CELL,
  type BuildEvent,
  type BuildState,
  type BuildWatch,
} from './build';
import { TRAY_RESERVE_PX } from './buildGesture';

const run = (events: BuildEvent[], from: BuildState = initialBuild) => events.reduce(reduceBuild, from);
const A = { cx: 0, cz: 4 };
const B = { cx: 2, cz: 4 };
const OFF = { cx: 0, cz: 0 }; // the generator: not in the table

describe('open and close', () => {
  it('toggle opens with the first-time hint, once per page', () => {
    const s = run([{ type: 'toggle' }]);
    expect(s.open).toBe(true);
    expect(s.hint).toBe(true);
    const again = run([{ type: 'toggle' }, { type: 'toggle' }, { type: 'toggle' }]);
    expect(again.open).toBe(true);
    expect(again.hint).toBe(false);
  });

  it('closed, nothing but toggle does anything', () => {
    for (const e of [
      { type: 'dragStart', kind: 'comms' },
      { type: 'regrab' },
      { type: 'shortTap' },
      { type: 'aim', cell: A },
    ] as BuildEvent[]) {
      expect(reduceBuild(initialBuild, e)).toBe(initialBuild);
    }
  });

  it('toggle off and close both forget the drag and the ghost', () => {
    const placed = run([
      { type: 'toggle' },
      { type: 'dragStart', kind: 'comms' },
      { type: 'aim', cell: A },
      { type: 'release', outcome: 'drop' },
    ]);
    expect(placed.ghost).toEqual({ kind: 'comms', cell: A });
    for (const e of [{ type: 'toggle' }, { type: 'close' }] as BuildEvent[]) {
      const s = reduceBuild(placed, e);
      expect(s.open).toBe(false);
      expect(s.ghost).toBeNull();
      expect(s.drag).toBeNull();
    }
  });

  it('clear (tab hidden) drops the drag and the ghost but stays open', () => {
    const s = run([
      { type: 'toggle' },
      { type: 'dragStart', kind: 'oxygen' },
      { type: 'aim', cell: A },
      { type: 'release', outcome: 'drop' },
      { type: 'dragStart', kind: 'comms' },
      { type: 'clear' },
    ]);
    expect(s).toMatchObject({ open: true, drag: null, ghost: null });
  });
});

describe('new drag (C.3)', () => {
  const opened = run([{ type: 'toggle' }]);

  it('starting a drag ends the hint and shows the grid', () => {
    const s = reduceBuild(opened, { type: 'dragStart', kind: 'oxygen' });
    expect(s.hint).toBe(false);
    expect(s.drag).toEqual({ mode: 'new', kind: 'oxygen', cell: null });
    expect(gridShown(s)).toBe(true);
    expect(gridShown(opened)).toBe(false);
  });

  it('aims on table cells only; off the table the ghost hides', () => {
    const s = run(
      [
        { type: 'dragStart', kind: 'oxygen' },
        { type: 'aim', cell: A },
      ],
      opened,
    );
    expect(shownGhost(s)).toEqual({ kind: 'oxygen', cell: A });
    const off = reduceBuild(s, { type: 'aim', cell: OFF });
    expect(off.drag).toEqual({ mode: 'new', kind: 'oxygen', cell: null });
    expect(shownGhost(off)).toBeNull();
    expect(shownGhost(reduceBuild(s, { type: 'aim', cell: null }))).toBeNull();
  });

  it('drop leaves the ghost on the cell', () => {
    const s = run(
      [
        { type: 'dragStart', kind: 'oxygen' },
        { type: 'aim', cell: A },
        { type: 'release', outcome: 'drop' },
      ],
      opened,
    );
    expect(s.drag).toBeNull();
    expect(s.ghost).toEqual({ kind: 'oxygen', cell: A });
    expect(gridShown(s)).toBe(false);
  });

  it('a drop with no aimed cell is a cancel', () => {
    const s = run(
      [
        { type: 'dragStart', kind: 'oxygen' },
        { type: 'release', outcome: 'drop' },
      ],
      opened,
    );
    expect(s.ghost).toBeNull();
    expect(s.drag).toBeNull();
  });

  it('a new tile hides the resting ghost; dropping replaces it, cancelling brings it back (C.4)', () => {
    const resting = run(
      [
        { type: 'dragStart', kind: 'oxygen' },
        { type: 'aim', cell: A },
        { type: 'release', outcome: 'drop' },
      ],
      opened,
    );
    const dragging = reduceBuild(resting, { type: 'dragStart', kind: 'comms' });
    expect(shownGhost(dragging)).toBeNull();
    const replaced = run(
      [
        { type: 'aim', cell: B },
        { type: 'release', outcome: 'drop' },
      ],
      dragging,
    );
    expect(replaced.ghost).toEqual({ kind: 'comms', cell: B });
    const back = run(
      [
        { type: 'aim', cell: B },
        { type: 'release', outcome: 'cancel' },
      ],
      dragging,
    );
    expect(back.ghost).toEqual({ kind: 'oxygen', cell: A });
    expect(shownGhost(back)).toEqual({ kind: 'oxygen', cell: A });
  });

  it('a second dragStart while dragging is ignored', () => {
    const s = reduceBuild(opened, { type: 'dragStart', kind: 'oxygen' });
    expect(reduceBuild(s, { type: 'dragStart', kind: 'comms' })).toBe(s);
  });
});

describe('re-drag of the resting ghost (C.4)', () => {
  const resting = run([
    { type: 'toggle' },
    { type: 'dragStart', kind: 'comms' },
    { type: 'aim', cell: A },
    { type: 'release', outcome: 'drop' },
  ]);

  it('regrab starts on the ghost cell, shows the grid, and the ghost does not jump', () => {
    const s = reduceBuild(resting, { type: 'regrab' });
    expect(s.drag).toEqual({ mode: 'move', kind: 'comms', cell: A });
    expect(shownGhost(s)).toEqual({ kind: 'comms', cell: A });
    expect(gridShown(s)).toBe(true);
  });

  it('off the table the ghost keeps the last valid cell', () => {
    const s = run(
      [{ type: 'regrab' }, { type: 'aim', cell: B }, { type: 'aim', cell: OFF }, { type: 'aim', cell: null }],
      resting,
    );
    expect(shownGhost(s)).toEqual({ kind: 'comms', cell: B });
  });

  it('letting go keeps it where it is, whatever the outcome says (no band on a re-drag)', () => {
    for (const outcome of ['drop', 'cancel'] as const) {
      const s = run([{ type: 'regrab' }, { type: 'aim', cell: B }, { type: 'release', outcome }], resting);
      expect(s.ghost).toEqual({ kind: 'comms', cell: B });
      expect(s.drag).toBeNull();
    }
  });

  it('regrab without a resting ghost does nothing', () => {
    const opened = run([{ type: 'toggle' }]);
    expect(reduceBuild(opened, { type: 'regrab' })).toBe(opened);
  });

  it('[취소] discards the ghost', () => {
    expect(reduceBuild(resting, { type: 'discard' }).ghost).toBeNull();
  });
});

describe('the hint stays until a drag starts (#176 playtest)', () => {
  it('the first-open hint has no timer: aims, discards and other events leave it; a drag start ends it', () => {
    const opened = run([{ type: 'toggle' }, { type: 'discard' }, { type: 'aim', cell: A }, { type: 'missDone' }]);
    expect(opened.hint).toBe(true);
    expect(reduceBuild(opened, { type: 'dragStart', kind: 'comms' }).hint).toBe(false);
  });

  it('a short tap shows it again, until the next drag start', () => {
    const dragged = run([
      { type: 'toggle' },
      { type: 'dragStart', kind: 'comms' },
      { type: 'release', outcome: 'cancel' },
    ]);
    expect(dragged.hint).toBe(false);
    const tapped = reduceBuild(dragged, { type: 'shortTap' });
    expect(tapped.hint).toBe(true);
    expect(run([{ type: 'missDone' }, { type: 'discard' }], tapped).hint).toBe(true);
    expect(reduceBuild(tapped, { type: 'dragStart', kind: 'oxygen' }).hint).toBe(false);
  });
});

describe('a drop that missed says why (#176 playtest)', () => {
  const at = { finger: { x: 100, y: 300 }, inCanvas: true, bandTop: 700, cancelled: false };

  it('off a cell (or off the canvas): "놓을 칸" line; on a red cell: its reason', () => {
    expect(missReason({ ...at, cell: null, verdict: null })).toBe(MISS_OFF_CELL);
    expect(missReason({ ...at, inCanvas: false, cell: A, verdict: 'ok' })).toBe(MISS_OFF_CELL);
    expect(missReason({ ...at, cell: A, verdict: 'occupied' })).toBe('이미 지은 곳이에요');
    expect(missReason({ ...at, cell: A, verdict: 'noParts' })).toBe('부품을 먼저 주워요');
  });

  it('no line for a drop that counted, a cancel on the band (top edge included) or a pointercancel', () => {
    expect(missReason({ ...at, cell: A, verdict: 'ok' })).toBeNull();
    expect(missReason({ ...at, finger: { x: 100, y: 700 }, cell: null, verdict: null })).toBeNull();
    expect(missReason({ ...at, finger: { x: 100, y: 699 }, cell: null, verdict: null })).toBe(MISS_OFF_CELL);
    expect(missReason({ ...at, cancelled: true, cell: null, verdict: null })).toBeNull();
  });

  it('the reducer keeps the line after a cancelled new drag until missDone, a new drag or closing', () => {
    const missed = run([
      { type: 'toggle' },
      { type: 'dragStart', kind: 'comms' },
      { type: 'release', outcome: 'cancel', miss: MISS_OFF_CELL },
    ]);
    expect(missed.miss).toBe(MISS_OFF_CELL);
    expect(reduceBuild(missed, { type: 'missDone' }).miss).toBeNull();
    expect(reduceBuild(missed, { type: 'dragStart', kind: 'comms' }).miss).toBeNull();
    expect(reduceBuild(missed, { type: 'toggle' }).miss).toBeNull();
    const dropped = run(
      [
        { type: 'dragStart', kind: 'comms' },
        { type: 'aim', cell: A },
        { type: 'release', outcome: 'drop' },
      ],
      missed,
    );
    expect(dropped.miss).toBeNull();
  });

  it('shows for a couple of seconds', () => {
    expect(MISS_MS).toBeGreaterThanOrEqual(2000);
    expect(MISS_MS).toBeLessThanOrEqual(3000);
  });

  it("the slot line: tray notice, then the miss, then the hint, then the resting ghost's reason", () => {
    const notice = { text: '부품을 먼저 주워요', fetch: true };
    expect(slotLine({ notice, miss: 'x', hint: true, resting: 'y' })).toBe(notice);
    expect(slotLine({ notice: null, miss: 'x', hint: true, resting: 'y' })).toEqual({ text: 'x', fetch: false });
    expect(slotLine({ notice: null, miss: null, hint: true, resting: 'y' })).toEqual({
      text: '끌어서 놓아요',
      fetch: false,
    });
    expect(slotLine({ notice: null, miss: null, hint: false, resting: 'y' })).toEqual({ text: 'y', fetch: false });
    expect(slotLine({ notice: null, miss: null, hint: false, resting: null })).toBeNull();
  });
});

describe('verdictText (C.3)', () => {
  it('a line for each red reason, none for ok and invalid', () => {
    expect(verdictText('ok')).toBeNull();
    expect(verdictText('invalid')).toBeNull();
    expect(verdictText('occupied')).toBe('이미 지은 곳이에요');
    expect(verdictText('full')).toBe('더 지을 자리가 없어요');
    expect(verdictText('blackout')).toBe('정전 중엔 발전기부터');
    expect(verdictText('noParts')).toBe('부품을 먼저 주워요');
  });
});

describe('trayNotice (C.1)', () => {
  const base = { parts: 2, placedCount: 3, freeCount: 6, blackout: false };
  it('nothing when a tile may be dragged', () => {
    expect(trayNotice(base)).toBeNull();
  });
  it('no parts: fetch the piece', () => {
    expect(trayNotice({ ...base, parts: 0 })).toEqual({ text: '부품을 먼저 주워요', fetch: true });
    expect(trayNotice({ ...base, parts: 1 })).toBeNull();
  });
  it('full at MAX_PLACED, or with no free cell', () => {
    expect(trayNotice({ ...base, placedCount: MAX_PLACED })).toEqual({ text: '더 지을 자리가 없어요', fetch: false });
    expect(trayNotice({ ...base, placedCount: MAX_PLACED - 1 })).toBeNull();
    expect(trayNotice({ ...base, freeCount: 0 })).toEqual({ text: '더 지을 자리가 없어요', fetch: false });
  });
  it('blackout, with the demolish tail once something stands', () => {
    expect(trayNotice({ ...base, blackout: true, placedCount: 0 })).toEqual({
      text: '정전 중엔 발전기부터',
      fetch: false,
    });
    expect(trayNotice({ ...base, blackout: true, placedCount: 1 })).toEqual({
      text: '정전 중엔 발전기부터 · 지은 모듈을 철거하면 부품 1개',
      fetch: false,
    });
  });
  it('order: full before blackout before no parts', () => {
    expect(trayNotice({ parts: 0, placedCount: MAX_PLACED, freeCount: 0, blackout: true })?.text).toBe(
      '더 지을 자리가 없어요',
    );
    expect(trayNotice({ parts: 0, placedCount: 2, freeCount: 5, blackout: true })?.fetch).toBe(false);
  });
});

describe('cleanupFor (C.4 정리)', () => {
  const calm: BuildWatch = { panel: false, canBuild: true, visible: true };
  it('nothing changed, nothing to do', () => {
    expect(cleanupFor(calm, calm)).toBeNull();
    expect(cleanupFor(calm, { ...calm })).toBeNull();
  });
  it('a panel opening closes', () => {
    expect(cleanupFor(calm, { ...calm, panel: true })).toBe('close');
    expect(cleanupFor({ ...calm, panel: true }, { ...calm, panel: true })).toBeNull();
    expect(cleanupFor({ ...calm, panel: true }, calm)).toBeNull();
  });
  it('the socket dropping or the protocol mismatching closes', () => {
    expect(cleanupFor(calm, { ...calm, canBuild: false })).toBe('close');
    expect(cleanupFor({ ...calm, canBuild: false }, calm)).toBeNull();
  });
  it('the tab hiding clears', () => {
    expect(cleanupFor(calm, { ...calm, visible: false })).toBe('clear');
    expect(cleanupFor({ ...calm, visible: false }, calm)).toBeNull();
  });
  it('close wins when both happen at once', () => {
    expect(cleanupFor(calm, { panel: false, canBuild: false, visible: false })).toBe('close');
  });
});

describe('QA #172 fixes', () => {
  const opened = run([{ type: 'toggle' }]);

  it("trayMeta says how many stand base-wide in words, never in the store chip's bare `n/5` form (#174 playtest)", () => {
    expect(trayMeta(0)).toBe(`지은 모듈 0/${MAX_PLACED}`);
    expect(trayMeta(3)).toBe(`지은 모듈 3/${MAX_PLACED}`);
    expect(trayMeta(3)).not.toMatch(/^부품/);
  });

  it('each tile says what one build costs (#174 playtest: "부품 1 · 0/9" read as "9 parts needed")', () => {
    expect(TILE_COST).toBe('부품 1개');
  });

  it('dragLineCell: the line follows the ghost, so it hides with it off the table (C.3)', () => {
    const on = run(
      [
        { type: 'dragStart', kind: 'oxygen' },
        { type: 'aim', cell: A },
      ],
      opened,
    );
    expect(dragLineCell(on)).toEqual(A);
    expect(dragLineCell(reduceBuild(on, { type: 'aim', cell: OFF }))).toBeNull();
    expect(dragLineCell(reduceBuild(on, { type: 'aim', cell: null }))).toBeNull();
    expect(dragLineCell(opened)).toBeNull();
  });

  it('aiming at the same cell again keeps the same state (no render per pointermove)', () => {
    const on = run(
      [
        { type: 'dragStart', kind: 'oxygen' },
        { type: 'aim', cell: A },
      ],
      opened,
    );
    expect(reduceBuild(on, { type: 'aim', cell: { ...A } })).toBe(on);
    const off = reduceBuild(on, { type: 'aim', cell: OFF });
    expect(reduceBuild(off, { type: 'aim', cell: null })).toBe(off);
    const moving = run([{ type: 'release', outcome: 'drop' }, { type: 'regrab' }], on);
    expect(reduceBuild(moving, { type: 'aim', cell: { ...A } })).toBe(moving);
  });
});

describe('bottom stack and the build controls (012-3a QA ⑤)', () => {
  it('building open: the stack rises above the open tray and its slot line, so a toast is never behind either', () => {
    expect(stackPad({ buildOpen: true, toggleShown: true })).toEqual({
      bottom: TRAY_RESERVE_PX + SLOT_LINE_PX,
      right: 0,
    });
    // The slot pill (.build-slot) sits 6 px over the tray and is at most 44 px tall.
    expect(SLOT_LINE_PX).toBeGreaterThanOrEqual(6 + 44);
  });

  it('[건설] alone on the bottom row: the stack keeps clear of it on the right', () => {
    expect(stackPad({ buildOpen: false, toggleShown: true })).toEqual({ bottom: 0, right: TOGGLE_RESERVE_PX });
    // 16 px gutter + 72 px button + 16 px air.
    expect(TOGGLE_RESERVE_PX).toBeGreaterThanOrEqual(16 + 72 + 8);
  });

  it('a panel hides [건설]: the stack is as before', () => {
    expect(stackPad({ buildOpen: false, toggleShown: false })).toEqual({ bottom: 0, right: 0 });
  });
});

describe('[건설] waits for the base (#174 playtest: it showed alone over the loading screen)', () => {
  it('hidden until the scene has loaded and the first snapshot is in, and while a drag runs', () => {
    expect(buildToggleShown({ loaded: false, hasBase: false, dragging: false })).toBe(false);
    expect(buildToggleShown({ loaded: true, hasBase: false, dragging: false })).toBe(false);
    expect(buildToggleShown({ loaded: false, hasBase: true, dragging: false })).toBe(false);
    expect(buildToggleShown({ loaded: true, hasBase: true, dragging: false })).toBe(true);
    expect(buildToggleShown({ loaded: true, hasBase: true, dragging: true })).toBe(false);
  });
});

describe('the bottom hint beside [건설] on a phone (neon #176)', () => {
  const base = { hint: true, buildOpen: false, toast: false, phone: true };
  it('a phone hides the hint while a toast is up (one line, not the same ask twice)', () => {
    expect(hintInStack({ ...base, toast: true })).toBe(false);
    expect(hintInStack(base)).toBe(true);
  });

  it('a wide screen keeps both; building open or no hint hides it', () => {
    expect(hintInStack({ ...base, phone: false, toast: true })).toBe(true);
    expect(hintInStack({ ...base, buildOpen: true })).toBe(false);
    expect(hintInStack({ ...base, hint: false })).toBe(false);
  });

  it('the stack keeps at least 12 px from the left edge and from [건설]', () => {
    expect(STACK_SIDE_PX).toBeGreaterThanOrEqual(12);
    // [건설]: 16 px from the right, at least 72 px wide; the stack's right padding leaves 12 px more.
    expect(stackPad({ buildOpen: false, toggleShown: true }).right).toBeGreaterThanOrEqual(16 + 72 + 12);
  });
});
