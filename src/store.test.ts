import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BlackoutStart,
  ClientMessage,
  FaultMessage,
  PartsMessage,
  RepairedMessage,
  SnapshotMessage,
} from '../shared/protocol';
import { initialFeedback, toastText } from './feedback';
import { HOLD_MS, initialRepairUi } from './hold';
import {
  selectActivity,
  selectAnyFault,
  selectBlackout,
  selectCanBuild,
  selectFaults,
  selectPlaced,
  selectModuleFault,
  selectModuleStatus,
  selectOthersHolding,
  selectBaseIn,
  selectPartsChip,
  selectReady,
  selectServerNow,
  selectDemolishFor,
  setClientSender,
  useStore,
} from './store';
import { initialSync } from './sync';
import { PICKUP_TIMEOUT_MS, idlePickup, initialChipFx, initialFlight, initialPing } from './parts';
import { PARTS_CAP, PART_SLOT_MS, partSlot } from '../shared/parts';
import { shouldShake } from './scene/shake';
import { BUILD_WAIT_MS, DEMOLISH_HOLD_MS, idleDemolish, noLapsed } from './buildRequest';
import { initialBuild } from './ui/build';
import { useBuild } from './ui/buildStore';
import { SETTLE_MS, freshIds, initialSeen } from './seen';
import { NUDGE_TEXT } from './buildNudge';

const T = 1_800_000_000_000;
const oxy = { id: 'f1', moduleId: 'oxygen', createdAt: T - 9000 } as const;
const gen = { id: 'g1', moduleId: 'generator', createdAt: T - 8000 } as const;

function snapshot(overrides: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return {
    type: 'snapshot',
    protocol: 4,
    version: 5,
    faults: [oxy],
    repairs: 2,
    uptimeStartedAt: T - 60_000,
    longestUptimeMs: 0,
    blackout: null,
    blackouts: [],
    lastRepair: null,
    presence: 2,
    instanceId: 'inst',
    serverNow: T,
    parts: 2,
    lastPartSlot: -1,
    placed: [],
    ...overrides,
  };
}

function repaired(mine: boolean, overrides: Partial<RepairedMessage> = {}): RepairedMessage {
  return {
    type: 'repaired',
    version: 6,
    faultId: 'f1',
    moduleId: 'oxygen',
    repairs: 3,
    mine,
    helped: false,
    helpers: 0,
    at: T + 100,
    blackoutEnd: null,
    parts: null,
    serverNow: null,
    ...overrides,
  };
}

const faultMsg = (overrides: Partial<FaultMessage> = {}): FaultMessage => ({
  type: 'fault',
  version: 6,
  fault: gen,
  blackoutStart: null,
  ...overrides,
});

const s = () => useStore.getState();
let sent: ClientMessage[] = [];

beforeEach(() => {
  useStore.setState({
    sync: initialSync,
    connection: 'open',
    selected: null,
    historyOpen: false,
    repair: initialRepairUi,
    feedback: initialFeedback,
    pickup: idlePickup,
    partPing: initialPing,
    partsNotice: false,
    chipFx: initialChipFx,
    flight: initialFlight,
    // 012-4: no stored time (no marks), no motions, and the build nudge already used up, so the
    // older tests' toasts are untouched; the 012-4 blocks below set their own.
    seen: initialSeen(null, true),
    buildFx: [],
    buildNews: null,
    nudge: 'done',
    buildNudgeAt: null,
  });
  sent = [];
  setClientSender((msg) => sent.push(msg));
});

describe('store.receive', () => {
  it('applies messages to the synced base', () => {
    s().receive(snapshot(), 0, T);
    expect(s().sync.base?.faults).toEqual([oxy]);
    s().receive(repaired(false), 10, T);
    expect(s().sync.base?.faults).toEqual([]);
    expect(s().sync.base?.repairs).toBe(3);
  });

  it('my repair: toast, effect on that module, the pending hold ends', () => {
    s().receive(snapshot(), 0, T);
    s().select('oxygen');
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().dispatchHold({ type: 'tick', now: HOLD_MS });
    expect(s().repair.hold.kind).toBe('pending');

    s().receive(repaired(true), HOLD_MS + 50, T);
    expect(s().repair.hold.kind).toBe('idle');
    expect(s().feedback.toast).toMatchObject({ kind: 'mine', moduleId: 'oxygen' });
    expect(s().feedback.effect).toEqual({ outcome: 'mine', moduleId: 'oxygen', seq: 1, at: HOLD_MS + 50 });
  });

  it('a tab holding the same fault hears "someone was a step ahead"', () => {
    s().receive(snapshot(), 0, T);
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().receive(repaired(false), 400, T);
    expect(s().repair.hold.kind).toBe('idle');
    expect(s().feedback.toast?.kind).toBe('beaten');
  });

  it('a tab the server counts as a helper hears "we repaired it together" (#56)', () => {
    s().receive(snapshot(), 0, T);
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().receive(repaired(false, { helped: true, helpers: 1 }), 400, T);
    expect(s().repair.hold.kind).toBe('idle');
    expect(s().feedback.toast).toMatchObject({ kind: 'helped', moduleId: 'oxygen' });
    expect(s().feedback.effect).toMatchObject({ outcome: 'helped', moduleId: 'oxygen' });
    expect(s().sync.base?.repairs).toBe(3);
  });

  it('an idle tab hears "someone repaired <module>"', () => {
    s().receive(snapshot(), 0, T);
    s().receive(repaired(false), 400, T);
    expect(s().feedback.toast).toMatchObject({ kind: 'other', moduleId: 'oxygen' });
  });

  it('a live fault toasts with its module; faults in the arrival snapshot do not', () => {
    s().receive(snapshot({ faults: [oxy, gen] }), 0, T);
    expect(s().feedback.toast).toBeNull();
    s().receive(faultMsg({ fault: { id: 'c1', moduleId: 'comms', createdAt: T } }), 500, T);
    expect(s().feedback.toast).toMatchObject({ kind: 'fault', moduleId: 'comms' });
  });

  it('combo: my repair, a helped one, a reconnect, my next repair is x3; others leave it alone (008 C.2, R7)', () => {
    const fault = (id: string, moduleId: 'oxygen' | 'comms' | 'habitat') => ({ id, moduleId, createdAt: T });
    s().receive(snapshot({ faults: [fault('a', 'oxygen'), fault('b', 'comms')] }), 0, T);
    s().receive(repaired(true, { faultId: 'a', version: 6 }), 1000, T);
    expect(s().feedback.toast).toMatchObject({ kind: 'mine', combo: 1 });
    s().receive(repaired(false, { faultId: 'b', moduleId: 'comms', version: 7, helped: true, helpers: 1 }), 5000, T);
    expect(s().feedback.toast).toMatchObject({ kind: 'helped', combo: 2 });
    // The socket drops and comes back: a fresh snapshot does not touch the combo.
    s().receive(snapshot({ version: 8, faults: [fault('c', 'habitat'), fault('d', 'oxygen')] }), 9000, T);
    s().receive(repaired(false, { faultId: 'c', moduleId: 'habitat', version: 9 }), 10_000, T);
    expect(s().feedback.toast).toMatchObject({ kind: 'other', combo: 0 });
    s().receive(repaired(true, { faultId: 'd', version: 10 }), 12_000, T);
    expect(s().feedback.toast).toMatchObject({ kind: 'mine', combo: 3 });
  });

  it('a reconnect snapshot keeps the latest effect as is, so it starts no shake (008 C.1)', () => {
    s().receive(snapshot(), 0, T);
    s().receive(repaired(true), 100, T);
    const effect = s().feedback.effect;
    s().receive(snapshot({ version: 7, faults: [] }), 200, T);
    expect(shouldShake(effect, s().feedback.effect)).toBe(false);
  });

  it('a blackout seen starting live stamps blackoutLiveAt; one in a snapshot does not (008 C.3, R6)', () => {
    const start = {
      blackout: { id: 'b1', startedAt: T },
      uptimeStartedAt: null,
      longestUptimeMs: 60_000,
      record: { id: 'b1', startedAt: T, endedAt: null },
    } satisfies BlackoutStart;
    useStore.setState({ blackoutLiveAt: null });
    s().receive(snapshot({ faults: [oxy] }), 0, T);
    s().receive(faultMsg({ blackoutStart: start }), 700, T);
    expect(selectBlackout(s())).toBe(true);
    expect(s().blackoutLiveAt).toBe(700);

    // Joining (or reconnecting) into a blackout: the snapshot carries it, nothing is stamped.
    useStore.setState({ sync: initialSync, blackoutLiveAt: null });
    s().receive(snapshot({ faults: [oxy, gen], blackout: { id: 'b1', startedAt: T } }), 900, T);
    expect(selectBlackout(s())).toBe(true);
    expect(s().blackoutLiveAt).toBeNull();
  });

  it('ignores a stale repaired: no toast, no effect, no hold change', () => {
    s().receive(snapshot({ version: 10 }), 0, T);
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().receive(repaired(true, { version: 9 }), 100, T);
    expect(s().feedback.toast).toBeNull();
    expect(s().feedback.effect).toBeNull();
    expect(s().repair.hold.kind).toBe('holding');
  });

  it('#15-4: a snapshot without the held fault cancels the hold and sends release', () => {
    s().receive(snapshot(), 0, T);
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    sent = [];
    s().receive(snapshot({ version: 6, faults: [] }), 300, T);
    expect(s().repair.hold.kind).toBe('idle');
    expect(sent).toEqual([{ type: 'release', faultId: 'f1' }]);
  });

  it('#15-1: a snapshot from another base is taken whatever its version', () => {
    s().receive(snapshot({ version: 50 }), 0, T);
    s().receive(snapshot({ version: 1, instanceId: 'other', faults: [] }), 10, T);
    expect(s().sync.base?.instanceId).toBe('other');
    expect(selectAnyFault(s())).toBe(false);
  });

  it('sets the server clock from the snapshot', () => {
    s().receive(snapshot({ serverNow: T + 4000 }), 0, T);
    expect(selectServerNow(s(), T + 1000)).toBe(T + 5000);
  });
});

