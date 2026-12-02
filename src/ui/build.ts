/**
 * What the build tray, the drag and the resting ghost are doing (plan 012 C.1-C.4). Screen state
 * only: nothing here goes to the server (012-3a ships with building off; 012-3b sends `place`).
 * Pure reducer; `buildStore.ts` holds it and `BuildUi.tsx` / `scene/BuildGhost.tsx` read it.
 */
import { isBuildableCell, type BuildKind, type Cell, type PlaceVerdict } from '../../shared/build';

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
  /** `끌어서 놓아요` over the tray. */
  hint: boolean;
  /** The tray has been opened once in this page: the first-open hint is spent. */
  hintSeen: boolean;
}

export const initialBuild: BuildState = { open: false, drag: null, ghost: null, hint: false, hintSeen: false };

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
  | { type: 'release'; outcome: 'drop' | 'cancel' }
  /** [취소] on the resting ghost. */
  | { type: 'discard' }
  /** A tile tapped without dragging (R6). */
  | { type: 'shortTap' }
  /** The hint's time is up, or a drag began. */
  | { type: 'hintDone' };

export function reduceBuild(state: BuildState, event: BuildEvent): BuildState {
  void state;
  void event;
  void isBuildableCell;
  throw new Error('TODO 012-3a');
}

/** The ghost to draw: the dragged one, else the resting one (hidden while a new drag aims off the table). */
export function shownGhost(state: BuildState): Ghost | null {
  void state;
  throw new Error('TODO 012-3a');
}

/** Buildable cells show on the ground during any drag, a re-drag included (R6). */
export function gridShown(state: BuildState): boolean {
  void state;
  throw new Error('TODO 012-3a');
}

/** Why a ghost is red, one line (C.3); null for `ok` and for `invalid` (no ghost is drawn then). */
export function verdictText(verdict: PlaceVerdict): string | null {
  void verdict;
  throw new Error('TODO 012-3a');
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
  void input;
  throw new Error('TODO 012-3a');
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
  void prev;
  void next;
  throw new Error('TODO 012-3a');
}
