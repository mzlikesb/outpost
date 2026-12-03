import { describe, expect, it } from 'vitest';
import type { PlacedModule } from '../shared/build';
import {
  FRESH_MS,
  freshIds,
  initialSeen,
  isFresh,
  nextFreshExpiry,
  freshTickDelay,
  freshShown,
  readLastSeen,
  reduceSeen,
  writeLastSeen,
  type SeenEvent,
  type SeenState,
} from './seen';

/**
 * `lastSeenAt` (plan 012 D.3 + tasks R1): server time, advanced only to the `serverNow` of a message
 * this tab applied, only while it was really looking (linked and visible). The pure state machine.
 */

const T = 1_800_000_000_000;
const mod = (id: string, placedAt: number): PlacedModule => ({
  id,
  kind: 'comms',
  cx: 0,
  cz: 4,
  placedAt,
  reqId: `r${id}`,
});

const old = mod('old', T - 5000);
const b = mod('b', T + 1000);
const c = mod('c', T + 2000);

/** Applies events in order and keeps the sum of `newlyFresh`. */
function run(state: SeenState, events: SeenEvent[]): { state: SeenState; fresh: number } {
  let fresh = 0;
  for (const e of events) {
    const r = reduceSeen(state, e);
    state = r.state;
    fresh += r.newlyFresh;
  }
  return { state, fresh };
}

const snap = (serverNow: number, placed: PlacedModule[], now = 0, linked = true): SeenEvent => ({
  type: 'applied',
  snapshot: true,
  placed: true,
  serverNow,
  list: placed,
  linked,
  now,
});
const placedMsg = (serverNow: number, list: PlacedModule[], now = 0, linked = true, arrived?: string): SeenEvent => ({
  type: 'applied',
  snapshot: false,
  placed: true,
  serverNow,
  list,
  linked,
  now,
  arrived,
});
/** A versioned message that is not a `placed` (`parts`, `demolished`, a `repaired` with a clock). */
const other = (serverNow: number, list: PlacedModule[], now = 0, linked = true): SeenEvent => ({
  type: 'applied',
  snapshot: false,
  placed: false,
  serverNow,
  list,
  linked,
  now,
});
const show = (list: PlacedModule[] | null, now = 0, linked = true): SeenEvent => ({
  type: 'visibility',
  visible: true,
  list,
  linked,
  now,
});
const hide = (linked = true): SeenEvent => ({ type: 'visibility', visible: false, list: null, linked, now: 0 });
const tick = (now = 0, linked = true): SeenEvent => ({ type: 'tick', linked, now });
const pagehide = (linked = true): SeenEvent => ({ type: 'pagehide', linked });

/** A tab that last saw the base at server time T, open and visible. */
const watching = () => run(initialSeen(T, true), [snap(T, [old])]).state;

describe('reduceSeen: first look', () => {
  it('a snapshot compares with the stored time first, then moves it to that snapshot', () => {
    const r = run(initialSeen(T, true), [snap(T + 5000, [old, b, c], 100)]);
    expect(r.fresh).toBe(2);
    expect(freshIds(r.state, 100)).toEqual(['b', 'c']);
    expect(r.state.lastSeenAt).toBe(T + 5000);
  });

  it('placedAt equal to lastSeenAt is not new; one millisecond later is', () => {
    const r1 = run(initialSeen(T + 1000, true), [snap(T + 5000, [b])]);
    expect(r1.fresh).toBe(0);
    const r2 = run(initialSeen(T + 999, true), [snap(T + 5000, [b])]);
    expect(r2.fresh).toBe(1);
  });

  it('nothing stored (first visit, storage unreadable): no marks, and the time starts from the snapshot', () => {
    const r = run(initialSeen(null, true), [snap(T + 5000, [old, b])]);
    expect(r.fresh).toBe(0);
    expect(freshIds(r.state, 0)).toEqual([]);
    expect(r.state.lastSeenAt).toBe(T + 5000);
  });

  it('never goes back: a snapshot older than the stored time leaves it', () => {
    const r = run(initialSeen(T + 9000, true), [snap(T + 5000, [old, b])]);
    expect(r.fresh).toBe(0);
    expect(r.state.lastSeenAt).toBe(T + 9000);
  });

  it('an incompatible snapshot (not linked) neither marks nor moves the time', () => {
    const r = run(initialSeen(T, true), [snap(T + 5000, [b], 0, false)]);
    expect(r.fresh).toBe(0);
    expect(r.state.lastSeenAt).toBe(T);
  });
});