describe('store.markIncompatible', () => {
  it('locks repairs', () => {
    s().receive(snapshot(), 0, T);
    s().markIncompatible();
    expect(s().sync.incompatible).toBe(true);
  });
});

describe('store.select and holds (#15-4)', () => {
  it('cancels a hold when the selection moves away, sending release, and nothing completes', () => {
    s().receive(snapshot(), 0, T);
    s().select('oxygen');
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    expect(sent).toEqual([{ type: 'hold', faultId: 'f1' }]);

    s().select(null);
    expect(s().repair.hold.kind).toBe('idle');
    s().dispatchHold({ type: 'tick', now: 2000 });
    expect(sent).toEqual([
      { type: 'hold', faultId: 'f1' },
      { type: 'release', faultId: 'f1' },
    ]);
  });

  it('leaves the hold alone when the same module is selected again', () => {
    s().select('oxygen');
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().select('oxygen');
    expect(s().repair.hold.kind).toBe('holding');
  });

  it('dismisses the hint once any module is tapped, not on clearing', () => {
    s().select(null);
    expect(s().feedback.hintDismissed).toBe(false);
    s().select('greenhouse');
    expect(s().feedback.hintDismissed).toBe(true);
  });
});

describe('record panel and repair panel', () => {
  it('never open together', () => {
    s().select('oxygen');
    s().openHistory(true);
    expect(s().historyOpen).toBe(true);
    expect(s().selected).toBeNull();

    s().select('comms');
    expect(s().historyOpen).toBe(false);
    expect(s().selected).toBe('comms');

    s().openHistory(true);
    s().openHistory(false);
    expect(s().historyOpen).toBe(false);
  });

  it('opening the record panel mid-hold cancels the hold', () => {
    s().receive(snapshot(), 0, T);
    s().select('oxygen');
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().openHistory(true);
    expect(s().repair.hold.kind).toBe('idle');
    expect(sent.at(-1)).toEqual({ type: 'release', faultId: 'f1' });
  });
});

describe('selectors', () => {
  it('report faults per module, stable between unrelated messages', () => {
    expect(selectFaults(s())).toEqual([]);
    expect(selectModuleStatus(s(), 'oxygen')).toBe('ok');

    s().receive(snapshot({ faults: [oxy, gen] }), 0, T);
    const faults = selectFaults(s());
    expect(faults).toEqual([oxy, gen]);
    expect(selectModuleFault(s(), 'generator')).toEqual(gen);
    expect(selectModuleFault(s(), 'comms')).toBeNull();
    expect(selectModuleStatus(s(), 'oxygen')).toBe('fault');
    expect(selectModuleStatus(s(), 'habitat')).toBe('ok');
    expect(selectAnyFault(s())).toBe(true);

    s().receive({ type: 'presence', count: 5 }, 10, T);
    expect(selectFaults(s())).toBe(faults);
  });

  it('report the blackout', () => {
    s().receive(snapshot(), 0, T);
    expect(selectBlackout(s())).toBe(false);
    s().receive(snapshot({ version: 6, blackout: { id: 'b1', startedAt: T }, uptimeStartedAt: null }), 0, T);
    expect(selectBlackout(s())).toBe(true);
  });

  it("(b) others holding is exactly what the server sent; this tab's own hold is never subtracted", () => {
    s().receive(snapshot({ faults: [oxy, gen] }), 0, T);
    s().select('oxygen');
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });

    s().receive({ type: 'activity', holds: { f1: 1 } }, 10, T);
    expect(selectOthersHolding(s(), 'oxygen')).toBe(1);
    expect(selectOthersHolding(s(), 'generator')).toBe(0);
    expect(selectOthersHolding(s(), 'comms')).toBe(0);

    s().receive({ type: 'activity', holds: {} }, 20, T);
    expect(selectOthersHolding(s(), 'oxygen')).toBe(0);
    expect(selectActivity(s())).toEqual({});
  });
});

