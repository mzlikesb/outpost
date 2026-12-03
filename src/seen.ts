/**
 * `lastSeenAt` and the `새로` marks (plan 012 D.3, tasks R1). Pure. The time is *server* time: it only
 * moves to the `serverNow` of a message this tab applied, and only while the tab was really looking
 * (linked and visible), so what was built while it was away or cut off is still newer than it.
 */
import type { PlacedModule } from '../shared/build';

/** How long a `새로` mark stays (ms). */
export const FRESH_MS = 10_000;
/** The tick that moves the time while looking (ms). */
export const SEEN_TICK_MS = 60_000;
/**
 * The scene's first frames after the loading screen lifts are the heaviest: what is new (`새로`, its
 * toast) and the build nudge wait this long after it, so they are not spent while the screen catches up.
 */
export const SETTLE_MS = 1500;
const KEY = 'outpost.lastSeenAt';

export interface SeenState {
  lastSeenAt: number | null;
  /** The newest `serverNow` of a message applied here (it may not be seen yet). */
  appliedAt: number | null;
  visible: boolean;
  /** The next applied message compares first (the tab just became visible, R1). */
  compareDue: boolean;
  /** id -> `performance.now()` ms the mark ends, in the order they were marked; expired ones stay while listed. */
  fresh: Readonly<Record<string, number>>;
}

export type SeenEvent =
  | {
      type: 'applied';
      snapshot: boolean;
      placed: boolean;
      serverNow: number;
      list: readonly PlacedModule[];
      linked: boolean;
      now: number;
      /** The id a live `placed` brought: it landed in front of this tab, so it is never new. */
      arrived?: string;
    }
  | { type: 'visibility'; visible: boolean; list: readonly PlacedModule[] | null; linked: boolean; now: number }
  | { type: 'tick'; linked: boolean; now: number }
  | { type: 'pagehide'; linked: boolean };

export function initialSeen(lastSeenAt: number | null, visible: boolean): SeenState {
  return { lastSeenAt, appliedAt: null, visible, compareDue: false, fresh: {} };
}

const maxOf = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));

/** Marks the listed modules newer than the time (not already marked) and drops marks of ones no longer listed. */
function compare(
  state: SeenState,
  list: readonly PlacedModule[],
  now: number,
  mark = true,
  arrived?: string,
): { state: SeenState; added: number } {
  const fresh: Record<string, number> = {};
  for (const m of list) if (m.id in state.fresh) fresh[m.id] = state.fresh[m.id]!;
  let added = 0;
  if (mark && state.lastSeenAt !== null) {
    for (const m of list) {
      if (m.placedAt > state.lastSeenAt && !(m.id in fresh) && m.id !== arrived) {
        fresh[m.id] = now + FRESH_MS;
        added++;
      }
    }
  }
  return { state: { ...state, fresh }, added };
}

const advance = (state: SeenState): SeenState => {
  const lastSeenAt = maxOf(state.lastSeenAt, state.appliedAt);
  return lastSeenAt === state.lastSeenAt ? state : { ...state, lastSeenAt };
};

export function reduceSeen(state: SeenState, event: SeenEvent): { state: SeenState; newlyFresh: number } {
  switch (event.type) {
    case 'applied': {
      let s: SeenState = { ...state, appliedAt: maxOf(state.appliedAt, event.serverNow) };
      let newlyFresh = 0;
      if (!s.visible || !event.linked) {
        return { state: compare(s, event.list, event.now, false).state, newlyFresh };
      }
      const due = event.snapshot || s.compareDue;
      if (due) {
        const r = compare(s, event.list, event.now, true, event.arrived);
        s = { ...r.state, compareDue: false };
        newlyFresh = r.added;
      } else s = compare(s, event.list, event.now, false).state;
      if (event.snapshot || event.placed || due) s = advance(s);
      return { state: s, newlyFresh };
    }
    case 'visibility': {
      if (!event.visible) {
        const was = state.visible && event.linked ? advance(state) : state;
        return { state: { ...was, visible: false, compareDue: false }, newlyFresh: 0 };
      }
      const s = { ...state, visible: true, compareDue: true };
      if (!event.linked || !event.list) return { state: s, newlyFresh: 0 };
      const r = compare(s, event.list, event.now);
      return { state: r.state, newlyFresh: r.added };
    }
    case 'tick':
      // Expired marks stay (hidden by `isFresh`) until their module leaves the list, so a compare
      // that runs later with the time not yet moved never marks the same module twice.
      return { state: state.visible && event.linked && !state.compareDue ? advance(state) : state, newlyFresh: 0 };
    case 'pagehide':
      return { state: state.visible && event.linked ? advance(state) : state, newlyFresh: 0 };
  }
}

export function isFresh(state: SeenState, id: string, now: number): boolean {
  const until = state.fresh[id];
  return until !== undefined && now < until;
}

/** The soonest end (`performance.now()` ms) of a mark still showing at `now`; null when none is. */
export function nextFreshExpiry(state: SeenState, now: number): number | null {
  let next: number | null = null;
  for (const until of Object.values(state.fresh)) if (until > now && (next === null || until < next)) next = until;
  return next;
}

/**
 * How long (ms from `realNow`) until the render clock must move: to the soonest mark ending after
 * `renderNow` (the clock the marks are drawn at), at once if that end is already past. Null when the
 * render clock is past every end. Waiting on the render clock (not the real one) means a timer
 * cancelled by a state change never leaves an ended mark drawn (Codex #176).
 */
export function freshTickDelay(state: SeenState, renderNow: number, realNow: number): number | null {
  const next = nextFreshExpiry(state, renderNow);
  return next === null ? null : Math.max(0, next - realNow);
}

/** The listed modules whose mark shows at `now`. */
export function freshShown<M extends { id: string }>(state: SeenState, list: readonly M[], now: number): M[] {
  return list.filter((m) => isFresh(state, m.id, now));
}

/** The ids with a live mark, in the order they were marked. */
export function freshIds(state: SeenState, now: number): string[] {
  return Object.entries(state.fresh)
    .filter(([, until]) => now < until)
    .map(([id]) => id);
}

export function readLastSeen(storage: Pick<Storage, 'getItem'> | null): number | null {
  try {
    const raw = storage?.getItem(KEY) ?? null;
    if (raw === null || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeLastSeen(storage: Pick<Storage, 'setItem'> | null, value: number): void {
  try {
    storage?.setItem(KEY, String(value));
  } catch {
    // Storage can be full, denied or missing: the marks just start from nothing next time.
  }
}