describe('reduceSeen: while looking', () => {
  it("someone else's placed I saw land moves the time to its serverNow, so a reconnect does not call it new", () => {
    const s1 = run(watching(), [placedMsg(T + 1000, [old, b])]).state;
    expect(s1.lastSeenAt).toBe(T + 1000);
    expect(freshIds(s1, 0)).toEqual([]);
    const r = run(s1, [snap(T + 8000, [old, b])]);
    expect(r.fresh).toBe(0);
  });

  it('other messages only note their serverNow; the minute tick then moves the time to it', () => {
    const s1 = run(watching(), [other(T + 4000, [old])]).state;
    expect(s1.lastSeenAt).toBe(T);
    const s2 = run(s1, [tick()]).state;
    expect(s2.lastSeenAt).toBe(T + 4000);
  });

  it('the tick never runs ahead of what was received (no estimated server time)', () => {
    const s = run(watching(), [tick(), tick()]).state;
    expect(s.lastSeenAt).toBe(T);
  });

  it('going hidden moves the time to the last applied serverNow, once, if it was looking just before', () => {
    const s1 = run(watching(), [other(T + 4000, [old])]).state;
    const s2 = run(s1, [hide()]).state;
    expect(s2.lastSeenAt).toBe(T + 4000);
    expect(s2.visible).toBe(false);
  });

  it('pagehide does the same', () => {
    const s = run(watching(), [other(T + 4000, [old]), pagehide()]).state;
    expect(s.lastSeenAt).toBe(T + 4000);
  });
});

describe('reduceSeen: away and back (R1)', () => {
  it('WS kept alive: someone builds while hidden, the time stays; visible marks it at once without moving the time', () => {
    const s1 = run(watching(), [hide(), placedMsg(T + 1000, [old, b])]).state;
    expect(s1.lastSeenAt).toBe(T);
    const r = run(s1, [show([old, b], 50)]);
    expect(r.fresh).toBe(1);
    expect(freshIds(r.state, 50)).toEqual(['b']);
    // R1: right after visible, the time does not move (even though T + 1000 was applied).
    expect(r.state.lastSeenAt).toBe(T);
    // The tick waits for the first message after visible.
    expect(run(r.state, [tick()]).state.lastSeenAt).toBe(T);
    // That message compares again (nothing counted twice) and then moves the time.
    const r2 = run(r.state, [other(T + 3000, [old, b], 60)]);
    expect(r2.fresh).toBe(0);
    expect(r2.state.lastSeenAt).toBe(T + 3000);
  });

  it('hidden → someone builds (WS down) → visible → reconnect snapshot: new, then the time moves', () => {
    const s1 = run(watching(), [hide(), hide(false)]).state;
    const r1 = run(s1, [show([old], 10, false)]);
    expect(r1.fresh).toBe(0);
    expect(r1.state.lastSeenAt).toBe(T);
    const r2 = run(r1.state, [snap(T + 9000, [old, b, c], 20)]);
    expect(r2.fresh).toBe(2);
    expect(freshIds(r2.state, 20)).toEqual(['b', 'c']);
    expect(r2.state.lastSeenAt).toBe(T + 9000);
  });

  it('the other order: the reconnect snapshot arrives while still hidden, then visible — same result', () => {
    const s1 = run(watching(), [hide(), hide(false)]).state;
    const r1 = run(s1, [snap(T + 9000, [old, b, c], 10)]);
    // Hidden: nothing marked, the time does not move.
    expect(r1.fresh).toBe(0);
    expect(r1.state.lastSeenAt).toBe(T);
    const r2 = run(r1.state, [show([old, b, c], 20)]);
    expect(r2.fresh).toBe(2);
    expect(freshIds(r2.state, 20)).toEqual(['b', 'c']);
    expect(r2.state.lastSeenAt).toBe(T);
    const r3 = run(r2.state, [other(T + 9500, [old, b, c], 30)]);
    expect(r3.fresh).toBe(0);
    expect(r3.state.lastSeenAt).toBe(T + 9500);
  });

  it('a placed received while hidden does not move the time; going hidden again does not either', () => {
    const s = run(watching(), [hide(), placedMsg(T + 1000, [old, b]), hide()]).state;
    expect(s.lastSeenAt).toBe(T);
  });

  it('while the link is down nothing moves the time: tick, hide, pagehide', () => {
    const s = run(watching(), [other(T + 4000, [old], 0, true)]).state;
    const down = run(s, [tick(0, false), pagehide(false), hide(false)]).state;
    expect(down.lastSeenAt).toBe(T);
  });

  it('visible again with the link down then up without a snapshot cannot happen silently: the next message compares', () => {
    const s1 = run(watching(), [hide()]).state;
    const r = run(s1, [show(null, 0, false), placedMsg(T + 2000, [old, c], 10)]);
    expect(r.fresh).toBe(1);
    expect(r.state.lastSeenAt).toBe(T + 2000);
  });
});