describe('store.setLoaded', () => {
  it('latches once the scene is in', () => {
    useStore.setState({ loaded: false });
    s().setLoaded();
    expect(s().loaded).toBe(true);
  });
});

describe('selectReady (playtest #47: no "healthy" while loading)', () => {
  it('is true once the scene is in and a base is known', () => {
    useStore.setState({ loaded: false, sync: initialSync });
    expect(selectReady(s())).toBe(false);
    s().setLoaded();
    expect(selectReady(s())).toBe(false);
    s().receive(snapshot(), 0, T);
    expect(selectReady(s())).toBe(true);
  });
});

describe('selectBaseIn (#61: labels mount before the scene finishes loading)', () => {
  it('is true from the first snapshot on, without waiting for setLoaded', () => {
    useStore.setState({ loaded: false, sync: initialSync });
    expect(selectBaseIn(s())).toBe(false);
    s().receive(snapshot(), 0, T);
    expect(selectBaseIn(s())).toBe(true);
    expect(selectReady(s())).toBe(false);
    s().setLoaded();
    expect(selectReady(s())).toBe(true);
  });
});

describe('parts: picking up a piece (plan 009 B.2, R5)', () => {
  /** The server clock is 1 s ahead of this tab's. */
  const AHEAD = 1000;
  const slotAt = (dateNow: number) => partSlot(dateNow + AHEAD);
  const join = (overrides: Partial<SnapshotMessage> = {}) =>
    s().receive(snapshot({ serverNow: T + AHEAD, parts: 0, ...overrides }), 0, T);
  const partsMsg = (overrides: Partial<PartsMessage> = {}): PartsMessage => ({
    type: 'parts',
    version: 6,
    count: 1,
    slot: slotAt(T),
    mine: true,
    serverNow: T + AHEAD,
    ...overrides,
  });

  it('a tap sends collect for the slot of server time and hides the piece until the answer', () => {
    join();
    s().collectPiece(10, T);
    expect(sent).toEqual([{ type: 'collect', slot: slotAt(T) }]);
    expect(s().pickup).toMatchObject({ kind: 'pending', slot: slotAt(T) });
    s().collectPiece(20, T);
    expect(sent).toHaveLength(1);
  });

  it('my parts arrives: the store count goes up and the pick-up ends', () => {
    join();
    s().collectPiece(10, T);
    s().receive(partsMsg(), 50, T);
    expect(s().sync.base?.parts).toBe(1);
    expect(s().pickup).toEqual(idlePickup);
  });

  it('someone else got my piece first: the pick-up ends at once', () => {
    join();
    s().collectPiece(10, T);
    s().receive(partsMsg({ mine: false }), 50, T);
    expect(s().pickup).toEqual(idlePickup);
  });

  it('the store reaching the cap ends it at once', () => {
    join();
    s().collectPiece(10, T);
    s().receive(partsMsg({ slot: slotAt(T) - 1, count: PARTS_CAP, mine: false }), 50, T);
    expect(s().pickup).toEqual(idlePickup);
  });

  it('a reconnect snapshot ends it at once', () => {
    join();
    s().collectPiece(10, T);
    join({ version: 6 });
    expect(s().pickup).toEqual(idlePickup);
  });

  it(`no answer within ${PICKUP_TIMEOUT_MS} ms gives the piece back`, () => {
    join();
    s().collectPiece(10, T);
    s().dispatchPickup({ type: 'tick', now: 10 + PICKUP_TIMEOUT_MS });
    expect(s().pickup).toEqual(idlePickup);
  });

  describe('the give-back timer', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('gives the piece back even when the timer fires a little early on the frame clock (QA)', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      // Timers and performance.now() drift apart: the timer fires 1 ms before the deadline on that clock.
      vi.spyOn(performance, 'now').mockReturnValue(10 + PICKUP_TIMEOUT_MS - 1);
      join();
      s().collectPiece(10, T);
      expect(s().pickup.kind).toBe('pending');
      vi.advanceTimersByTime(PICKUP_TIMEOUT_MS);
      expect(s().pickup).toEqual(idlePickup);
    });
  });

  it('takes no taps while disconnected, nor on a piece already collected or at the cap', () => {
    join();
    s().setConnection('reconnecting');
    s().collectPiece(10, T);
    s().setConnection('open');
    join({ version: 6, lastPartSlot: slotAt(T) });
    s().collectPiece(10, T);
    join({ version: 7, parts: PARTS_CAP });
    s().collectPiece(10, T);
    expect(sent).toEqual([]);
  });
});

describe('parts: repairing with the store (plan 009 B.4, B.5)', () => {
  it('a hold stops when the store runs dry under it, with the notice', () => {
    s().receive(snapshot({ faults: [oxy, gen], parts: 1 }), 0, T);
    s().select('oxygen');
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().receive(repaired(false, { faultId: 'g1', moduleId: 'generator', parts: 0 }), 300, T);
    expect(s().repair.hold.kind).toBe('idle');
    expect(sent).toContainEqual({ type: 'release', faultId: 'f1' });
    expect(s().partsNotice).toBe(true);
  });

  it('repairRejected ends the wait with the same notice', () => {
    s().receive(snapshot({ parts: 1 }), 0, T);
    s().select('oxygen');
    s().dispatchHold({ type: 'press', faultId: 'f1', now: 0 });
    s().dispatchHold({ type: 'tick', now: HOLD_MS });
    s().receive({ type: 'repairRejected', faultId: 'f1', reason: 'noParts' }, HOLD_MS + 50, T);
    expect(s().repair.hold.kind).toBe('idle');
    expect(s().partsNotice).toBe(true);
  });

  it('the notice goes once the store has a part again, or the selection moves', () => {
    useStore.setState({ partsNotice: true });
    s().receive(snapshot({ parts: 0 }), 0, T);
    expect(s().partsNotice).toBe(true);
    s().receive({ type: 'parts', version: 6, count: 1, slot: partSlot(T), mine: false, serverNow: T }, 10, T);
    expect(s().partsNotice).toBe(false);
    useStore.setState({ partsNotice: true });
    s().select('comms');
    expect(s().partsNotice).toBe(false);
  });
});

describe('parts: "pick one up first" and the ring ping (plan 009 B.4, R5)', () => {
  /** A slot boundary, so the next piece is a whole slot away. */
  const START = (partSlot(T) + 1) * PART_SLOT_MS;
  const slot = partSlot(START);

  it('clears the selection and pings the piece that is out', () => {
    s().receive(snapshot({ parts: 0, serverNow: START }), 0, START);
    s().select('oxygen');
    s().fetchParts(START);
    expect(s().selected).toBeNull();
    expect(s().partPing).toEqual({ seq: 1, slot, waitFor: null });
  });

  it('with this slot taken, pings the next piece when it falls', () => {
    s().receive(snapshot({ parts: 0, lastPartSlot: slot, serverNow: START }), 0, START);
    s().select('oxygen');
    s().fetchParts(START);
    expect(s().partPing).toEqual({ ...initialPing, waitFor: slot + 1 });
    s().checkPartPing(START + PART_SLOT_MS - 1);
    expect(s().partPing.seq).toBe(0);
    s().checkPartPing(START + PART_SLOT_MS);
    expect(s().partPing).toEqual({ seq: 1, slot: slot + 1, waitFor: null });
  });

  it('selecting a module cancels the wait', () => {
    s().receive(snapshot({ parts: 0, lastPartSlot: slot, serverNow: START }), 0, START);
    s().fetchParts(START);
    s().select('comms');
    s().checkPartPing(START + PART_SLOT_MS);
    expect(s().partPing).toEqual(initialPing);
  });

  it('the store getting a part cancels the wait', () => {
    s().receive(snapshot({ parts: 0, lastPartSlot: slot, serverNow: START }), 0, START);
    s().fetchParts(START);
    s().receive({ type: 'parts', version: 6, count: 1, slot, mine: false, serverNow: START + 10 }, 10, START + 10);
    s().checkPartPing(START + PART_SLOT_MS);
    expect(s().partPing).toEqual(initialPing);
  });
});

