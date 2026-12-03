/**
 * What the build tray, the drag and the resting ghost are doing (plan 012 C.1-C.4). Screen state
 * only: nothing here goes to the server (012-3a ships with building off; 012-3b sends `place`).
 * Pure reducer; `buildStore.ts` holds it and `BuildUi.tsx` / `scene/BuildGhost.tsx` read it.
 */
import { MAX_PLACED, isBuildableCell, type BuildKind, type Cell, type PlaceVerdict } from '../../shared/build';
import { TRAY_RESERVE_PX, inCancelBand, type Pt } from './buildGesture';

/** A ghost on a cell. */
export interface Ghost {
  kind: BuildKind;
  cell: Cell;
}

/**
 * A drag in progress. `new`: a tile off the tray; `cell` is the aimed cell (null when the aim is
 * off the table, the ghost hides). `move`: the resting ghost picked up again; `cell` never leaves
 * the table (the last valid cell is kept).
 */
export type BuildDrag =
  { mode: 'new'; kind: BuildKind; cell: Cell | null } | { mode: 'move'; kind: BuildKind; cell: Cell };

export interface BuildState {
  open: boolean;
  drag: BuildDrag | null;
  /** The ghost left after a drop, waiting for [짓기] or [취소]. Hidden (not dropped) while a new drag runs. */
  ghost: Ghost | null;
  /** `끌어서 놓아요` over the tray, until a drag starts (#176 playtest: a timer hid it too soon). */
  hint: boolean;
  /** Why the last new drag did not land (`missReason`), shown over the tray for `MISS_MS`. */
  miss: string | null;
  /** The tray has been opened once in this page: the first-open hint is spent. */
  hintSeen: boolean;
}

export const initialBuild: BuildState = {
  open: false,
  drag: null,
  ghost: null,
  hint: false,
  hintSeen: false,
  miss: null,
};

export type BuildEvent =
  /** [건설]: opens (the first time with the hint), or closes and forgets the drag and the ghost. */
  | { type: 'toggle' }
  /** Leave build mode: a panel opened, the socket or protocol went bad. */
  | { type: 'close' }
  /** Drop the drag and the ghost but stay open: the tab was hidden. */
  | { type: 'clear' }
  /** A tile press passed `DRAG_START_PX`. */
  | { type: 'dragStart'; kind: BuildKind }
  /** A press grabbed the resting ghost (`regrabHit`). */
  | { type: 'regrab' }
  /** The cell under the aim (new) or the relative point (move), null when there is none. */
  | { type: 'aim'; cell: Cell | null }
  /** The finger let go: `releaseOutcome` for a new drag; a move always stays where it is. */
  | { type: 'release'; outcome: 'drop' | 'cancel'; miss?: string | null }
  /** [취소] on the resting ghost. */
  | { type: 'discard' }
  /** A tile tapped without dragging (R6). */
  | { type: 'shortTap' }
  /** The miss line's time is up. */
  | { type: 'missDone' };