describe('the first message after visible (QA #176)', () => {
  /** Back after a visit: stored T, a snapshot at T + 3000, visible (compare due). */
  const back = () => run(initialSeen(T, true), [hide(), show([old], 0)]).state;

  it('a placed: the module it brings landed in front of me, so it is not new; nothing else is either', () => {
    const d = mod('d', T + 6000);
    const r = run(back(), [placedMsg(T + 6000, [old, d], 10, true, 'd')]);
    expect(r.fresh).toBe(0);
    expect(freshIds(r.state, 10)).toEqual([]);
    expect(r.state.compareDue).toBe(false);
    expect(r.state.lastSeenAt).toBe(T + 6000);
  });

  it('a placed still finds what was built while away (listed before it came)', () => {
    const d = mod('d', T + 6000);
    // c was built while hidden with the link down: not in the visible compare's list.
    const s1 = run(initialSeen(T, true), [hide(), hide(false), show([old], 0, false)]).state;
    const r = run(s1, [placedMsg(T + 6000, [old, c, d], 10, true, 'd')]);
    expect(r.fresh).toBe(1);
    expect(freshIds(r.state, 10)).toEqual(['c']);
  });

  it('a demolished compares with the list it leaves, once', () => {
    const s1 = run(initialSeen(T, true), [hide(), hide(false), show([old], 0, false)]).state;
    const r = run(s1, [other(T + 6000, [c], 10), other(T + 7000, [c], 20)]);
    expect(r.fresh).toBe(1);
    expect(r.state.compareDue).toBe(false);
  });

  it('a snapshot compares its whole list', () => {
    const s1 = run(initialSeen(T, true), [hide(), hide(false), show([old], 0, false)]).state;
    const r = run(s1, [snap(T + 9000, [old, b, c], 10)]);
    expect(r.fresh).toBe(2);
  });
});

describe('nextFreshExpiry', () => {
  it('is the soonest mark still to end; ended ones and none give null', () => {
    const s = run(initialSeen(T, true), [snap(T + 5000, [b], 1000)]).state;
    expect(nextFreshExpiry(s, 1000)).toBe(1000 + FRESH_MS);
    expect(nextFreshExpiry(s, 1000 + FRESH_MS - 1)).toBe(1000 + FRESH_MS);
    expect(nextFreshExpiry(s, 1000 + FRESH_MS)).toBeNull();
    expect(nextFreshExpiry(initialSeen(T, true), 0)).toBeNull();
  });

  it('skips a mark that already ended (kept while listed) and finds a later one', () => {
    const s1 = run(watching(), [hide(), placedMsg(T + 1000, [old, b]), show([old, b], 1000)]).state;
    const s2 = run(s1, [hide(), placedMsg(T + 2000, [old, b, c]), show([old, b, c], 20_000)]).state;
    expect(isFresh(s2, 'b', 20_000)).toBe(false);
    expect(nextFreshExpiry(s2, 20_000)).toBe(20_000 + FRESH_MS);
  });
});