describe('selectPartsChip (QA: no 0/5 before the store is known)', () => {
  it('is null until a WS snapshot is in, then the store count', () => {
    expect(selectPartsChip(s())).toBeNull();
    s().applyRest(snapshot({ parts: 3 }), T);
    expect(selectPartsChip(s())).toBeNull();
    s().receive(snapshot({ parts: 3 }), 0, T);
    expect(selectPartsChip(s())).toBe(3);
  });
});

describe('the parts chip reacts (009-2 playtest)', () => {
  const partsAt = (count: number, mine: boolean, version: number): PartsMessage => ({
    type: 'parts',
    version,
    count,
    slot: partSlot(T) + version,
    mine,
    serverNow: T,
  });

  it("+1 on my pick-up (strong) and on someone else's; nothing on a snapshot", () => {
    s().receive(snapshot({ parts: 1 }), 0, T);
    expect(s().chipFx.seq).toBe(0);
    s().receive(partsAt(2, true, 6), 10, T);
    expect(s().chipFx).toEqual({ seq: 1, delta: 1, mine: true });
    s().receive(partsAt(3, false, 7), 20, T);
    expect(s().chipFx).toEqual({ seq: 2, delta: 1, mine: false });
    s().receive(snapshot({ version: 9, parts: 4 }), 30, T);
    expect(s().chipFx.seq).toBe(2);
  });

  it('-1 when a repair uses a part, whoever made it; the other toast says a part was used', () => {
    s().receive(snapshot({ parts: 2 }), 0, T);
    s().receive(repaired(false, { parts: 1 }), 10, T);
    expect(s().chipFx).toEqual({ seq: 1, delta: -1, mine: false });
    expect(s().feedback.toast).toMatchObject({ kind: 'other', part: true });
  });

  it('a pick-up tap with a screen point starts the flight to the chip', () => {
    s().receive(snapshot({ parts: 0 }), 0, T);
    s().collectPiece(10, T, { x: 120, y: 480 });
    expect(s().flight).toEqual({ seq: 1, x: 120, y: 480 });
  });
});

describe('store.markModelIn (the loading pill waits for the module models)', () => {
  it('counts each module once', () => {
    useStore.setState({ modelsIn: [] });
    s().markModelIn('oxygen');
    s().markModelIn('oxygen');
    s().markModelIn('generator');
    expect(s().modelsIn).toEqual(['oxygen', 'generator']);
  });
});

describe('pingNextPiece (a tap where a piece just was)', () => {
  it('keeps the selection and pings the piece out now, or the next one', () => {
    const START = (partSlot(T) + 1) * PART_SLOT_MS;
    s().receive(snapshot({ parts: 0, lastPartSlot: partSlot(START), serverNow: START }), 0, START);
    s().select('oxygen');
    s().pingNextPiece(START);
    expect(s().selected).toBe('oxygen');
    expect(s().partPing.waitFor).toBe(partSlot(START) + 1);
  });
});

describe('a part of mine arrives (#143)', () => {
  const slot = partSlot(T);
  const parts = (count: number, mine: boolean) =>
    s().receive({ type: 'parts', version: 6, count, slot, mine, serverNow: T }, 10, T);

  it('0 to 1 while something is broken: toast the next action', () => {
    s().receive(snapshot({ parts: 0 }), 0, T);
    parts(1, true);
    expect(s().feedback.toast).toMatchObject({ kind: 'got' });
  });

  it('not for the second part, for someone else, or with nothing broken', () => {
    s().receive(snapshot({ parts: 1 }), 0, T);
    parts(2, true);
    expect(s().feedback.toast).toBeNull();
    useStore.setState({ sync: initialSync });
    s().receive(snapshot({ parts: 0 }), 0, T);
    parts(1, false);
    expect(s().feedback.toast).toBeNull();
    useStore.setState({ sync: initialSync });
    s().receive(snapshot({ parts: 0, faults: [] }), 0, T);
    parts(1, true);
    expect(s().feedback.toast).toBeNull();
  });
});

describe('pieceTaken (009-2 playtest 3)', () => {
  it('toasts 다른 사람이 먼저 주웠어요; a pick-up given back after its timeout toasts nothing', () => {
    s().receive(snapshot({ parts: 0 }), 0, T);
    s().pieceTaken(20);
    expect(s().feedback.toast).toMatchObject({ kind: 'taken' });
    useStore.setState({ feedback: initialFeedback });
    s().collectPiece(10, T);
    s().dispatchPickup({ type: 'tick', now: 10 + PICKUP_TIMEOUT_MS });
    expect(s().pickup).toEqual(idlePickup);
    expect(s().feedback.toast).toBeNull();
  });
});

describe('placed modules in the store (plan 012-2)', () => {
  const a = { id: 'a', kind: 'comms', cx: 0, cz: 4, placedAt: T - 1000, reqId: 'ra' } as const;
  const b = { id: 'b', kind: 'oxygen', cx: -4, cz: 0, placedAt: T - 900, reqId: 'rb' } as const;

  it('selectPlaced is one stable empty list before any snapshot', () => {
    useStore.setState({ sync: initialSync });
    const empty = selectPlaced(useStore.getState());
    expect(empty).toEqual([]);
    expect(selectPlaced(useStore.getState())).toBe(empty);
  });

  it('follows snapshot, placed and demolished, and stays the same array between unrelated messages', () => {
    const st = s;
    st().receive(snapshot({ placed: [a] }), 0, T);
    expect(selectPlaced(st())).toEqual([a]);
    st().receive({ type: 'placed', version: 6, module: b, parts: 1, mine: false, serverNow: T }, 10, T);
    expect(selectPlaced(st())).toEqual([a, b]);
    expect(st().sync.base?.parts).toBe(1);
    const list = selectPlaced(st());
    st().receive({ type: 'presence', count: 4 }, 20, T);
    expect(selectPlaced(st())).toBe(list);
    st().receive({ type: 'demolished', version: 7, id: 'a', parts: 2, refunded: 1, mine: false, serverNow: T }, 30, T);
    expect(selectPlaced(st())).toEqual([b]);
    st().receive({ type: 'buildRejected', reqId: 'r1', id: null, reason: 'invalid' }, 40, T);
    expect(selectPlaced(st())).toEqual([b]);
    // Mirroring never sends anything.
    expect(sent).toEqual([]);
  });

  it('keeps the last compatible list once the protocol is incompatible (the screen stays put)', () => {
    const st = s;
    st().receive(snapshot({ placed: [a] }), 0, T);
    st().markIncompatible();
    expect(selectPlaced(st())).toEqual([a]);
  });

  it('selectCanBuild follows the connection, the WS snapshot and the protocol', () => {
    const st = s;
    useStore.setState({ sync: initialSync, connection: 'open' });
    expect(selectCanBuild(st())).toBe(false);
    st().receive(snapshot(), 0, T);
    expect(selectCanBuild(st())).toBe(true);
    st().setConnection('reconnecting');
    expect(selectCanBuild(st())).toBe(false);
    st().setConnection('open');
    st().markIncompatible();
    expect(selectCanBuild(st())).toBe(false);
  });
});