export function reduceBuild(state: BuildState, event: BuildEvent): BuildState {
  if (event.type === 'toggle') {
    if (state.open) return { ...state, open: false, drag: null, ghost: null, hint: false, miss: null };
    return { ...state, open: true, hint: !state.hintSeen, hintSeen: true };
  }
  if (!state.open) return state;
  switch (event.type) {
    case 'close':
      return { ...state, open: false, drag: null, ghost: null, hint: false, miss: null };
    case 'clear':
      return state.drag || state.ghost ? { ...state, drag: null, ghost: null } : state;
    case 'dragStart':
      if (state.drag) return state;
      return { ...state, hint: false, miss: null, drag: { mode: 'new', kind: event.kind, cell: null } };
    case 'regrab':
      if (state.drag || !state.ghost) return state;
      return { ...state, miss: null, drag: { mode: 'move', kind: state.ghost.kind, cell: state.ghost.cell } };
    case 'aim': {
      const d = state.drag;
      if (!d) return state;
      const cell = event.cell && isBuildableCell(event.cell) ? event.cell : null;
      // Same cell, same state: a pointermove inside one cell renders nothing.
      const same =
        cell === d.cell || (cell !== null && d.cell !== null && cell.cx === d.cell.cx && cell.cz === d.cell.cz);
      if (same) return state;
      if (d.mode === 'move') return cell ? { ...state, drag: { ...d, cell } } : state;
      return { ...state, drag: { ...d, cell } };
    }
    case 'release': {
      const d = state.drag;
      if (!d) return state;
      if (d.mode === 'move') return { ...state, drag: null, ghost: { kind: d.kind, cell: d.cell } };
      if (event.outcome === 'drop' && d.cell) return { ...state, drag: null, ghost: { kind: d.kind, cell: d.cell } };
      return { ...state, drag: null, miss: event.miss ?? null };
    }
    case 'discard':
      return state.ghost ? { ...state, ghost: null } : state;
    case 'shortTap':
      return { ...state, hint: true };
    case 'missDone':
      return state.miss ? { ...state, miss: null } : state;
  }
}

/** The tray's small line (C.1): how many modules stand base-wide, in words (#174 playtest). */
export function trayMeta(placedCount: number): string {
  return `지은 모듈 ${placedCount}/${MAX_PLACED}`;
}

/** Under each tile's name: what one build takes from the store (#174 playtest). */
export const TILE_COST = '부품 1개';

/**
 * [건설] shows once the scene has loaded and the first snapshot is in (#174 playtest: it stood alone
 * over the loading screen), and hides while a ghost is dragged.
 */
export function buildToggleShown(input: { loaded: boolean; hasBase: boolean; dragging: boolean }): boolean {
  return input.loaded && input.hasBase && !input.dragging;
}

/** The cell the finger-to-ghost line of a new drag points at: the ghost's, so the line hides with it. */
export function dragLineCell(state: BuildState): Cell | null {
  return state.drag?.mode === 'new' ? state.drag.cell : null;
}

/** The ghost to draw: the dragged one, else the resting one (hidden while a new drag aims off the table). */
export function shownGhost(state: BuildState): Ghost | null {
  if (state.drag) return state.drag.cell ? { kind: state.drag.kind, cell: state.drag.cell } : null;
  return state.ghost;
}

/** Buildable cells show on the ground during any drag, a re-drag included (R6). */
export function gridShown(state: BuildState): boolean {
  return state.open && state.drag !== null;
}

/** Why a ghost is red, one line (C.3); null for `ok` and for `invalid` (no ghost is drawn then). */
/** How long a miss line stays (ms). */
export const MISS_MS = 2500;
/** A new drag let go where there is no cell to build on. */
export const MISS_OFF_CELL = '빛나는 칸 위에 놓아요';

/**
 * Why a new drag let go did not land (#176 playtest: "nothing happened"), or null: a drop that counts,
 * a deliberate cancel on the band, or a `pointercancel` say nothing. Off the canvas or off the table:
 * `MISS_OFF_CELL`; on a red cell: its `verdictText`.
 */
export function missReason(input: {
  finger: Pt;
  inCanvas: boolean;
  bandTop: number;
  cancelled: boolean;
  cell: Cell | null;
  verdict: PlaceVerdict | null;
}): string | null {
  if (input.cancelled || inCancelBand(input.finger, input.bandTop)) return null;
  if (!input.inCanvas || input.cell === null || input.verdict === null) return MISS_OFF_CELL;
  return input.verdict === 'ok' ? null : (verdictText(input.verdict) ?? MISS_OFF_CELL);
}

export interface SlotLine {
  text: string;
  /** Tapping it closes the tray and pings the piece (`trayNotice`'s no-parts line). */
  fetch: boolean;
}