describe('fresh marks', () => {
  it(`last ${FRESH_MS} ms from the moment they were marked`, () => {
    const s = run(initialSeen(T, true), [snap(T + 5000, [b], 1000)]).state;
    expect(isFresh(s, 'b', 1000 + FRESH_MS - 1)).toBe(true);
    expect(isFresh(s, 'b', 1000 + FRESH_MS)).toBe(false);
    expect(freshIds(s, 1000 + FRESH_MS)).toEqual([]);
    expect(isFresh(s, 'old', 1000)).toBe(false);
  });

  it('a module already marked is not counted again nor extended', () => {
    const s1 = run(watching(), [hide(), placedMsg(T + 1000, [old, b]), show([old, b], 1000)]).state;
    expect(isFresh(s1, 'b', 1000)).toBe(true);
    // A second visibilitychange (browsers can repeat it) before any message.
    const r = run(s1, [show([old, b], 3000)]);
    expect(r.fresh).toBe(0);
    expect(isFresh(r.state, 'b', 1000 + FRESH_MS)).toBe(false);
  });

  it('an expired mark is no longer shown, and the module is never marked again (visible → 10 s → tick → message)', () => {
    const s1 = run(watching(), [hide(), placedMsg(T + 1000, [old, b]), show([old, b], 1000)]).state;
    const s2 = run(s1, [tick(1000 + FRESH_MS)]).state;
    expect(freshIds(s2, 1000 + FRESH_MS)).toEqual([]);
    // The first message after visible compares again with the time still at T: b is not new twice.
    const r = run(s2, [other(T + 2000, [old, b], 1000 + FRESH_MS + 5)]);
    expect(r.fresh).toBe(0);
    expect(freshIds(r.state, 1000 + FRESH_MS + 5)).toEqual([]);
    expect(r.state.lastSeenAt).toBe(T + 2000);
  });

  it('a demolished module drops out of the marks (only listed ones are fresh)', () => {
    const s1 = run(initialSeen(T, true), [snap(T + 5000, [b, c], 1000)]).state;
    const s2 = run(s1, [other(T + 6000, [c], 1100)]).state;
    expect(freshIds(s2, 1100)).toEqual(['c']);
  });
});

describe('storage', () => {
  it('reads a stored time; anything else, a missing storage or a throwing one is null', () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(readLastSeen(store(String(T)))).toBe(T);
    expect(readLastSeen(store(null))).toBeNull();
    expect(readLastSeen(store('soon'))).toBeNull();
    expect(readLastSeen(store('-5'))).toBeNull();
    expect(readLastSeen(null)).toBeNull();
    expect(
      readLastSeen({
        getItem: () => {
          throw new Error('denied');
        },
      }),
    ).toBeNull();
  });

  it('writes the time; a throwing or missing storage is ignored', () => {
    const items: Record<string, string> = {};
    writeLastSeen({ setItem: (k, v) => (items[k] = v) }, T);
    expect(Object.values(items)).toEqual([String(T)]);
    expect(() =>
      writeLastSeen(
        {
          setItem: () => {
            throw new Error('quota');
          },
        },
        T,
      ),
    ).not.toThrow();
    expect(() => writeLastSeen(null, T)).not.toThrow();
  });
});

describe('the marks timer runs on the render clock (Codex #176)', () => {
  // b marked at 1000, ends at 1000 + FRESH_MS.
  const marked = () => run(initialSeen(T, true), [snap(T + 5000, [b], 1000)]).state;

  it('a mark that ended after the render clock but before now: tick at once, not never', () => {
    const s = marked();
    // The render clock is stale (1000); the real time is past the end (the timer was cancelled by a change).
    expect(freshTickDelay(s, 1000, 1000 + FRESH_MS + 10)).toBe(0);
    expect(freshTickDelay(s, 1000, 1000 + FRESH_MS - 100)).toBe(100);
    // Once the render clock passed every end, nothing is left to wait for.
    expect(freshTickDelay(s, 1000 + FRESH_MS, 1000 + FRESH_MS + 10)).toBeNull();
  });

  it('the marks to draw at a time: listed and not yet ended', () => {
    const s = marked();
    expect(freshShown(s, [old, b], 1000 + FRESH_MS - 1).map((m) => m.id)).toEqual(['b']);
    expect(freshShown(s, [old, b], 1000 + FRESH_MS)).toEqual([]);
    expect(freshShown(s, [old], 1000)).toEqual([]);
  });
});