describe('building over the wire (012-3b C.5, C.6)', () => {
  const st = s;
  const cell = { cx: 0, cz: 4 };
  const placedBy = (reqId: string, id = 'm1') => ({ id, kind: 'comms' as const, cx: 0, cz: 4, placedAt: T, reqId });

  beforeEach(() => {
    useStore.setState({ placeWait: null, lapsed: noLapsed, demolish: idleDemolish, selectedPlaced: null });
    useBuild.setState({ state: initialBuild });
  });

  it('[짓기] sends one place with a fresh 12-16 char reqId; a second one while waiting sends nothing', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().sendPlace('comms', cell, 100);
    expect(sent).toHaveLength(1);
    const msg = sent[0] as { type: string; reqId: string; cx: number; cz: number; kind: string };
    expect(msg).toMatchObject({ type: 'place', cx: 0, cz: 4, kind: 'comms' });
    expect(msg.reqId.length).toBeGreaterThanOrEqual(12);
    expect(msg.reqId.length).toBeLessThanOrEqual(16);
    expect(st().placeWait?.reqId).toBe(msg.reqId);
    st().sendPlace('oxygen', { cx: 0, cz: -4 }, 200);
    expect(sent).toHaveLength(1);
  });

  it('nothing is sent while building is locked (socket down or incompatible)', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().setConnection('reconnecting');
    st().sendPlace('comms', cell, 100);
    st().setConnection('open');
    st().markIncompatible();
    st().sendPlace('comms', cell, 100);
    expect(sent).toEqual([]);
    expect(st().placeWait).toBeNull();
  });

  it('my placed ends the wait; built while building is closed shows a toast', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().sendPlace('comms', cell, 100);
    const reqId = st().placeWait!.reqId;
    st().receive({ type: 'placed', version: 6, module: placedBy(reqId), parts: 1, mine: true, serverNow: T }, 200, T);
    expect(st().placeWait).toBeNull();
    expect(st().feedback.toast && toastText(st().feedback.toast!)).toBe('통신탑을 지었어요');
  });

  it('a rejection ends the wait with its line', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().sendPlace('comms', cell, 100);
    const reqId = st().placeWait!.reqId;
    st().receive({ type: 'buildRejected', reqId, id: null, reason: 'invalid' }, 200, T);
    expect(st().placeWait).toBeNull();
    expect(toastText(st().feedback.toast!)).toBe('지금은 지을 수 없어요');
  });

  it('the wait survives building closing and reopening (pendingReqId is kept)', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    useBuild.getState().dispatch({ type: 'toggle' });
    st().sendPlace('comms', cell, 100);
    const reqId = st().placeWait!.reqId;
    useBuild.getState().dispatch({ type: 'toggle' });
    useBuild.getState().dispatch({ type: 'toggle' });
    expect(st().placeWait?.reqId).toBe(reqId);
  });

  it('3 s with the socket open: retry; the wait clock stops while the socket is down', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().sendPlace('comms', cell, 0);
    st().tickBuild(BUILD_WAIT_MS - 1);
    expect(st().placeWait).not.toBeNull();
    st().setConnection('reconnecting');
    st().tickBuild(60_000);
    expect(st().placeWait).not.toBeNull();
    const reqId = st().placeWait!.reqId;
    st().setConnection('open');
    st().receive(snapshot({ faults: [], placed: [placedBy(reqId)] }), 61_000, T);
    expect(st().placeWait).toBeNull();
    // Reconnecting never resends the place.
    expect(sent.filter((m) => m.type === 'place')).toHaveLength(1);
  });

  it('incompatible drops the wait', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().sendPlace('comms', cell, 0);
    st().markIncompatible();
    expect(st().placeWait).toBeNull();
  });

  it('deselecting (a tap on empty space) also closes a placed module panel', () => {
    st().receive(snapshot({ faults: [], placed: [placedBy('r1')] }), 0, T);
    st().pickPlaced('m1');
    expect(st().selectedPlaced).toBe('m1');
    st().select(null);
    expect(st().selectedPlaced).toBeNull();
    expect(st().selected).toBeNull();
  });

  it('a placed module panel: opening it closes the module panel and the record panel', () => {
    st().receive(snapshot({ faults: [], placed: [placedBy('r1')] }), 0, T);
    st().select('oxygen');
    st().pickPlaced('m1');
    expect(st().selectedPlaced).toBe('m1');
    expect(st().selected).toBeNull();
    st().openHistory(true);
    expect(st().selectedPlaced).toBeNull();
    st().pickPlaced('m1');
    st().select('generator');
    expect(st().selectedPlaced).toBeNull();
  });

  it('demolish: a 1 s hold sends one demolish; my demolished closes the panel', () => {
    st().receive(snapshot({ faults: [], placed: [placedBy('r1')] }), 0, T);
    st().pickPlaced('m1');
    st().dispatchDemolish({ type: 'press', id: 'm1', now: 0, allowed: true });
    st().dispatchDemolish({ type: 'tick', now: DEMOLISH_HOLD_MS });
    expect(sent).toEqual([{ type: 'demolish', id: 'm1' }]);
    expect(st().demolish.kind).toBe('pending');
    st().receive(
      { type: 'demolished', version: 6, id: 'm1', parts: 3, refunded: 1, mine: true, serverNow: T },
      DEMOLISH_HOLD_MS + 50,
      T,
    );
    expect(st().demolish.kind).toBe('idle');
    expect(st().selectedPlaced).toBeNull();
  });

  it('someone else demolishing the open module: the panel closes with "someone was first"', () => {
    st().receive(snapshot({ faults: [], placed: [placedBy('r1')] }), 0, T);
    st().pickPlaced('m1');
    st().dispatchDemolish({ type: 'press', id: 'm1', now: 0, allowed: true });
    st().receive(
      { type: 'demolished', version: 6, id: 'm1', parts: 3, refunded: 1, mine: false, serverNow: T },
      300,
      T,
    );
    expect(st().selectedPlaced).toBeNull();
    expect(toastText(st().feedback.toast!)).toBe('누군가 먼저 철거했어요');
    expect(sent).toEqual([]);
  });

  it('buildRejected invalid on a demolish: the button comes back, the panel stays', () => {
    st().receive(snapshot({ faults: [], placed: [placedBy('r1')] }), 0, T);
    st().pickPlaced('m1');
    st().dispatchDemolish({ type: 'press', id: 'm1', now: 0, allowed: true });
    st().dispatchDemolish({ type: 'tick', now: DEMOLISH_HOLD_MS });
    st().receive({ type: 'buildRejected', reqId: null, id: 'm1', reason: 'invalid' }, DEMOLISH_HOLD_MS + 10, T);
    expect(st().demolish.kind).toBe('idle');
    expect(st().selectedPlaced).toBe('m1');
  });

  describe('a late answer (#175)', () => {
    const placedMine = (reqId: string, id = 'm1') =>
      ({ type: 'placed', version: 6, module: placedBy(reqId, id), parts: 1, mine: true, serverNow: T }) as const;
    const text = () => (st().feedback.toast ? toastText(st().feedback.toast!) : null);
    const lapseDemolish = () => {
      st().pickPlaced('m1');
      st().dispatchDemolish({ type: 'press', id: 'm1', now: 0, allowed: true });
      st().dispatchDemolish({ type: 'tick', now: DEMOLISH_HOLD_MS });
      st().dispatchDemolish({ type: 'tick', now: DEMOLISH_HOLD_MS + BUILD_WAIT_MS });
    };
    const lateAt = DEMOLISH_HOLD_MS + BUILD_WAIT_MS + 5;

    it('an answer one ms before the wait runs out is the normal built, nothing lapsed', () => {
      st().receive(snapshot({ faults: [] }), 0, T);
      st().sendPlace('comms', cell, 0);
      const reqId = st().placeWait!.reqId;
      st().tickBuild(BUILD_WAIT_MS - 1);
      st().receive(placedMine(reqId), BUILD_WAIT_MS - 1, T);
      expect(text()).toBe('통신탑을 지었어요');
      expect(st().lapsed).toEqual(noLapsed);
    });

    it('an answer after the wait ran out tells it was built and clears the ghost', () => {
      st().receive(snapshot({ faults: [] }), 0, T);
      useBuild.getState().dispatch({ type: 'toggle' });
      st().sendPlace('comms', cell, 0);
      const reqId = st().placeWait!.reqId;
      st().tickBuild(BUILD_WAIT_MS);
      expect(st().placeWait).toBeNull();
      expect(text()).toBe('다시 해 주세요');
      st().receive(placedMine(reqId), BUILD_WAIT_MS + 5, T);
      expect(text()).toBe('통신탑을 지었어요');
      expect(useBuild.getState().state.ghost).toBeNull();
      expect(st().lapsed.place).toBeNull();
    });

    describe('a newer ghost survives the old request answering late (#190)', () => {
      const drop = (kind: 'comms' | 'oxygen', at: { cx: number; cz: number }) => {
        const b = useBuild.getState();
        b.dispatch({ type: 'dragStart', kind });
        b.dispatch({ type: 'aim', cell: at });
        b.dispatch({ type: 'release', outcome: 'drop' });
      };
      const lapse = () => {
        st().receive(snapshot({ faults: [] }), 0, T);
        useBuild.getState().dispatch({ type: 'toggle' });
        drop('comms', cell);
        st().sendPlace('comms', cell, 0);
        const reqId = st().placeWait!.reqId;
        st().tickBuild(BUILD_WAIT_MS);
        return reqId;
      };

      it('a different ghost stays; the toast still shows', () => {
        const reqId = lapse();
        drop('oxygen', { cx: 1, cz: 4 });
        st().receive(placedMine(reqId), BUILD_WAIT_MS + 5, T);
        expect(text()).toBe('통신탑을 지었어요');
        expect(useBuild.getState().state.ghost).toEqual({ kind: 'oxygen', cell: { cx: 1, cz: 4 } });
      });

      it('the same kind on another cell stays', () => {
        const reqId = lapse();
        useBuild.getState().dispatch({ type: 'regrab' });
        useBuild.getState().dispatch({ type: 'aim', cell: { cx: 1, cz: 4 } });
        useBuild.getState().dispatch({ type: 'release', outcome: 'drop' });
        st().receive(placedMine(reqId), BUILD_WAIT_MS + 5, T);
        expect(useBuild.getState().state.ghost).toEqual({ kind: 'comms', cell: { cx: 1, cz: 4 } });
      });

      it('the same ghost (kind and cell) goes', () => {
        const reqId = lapse();
        st().receive(placedMine(reqId), BUILD_WAIT_MS + 5, T);
        expect(useBuild.getState().state.ghost).toBeNull();
      });
    });

    it('a different reqId after the lapse says nothing', () => {
      st().receive(snapshot({ faults: [] }), 0, T);
      st().sendPlace('comms', cell, 0);
      st().tickBuild(BUILD_WAIT_MS);
      st().receive(placedMine('someOtherReqId0'), BUILD_WAIT_MS + 5, T);
      expect(text()).toBe('다시 해 주세요');
    });

    it("someone else's placed with the lapsed reqId (mine false) is not mine", () => {
      st().receive(snapshot({ faults: [] }), 0, T);
      st().sendPlace('comms', cell, 0);
      const reqId = st().placeWait!.reqId;
      st().tickBuild(BUILD_WAIT_MS);
      st().receive({ ...placedMine(reqId), mine: false }, BUILD_WAIT_MS + 5, T);
      expect(text()).toBe('누군가 통신탑을 지었어요');
    });

    it('a snapshot forgets the lapse', () => {
      st().receive(snapshot({ faults: [] }), 0, T);
      st().sendPlace('comms', cell, 0);
      const reqId = st().placeWait!.reqId;
      st().tickBuild(BUILD_WAIT_MS);
      st().receive(snapshot({ faults: [] }), 100, T);
      expect(st().lapsed).toEqual(noLapsed);
      st().receive(placedMine(reqId), 200, T);
      expect(text()).not.toBe('통신탑을 지었어요');
    });

    it('a late demolished(mine) says 철거했어요 and the panel closes', () => {
      st().receive(snapshot({ faults: [], placed: [placedBy('r1')] }), 0, T);
      lapseDemolish();
      expect(st().demolish.kind).toBe('idle');
      expect(text()).toBe('다시 눌러 주세요');
      st().receive(
        { type: 'demolished', version: 7, id: 'm1', parts: 3, refunded: 1, mine: true, serverNow: T },
        lateAt,
        T,
      );
      expect(text()).toBe('철거했어요');
      expect(st().selectedPlaced).toBeNull();
    });

    it('a late demolished of another id says nothing extra', () => {
      st().receive(snapshot({ faults: [], placed: [placedBy('r1'), placedBy('r2', 'm2')] }), 0, T);
      lapseDemolish();
      st().receive(
        { type: 'demolished', version: 7, id: 'm2', parts: 3, refunded: 1, mine: true, serverNow: T },
        lateAt,
        T,
      );
      expect(text()).not.toBe('철거했어요');
    });
  });

  it('my build and my demolish move the parts chip (-1 / +1)', () => {
    st().receive(snapshot({ faults: [], parts: 2 }), 0, T);
    const seq = st().chipFx.seq;
    st().receive({ type: 'placed', version: 6, module: placedBy('r1'), parts: 1, mine: true, serverNow: T }, 10, T);
    expect(st().chipFx).toMatchObject({ seq: seq + 1, delta: -1 });
    st().receive({ type: 'demolished', version: 7, id: 'm1', parts: 2, refunded: 1, mine: false, serverNow: T }, 20, T);
    expect(st().chipFx).toMatchObject({ seq: seq + 2, delta: 1 });
  });
});