/** The one line over the tray: the tray notice, then a miss, then the hint, then the resting ghost's reason. */
export function slotLine(input: {
  notice: SlotLine | null;
  miss: string | null;
  hint: boolean;
  resting: string | null;
}): SlotLine | null {
  if (input.notice) return input.notice;
  if (input.miss) return { text: input.miss, fetch: false };
  if (input.hint) return { text: '끌어서 놓아요', fetch: false };
  return input.resting ? { text: input.resting, fetch: false } : null;
}

export function verdictText(verdict: PlaceVerdict): string | null {
  switch (verdict) {
    case 'occupied':
      return '이미 지은 곳이에요';
    case 'full':
      return '더 지을 자리가 없어요';
    case 'blackout':
      return '정전 중엔 발전기부터';
    case 'noParts':
      return '부품을 먼저 주워요';
    default:
      return null;
  }
}

/**
 * The tray's line when nothing can be built now (C.1), in `placeVerdict`'s order: full (`MAX_PLACED`
 * or no free cell) → blackout (with the demolish tail once anything stands) → no parts (`fetch`:
 * tapping it closes the tray and pings the piece). Null when a tile may be dragged.
 */
export function trayNotice(input: {
  parts: number;
  placedCount: number;
  freeCount: number;
  blackout: boolean;
}): { text: string; fetch: boolean } | null {
  if (input.placedCount >= MAX_PLACED || input.freeCount === 0) return { text: '더 지을 자리가 없어요', fetch: false };
  if (input.blackout) {
    const tail = input.placedCount > 0 ? ' · 지은 모듈을 철거하면 부품 1개' : '';
    return { text: `정전 중엔 발전기부터${tail}`, fetch: false };
  }
  if (input.parts < 1) return { text: '부품을 먼저 주워요', fetch: true };
  return null;
}

/** What the build UI watches outside itself. */
export interface BuildWatch {
  /** A module panel or the record panel is open. */
  panel: boolean;
  /** `canBuild`: socket open, WS snapshot in, protocol matches. */
  canBuild: boolean;
  /** `document.visibilityState === 'visible'`. */
  visible: boolean;
}

/**
 * The event a change outside asks for (C.4 정리): a panel opening or building becoming impossible
 * closes; the tab going hidden clears the drag and the ghost. Null when nothing changed that matters.
 */
export function cleanupFor(prev: BuildWatch, next: BuildWatch): 'close' | 'clear' | null {
  if (next.panel && !prev.panel) return 'close';
  if (!next.canBuild && prev.canBuild) return 'close';
  if (!next.visible && prev.visible) return 'clear';
  return null;
}

/** [건설] button: 16 px gutter + 72 px button + 16 px air, so the bottom stack never runs under it. */
export const TOGGLE_RESERVE_PX = 104;
/** The one-line slot over the open tray (`.build-slot`: 6 px gap + a pill up to 44 px tall) and air. */
export const SLOT_LINE_PX = 52;

/** Least air between the bottom stack and the left edge (neon #176). */
export const STACK_SIDE_PX = 12;

/**
 * The bottom hint `고장 난 모듈을 눌러 보세요` in the stack: never while building is open, and on a
 * phone not while a toast is up, so the narrow row left of [건설] holds one line (neon #176).
 */
export function hintInStack(input: { hint: boolean; buildOpen: boolean; toast: boolean; phone: boolean }): boolean {
  return input.hint && !input.buildOpen && !(input.phone && input.toast);
}

/**
 * Extra padding of the bottom stack (C.1, C.5): above the tray and its one-line slot while building is open, clear of the
 * [건설] button on the right while that is alone on the bottom row.
 */
export function stackPad(input: { buildOpen: boolean; toggleShown: boolean }): { bottom: number; right: number } {
  if (input.buildOpen) return { bottom: TRAY_RESERVE_PX + SLOT_LINE_PX, right: 0 };
  return { bottom: 0, right: input.toggleShown ? TOGGLE_RESERVE_PX : 0 };
}