describe('demolish state belongs to one module (#174 QA)', () => {
  const st = s;
  const mod = (id: string, cx: number) => ({ id, kind: 'comms' as const, cx, cz: 4, placedAt: T, reqId: `r${id}` });

  beforeEach(() => {
    useStore.setState({ placeWait: null, demolish: idleDemolish, selectedPlaced: null });
  });

  it("A's wait does not lock B's panel, and A's answer does not close B's panel", () => {
    st().receive(snapshot({ faults: [], placed: [mod('m1', 0), mod('m2', -2)] }), 0, T);
    st().pickPlaced('m1');
    st().dispatchDemolish({ type: 'press', id: 'm1', now: 0, allowed: true });
    st().dispatchDemolish({ type: 'tick', now: DEMOLISH_HOLD_MS });
    expect(selectDemolishFor(st(), 'm1').kind).toBe('pending');
    st().pickPlaced(null);
    st().pickPlaced('m2');
    expect(selectDemolishFor(st(), 'm2')).toEqual(idleDemolish);
    st().receive(
      { type: 'demolished', version: 6, id: 'm1', parts: 3, refunded: 1, mine: true, serverNow: T },
      DEMOLISH_HOLD_MS + 50,
      T,
    );
    expect(st().selectedPlaced).toBe('m2');
    expect(st().demolish.kind).toBe('idle');
  });
});

describe("someone else's building, and my own landing (012-4 D.1, D.2)", () => {
  const st = s;
  const mod = (id: string, kind: 'comms' | 'oxygen' = 'comms', cx = 0, cz = 4) =>
    ({ id, kind, cx, cz, placedAt: T, reqId: `r${id}` }) as const;
  const placedMsg = (id: string, version: number, mine = false, kind: 'comms' | 'oxygen' = 'comms') =>
    ({ type: 'placed', version, module: mod(id, kind), parts: 1, mine, serverNow: T + version }) as const;
  const text = () => (st().feedback.toast ? toastText(st().feedback.toast!) : null);

  beforeEach(() => {
    useStore.setState({ placeWait: null, demolish: idleDemolish, selectedPlaced: null });
    useBuild.setState({ state: initialBuild });
  });

  it("someone else's placed lands with its toast; a second one while it is up merges into one line", () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().receive(placedMsg('a', 6), 100, T);
    expect(st().buildFx.map((f) => [f.type, f.module.id, f.mine, f.at])).toEqual([['land', 'a', false, 100]]);
    expect(text()).toBe('누군가 통신탑을 지었어요');
    st().receive(placedMsg('b', 7), 1000, T);
    expect(text()).toBe('누군가 통신탑 2개를 지었어요');
    // Once that toast is gone, the next one starts over.
    st().dispatchFeedback({ type: 'tick', now: 1000 + 3000 });
    st().receive(placedMsg('c', 8, false, 'oxygen'), 5000, T);
    expect(text()).toBe('누군가 산소 탱크를 지었어요');
  });

  it('my placed lands too (mine), with no "someone" toast', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().receive(placedMsg('a', 6, true), 100, T);
    expect(st().buildFx.map((f) => [f.type, f.mine])).toEqual([['land', true]]);
    expect(text()).not.toBe('누군가 통신탑을 지었어요');
  });

  it('a snapshot (join, reconnect) and a duplicate or stale placed play nothing', () => {
    st().receive(snapshot({ faults: [] }), 0, T);
    st().receive(placedMsg('a', 6), 100, T);
    st().receive(placedMsg('a', 7), 200, T);
    st().receive(placedMsg('z', 3), 300, T);
    st().receive(snapshot({ faults: [], version: 9, placed: [mod('a'), mod('b', 'oxygen', -4, 0)] }), 400, T);
    expect(st().buildFx.map((f) => f.module.id)).toEqual(['a']);
  });

  it("someone else's demolished sinks the module it removed, with its toast; mine sinks without one", () => {
    st().receive(snapshot({ faults: [], placed: [mod('a', 'oxygen'), mod('b', 'comms', -4, 0)] }), 0, T);
    st().receive({ type: 'demolished', version: 6, id: 'a', parts: 3, refunded: 1, mine: false, serverNow: T }, 100, T);
    expect(st().buildFx.map((f) => [f.type, f.module.id, f.module.kind, f.mine])).toEqual([
      ['sink', 'a', 'oxygen', false],
    ]);
    expect(text()).toBe('누군가 산소 탱크를 철거했어요');
    st().dispatchFeedback({ type: 'tick', now: 100 + 3000 });
    st().receive({ type: 'demolished', version: 7, id: 'b', parts: 4, refunded: 1, mine: true, serverNow: T }, 200, T);
    expect(st().buildFx.map((f) => [f.type, f.module.id, f.mine])).toEqual([
      ['sink', 'a', false],
      ['sink', 'b', true],
    ]);
    expect(text()).not.toBe('누군가 통신탑을 철거했어요');
    // An unknown id removes nothing and plays nothing.
    st().receive(
      { type: 'demolished', version: 8, id: 'zz', parts: 4, refunded: 0, mine: false, serverNow: T },
      300,
      T,
    );
    expect(st().buildFx).toHaveLength(2);
  });
});

describe('what was built while I was away (012-4 D.3, R1)', () => {
  const st = s;
  const mod = (id: string, placedAt: number) => ({
    id,
    kind: 'comms' as const,
    cx: 0,
    cz: 4,
    placedAt,
    reqId: `r${id}`,
  });
  const text = () => (st().feedback.toast ? toastText(st().feedback.toast!) : null);

  beforeEach(() => {
    useStore.setState({ placeWait: null, demolish: idleDemolish, selectedPlaced: null, loaded: true, settled: true });
    useBuild.setState({ state: initialBuild });
  });

  it(`while loading, and for SETTLE_MS after the scene shows, nothing is marked; then the marks and toast come`, () => {
    vi.useFakeTimers();
    try {
      useStore.setState({ loaded: false, settled: false });
      st().initSeen(T - 500, true);
      st().receive(snapshot({ faults: [], placed: [mod('b', T - 100)] }), 10, T);
      expect(freshIds(st().seen, 10)).toEqual([]);
      expect(text()).toBeNull();
      st().setLoaded();
      vi.advanceTimersByTime(SETTLE_MS - 1);
      expect(Object.keys(st().seen.fresh)).toEqual([]);
      expect(text()).toBeNull();
      vi.advanceTimersByTime(1);
      expect(Object.keys(st().seen.fresh)).toEqual(['b']);
      expect(text()).toBe('내가 없는 동안 1개가 지어졌어요');
      // Visible-then-compare (R1): the time waits for the next message.
      expect(st().seen.lastSeenAt).toBe(T - 500);
      st().receive({ type: 'parts', version: 6, count: 3, slot: 1, mine: false, serverNow: T + 4000 }, 20, T);
      expect(st().seen.lastSeenAt).toBe(T + 4000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("back after a visit, the first message is a placed (someone else's or mine): not new, and its own toast (QA #176)", () => {
    st().initSeen(T - 500, true);
    st().receive(snapshot({ faults: [] }), 0, T);
    st().setVisible(true, 5);
    const d = { id: 'd', kind: 'comms' as const, cx: 0, cz: 4, placedAt: T + 6000, reqId: 'rd' };
    st().receive({ type: 'placed', version: 6, module: d, parts: 1, mine: false, serverNow: T + 6000 }, 10, T);
    expect(freshIds(st().seen, 10)).toEqual([]);
    expect(text()).toBe('누군가 통신탑을 지었어요');
    st().setVisible(false, 20);
    st().setVisible(true, 30);
    const e = { id: 'e', kind: 'oxygen' as const, cx: -4, cz: 0, placedAt: T + 7000, reqId: 're' };
    st().receive({ type: 'placed', version: 7, module: e, parts: 0, mine: true, serverNow: T + 7000 }, 40, T);
    expect(freshIds(st().seen, 40)).toEqual([]);
    expect(text()).not.toBe('내가 없는 동안 1개가 지어졌어요');
  });

  it('the first snapshot marks what is newer than the stored time and says how many, on the server clock only', () => {
    st().initSeen(T - 500, true);
    // The socket reports open only after the snapshot is applied: still `connecting` here.
    useStore.setState({ connection: 'connecting' });
    // This device's clock is an hour off: it changes nothing.
    st().receive(
      snapshot({ faults: [], placed: [mod('old', T - 900), mod('b', T - 100), mod('c', T - 50)] }),
      10,
      T + 3_600_000,
    );
    expect(freshIds(st().seen, 10)).toEqual(['b', 'c']);
    expect(text()).toBe('내가 없는 동안 2개가 지어졌어요');
    expect(st().seen.lastSeenAt).toBe(T);
  });

  it('hidden while someone builds, then visible: marked and told, the time held until the next message', () => {
    st().initSeen(T - 500, true);
    st().receive(snapshot({ faults: [] }), 0, T);
    st().setVisible(false, 100);
    st().receive(
      { type: 'placed', version: 6, module: mod('b', T + 1000), parts: 1, mine: false, serverNow: T + 1000 },
      200,
      T,
    );
    expect(st().seen.lastSeenAt).toBe(T);
    st().setVisible(true, 300);
    expect(freshIds(st().seen, 300)).toEqual(['b']);
    expect(text()).toBe('내가 없는 동안 1개가 지어졌어요');
    expect(st().seen.lastSeenAt).toBe(T);
  });

  it('while the socket is down the minute tick and going hidden move nothing', () => {
    st().initSeen(T - 500, true);
    st().receive(snapshot({ faults: [] }), 0, T);
    st().receive({ type: 'parts', version: 6, count: 3, slot: 1, mine: false, serverNow: T + 4000 }, 10, T);
    st().setConnection('reconnecting');
    st().seenTick(20);
    st().pageHide();
    st().setVisible(false, 30);
    expect(st().seen.lastSeenAt).toBe(T);
  });

  it('while looking, the minute tick moves the time to the last serverNow received', () => {
    st().initSeen(T - 500, true);
    st().receive(snapshot({ faults: [] }), 0, T);
    st().setConnection('open');
    st().receive({ type: 'parts', version: 6, count: 3, slot: 1, mine: false, serverNow: T + 4000 }, 10, T);
    st().seenTick(20);
    expect(st().seen.lastSeenAt).toBe(T + 4000);
  });
});

describe('the build nudge (012-4, #174 playtest 2)', () => {
  const st = s;
  const text = () => (st().feedback.toast ? toastText(st().feedback.toast!) : null);

  beforeEach(() => {
    useStore.setState({
      nudge: 'idle',
      buildNudgeAt: null,
      loaded: true,
      settled: true,
      placeWait: null,
      demolish: idleDemolish,
    });
    useBuild.setState({ state: initialBuild });
  });

  it('after my repair with a part left: the repair toast first, then the nudge and the [건설] glow, once', () => {
    st().receive(snapshot({ faults: [oxy, { ...gen, id: 'g9' }], parts: 2 }), 0, T);
    st().setConnection('open');
    expect(text()).toBeNull();
    st().receive(repaired(true, { parts: 1 }), 100, T);
    expect(text()).toBe('내가 고쳤어요 +1');
    expect(st().buildNudgeAt).toBeNull();
    st().dispatchFeedback({ type: 'tick', now: 100 + 3000 });
    expect(text()).toBe(NUDGE_TEXT);
    expect(st().buildNudgeAt).toBe(100 + 3000);
    st().dispatchFeedback({ type: 'tick', now: 100 + 6000 });
    st().receive(repaired(true, { version: 7, faultId: 'g9', moduleId: 'generator', parts: 0 }), 7000, T);
    st().dispatchFeedback({ type: 'tick', now: 7000 + 3000 });
    expect(text()).toBeNull();
    expect(st().buildNudgeAt).toBe(100 + 3000);
  });

  it('not when building is open, nor with no part left', () => {
    st().receive(snapshot({ faults: [oxy], parts: 1 }), 0, T);
    st().setConnection('open');
    st().receive(repaired(true, { parts: 0 }), 100, T);
    st().dispatchFeedback({ type: 'tick', now: 100 + 3000 });
    expect(st().buildNudgeAt).toBeNull();
    useBuild.getState().dispatch({ type: 'toggle' });
    st().receive({ type: 'parts', version: 7, count: 1, slot: 1, mine: true, serverNow: T }, 4000, T);
    st().dispatchFeedback({ type: 'tick', now: 9000 });
    expect(st().buildNudgeAt).toBeNull();
  });

  it(`on arrival the nudge waits SETTLE_MS after the scene shows`, () => {
    vi.useFakeTimers();
    try {
      useStore.setState({ loaded: false, settled: false });
      st().receive(snapshot({ faults: [], parts: 1 }), 0, T);
      st().setConnection('open');
      st().setLoaded();
      vi.advanceTimersByTime(SETTLE_MS - 1);
      expect(st().nudge).not.toBe('done');
      expect(text()).toBeNull();
      vi.advanceTimersByTime(1);
      expect(text()).toBe(NUDGE_TEXT);
      expect(st().nudge).toBe('done');
    } finally {
      vi.useRealTimers();
    }
  });

  it('nothing broken and a part in the store once the link is open: shows without a repair', () => {
    st().receive(snapshot({ faults: [], parts: 1 }), 0, T);
    st().setConnection('open');
    expect(text()).toBe(NUDGE_TEXT);
    expect(st().nudge).toBe('done');
  });
});
