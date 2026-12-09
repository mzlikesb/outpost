/**
 * Client store (plan 006). It mirrors server state through the pure reducers; it never changes the
 * base itself. Track `client` of `docs/plans/006-tasks.md` implements the TODO bodies; track
 * `scene` reads it only through the selectors at the bottom, `selected`, `select` and `feedback.effect`.
 */
import { create } from 'zustand';
import type { ClientMessage, Fault, ModuleId, ServerMessage, SnapshotMessage } from '../shared/protocol';
import { chromaPulse } from './scene/chroma';
import {
  classifyRepaired,
  gotPartFollowUp,
  initialFeedback,
  reduceFeedback,
  type FeedbackEvent,
  type FeedbackState,
} from './feedback';
import { initialRepairUi, reduceHold, type HoldEvent, type RepairUi } from './hold';
import { partSlot, PART_SLOT_MS } from '../shared/parts';
import {
  PICKUP_TIMEOUT_MS,
  idlePickup,
  initialPing,
  pieceOut,
  pieceShown,
  reducePickup,
  reducePing,
  initialChipFx,
  initialFlight,
  type ChipFx,
  type Flight,
  type PartPing,
  type Pickup,
  type PickupEvent,
} from './parts';
import type { BaseModuleId } from './modules';
import { hudReady } from './ui/view';
import type { BuildKind, Cell, PlacedModule } from '../shared/build';
import {
  BUILD_WAIT_MS,
  idleDemolish,
  newReqId,
  demolishClosesPanel,
  LATE_DEMOLISH_TEXT,
  demolishOutcomeText,
  lapseDemolish,
  lapsePlace,
  lateAnswer,
  noLapsed,
  type Lapsed,
  placeOutcomeText,
  reduceDemolish,
  reducePlace,
  startPlace,
  waitRemaining,
  type DemolishEvent,
  type DemolishOutcome,
  type DemolishUi,
  type PlaceOutcome,
  type PlaceWait,
  type WaitEvent,
} from './buildRequest';
import { useBuild } from './ui/buildStore';
import { mergePresence, presenceText, pushBuildFx, type BuildFx, type PresenceLine } from './buildFx';
import { NUDGE_TEXT, reduceNudge, type NudgeState } from './buildNudge';
import { SETTLE_MS, initialSeen, reduceSeen, writeLastSeen, type SeenEvent, type SeenState } from './seen';
import {
  applyRestSnapshot,
  applyServerMessage,
  canBuild,
  initialSync,
  markIncompatible as markSyncIncompatible,
  serverNow,
  type ConnectionStatus,
  type SyncState,
} from './sync';

export interface Store {
  sync: SyncState;
  connection: ConnectionStatus;
  selected: BaseModuleId | null;
  /** The record panel (uptime, blackouts). Never open together with the repair panel. */
  historyOpen: boolean;
  repair: RepairUi;
  feedback: FeedbackState;
  /** The scene finished its first load (models and HDRI, or their fallbacks). Latches. */
  loaded: boolean;
  /** `SETTLE_MS` after `loaded`: the seen state and the build nudge start looking from here. */
  settled: boolean;
  /** Modules whose model (GLB or fallback) is mounted; the loading pill waits for all of them. */
  modelsIn: readonly BaseModuleId[];
  /** A module's model mounted. */
  markModelIn: (id: BaseModuleId) => void;
  /**
   * `now` of the last blackout this tab saw start live (`chromaPulse`), null before one. A snapshot
   * that is already dark (join, reconnect) leaves it alone (008 C.3).
   */
  blackoutLiveAt: number | null;
  /** This tab's pick-up waiting for the server (plan 009 B.2). */
  pickup: Pickup;
  /** The ring ping on the piece, and one waiting for the next piece (B.4). */
  partPing: PartPing;
  /** `부품이 없어요 — 바닥의 부품을 주워요` under the repair button (B.5). Goes once the store has a part or the selection moves. */
  partsNotice: boolean;
  /** The chip's `+1` / `-1` (009-2 playtest): a `parts` or a `repaired` that moved the store count. */
  chipFx: ChipFx;
  /** My last pick-up flying to the chip. */
  flight: Flight;
  /** The placed module whose panel is open (id). Never open together with `selected` or the record panel. */
  selectedPlaced: string | null;
  /** My `place` waiting for the server's answer (plan 012 C.5). Survives the build UI closing. */
  placeWait: PlaceWait | null;
  /** The place and the demolish whose wait ran out; a late answer still gets its toast (#175). */
  lapsed: Lapsed;
  /** The demolish hold and its wait on the open placed module's panel (C.6). */
  demolish: DemolishUi;
  /** Landing and sinking motions of placed modules, newest last (plan 012 D.1). */
  buildFx: readonly BuildFx[];
  /** The last "someone built / demolished" line, to merge the next into while its toast is up (D.2). */
  buildNews: PresenceLine | null;
  /** `lastSeenAt` and the `새로` marks (D.3, R1). */
  seen: SeenState;
  /** The one-time build nudge (#174 playtest 2). */
  nudge: NudgeState;
  /** `performance.now()` the nudge showed, for the [건설] glow. */
  buildNudgeAt: number | null;
  /** Called once before the socket starts: the stored time and whether the tab is visible. */
  initSeen: (lastSeenAt: number | null, visible: boolean) => void;
  /** `visibilitychange`. */
  setVisible: (visible: boolean, now: number) => void;
  /** The minute tick. */
  seenTick: (now: number) => void;
  /** `pagehide`. */
  pageHide: () => void;
  /**
   * Handles one parsed WS message. `now` is `performance.now()`, `dateNow` is `Date.now()`.
   * 1. `applyServerMessage(sync, msg, dateNow)`;
   * 2. `repaired` that changed the base: classify with `classifyRepaired` from the hold state
   *    *before* step 3, feed `{ type: 'repaired', outcome, moduleId }` to feedback, then hold event
   *    `repaired`; a stale `repaired` does nothing else;
   * 3. `fault` that changed the base: feedback `{ type: 'fault', moduleId }`;
   * 4. `snapshot`: hold event `snapshot`;
   * 5. after every versioned message (`snapshot`, `fault`, `repaired`): hold event `faults` with the
   *    current fault ids (a hold on a fault that is gone is cancelled and its `release` sent, #15-4).
   * 6. parts (plan 009): `snapshot` / `parts` feed the pick-up; `repairRejected` of the held fault, or
   *    a hold with the store at 0, feeds hold event `noParts` and raises the notice; a store with a
   *    part drops any waiting ping, and one that just got a part drops the notice.
   */
  receive: (msg: ServerMessage, now: number, dateNow: number) => void;
  applyRest: (snap: SnapshotMessage, dateNow: number) => void;
  /** `net/socket.ts` calls this when `isIncompatibleSnapshot(raw)`; repairs lock and the update banner shows. */
  markIncompatible: () => void;
  setConnection: (status: ConnectionStatus) => void;
  /** `ui/Loading.tsx` calls this once the loading overlay goes away. */
  setLoaded: () => void;
  /**
   * Selecting a module opens its panel. Any change of selection cancels a hold in progress (and
   * sends its `release`, #15-4); a non-null selection dismisses the hint and closes the record panel.
   */
  select: (id: BaseModuleId | null) => void;
  /** Opens or closes the record panel; opening it clears the selection (and so cancels a hold). */
  openHistory: (open: boolean) => void;
  /** Feeds the hold state machine; its `send` goes out through the registered sender. */
  dispatchHold: (event: HoldEvent) => void;
  /** Feeds the feedback reducer (the toast's timer sends `tick`). */
  dispatchFeedback: (event: FeedbackEvent) => void;
  /** Feeds the pick-up reducer (its timer sends `tick`, the socket `disconnect`). */
  dispatchPickup: (event: PickupEvent) => void;
  /**
   * The piece was tapped: `collect` for the slot of server time, if it is out and the socket open
   * (B.2, R5). `at` (CSS px) starts the flight to the chip.
   */
  collectPiece: (now: number, dateNow: number, at?: { x: number; y: number }) => void;
  /** `부품을 먼저 주워요` / `다음 조각 N초`: back to the overview and ping the piece, now or when the next one falls. */
  fetchParts: (dateNow: number) => void;
  /** A tap where someone else had just taken the piece: `다른 사람이 먼저 주웠어요`. */
  pieceTaken: (now: number) => void;
  /** A tap where a piece just vanished: ping the piece out now, or the next one, keeping the selection. */
  pingNextPiece: (dateNow: number) => void;
  /** The timer of a waiting ping: pings the piece once its slot has come. */
  checkPartPing: (dateNow: number) => void;
  /**
   * [짓기]: one `place` for `kind` on `cell`, if building is allowed and none is waiting. Never sent
   * again, whatever happens: a lost one is asked again by the player (R5).
   */
  sendPlace: (kind: BuildKind, cell: Cell, now: number) => void;
  /** The wait timers' tick: a place or a demolish that waited out `BUILD_WAIT_MS` turns into a retry. */
  tickBuild: (now: number) => void;
  /** Feeds the demolish hold and wait; the `demolish` it finishes goes out through the sender. */
  dispatchDemolish: (event: DemolishEvent) => void;
  /** Opens (or with null closes) the panel of a placed module; it closes the module and record panels. */
  pickPlaced: (id: string | null) => void;
}

let sender: ((msg: ClientMessage) => void) | null = null;
let pickupTimer: ReturnType<typeof setTimeout> | undefined;
let pingTimer: ReturnType<typeof setTimeout> | undefined;
let buildTimer: ReturnType<typeof setTimeout> | undefined;
/** `document.visibilityState === 'visible'` as last told; the seen state also waits for the scene to load. */
let pageVisible = true;
/** A waiting ping checks again this long after its slot starts. */
const PING_CHECK_SLACK_MS = 30;

/** `net/socket.ts` registers how to put a client message on the wire. */
export function setClientSender(fn: ((msg: ClientMessage) => void) | null): void {
  sender = fn;
}

/** For the implementation: sends through the registered sender, if any. */
export function sendToServer(msg: ClientMessage): void {
  sender?.(msg);
}

export const useStore = create<Store>((set, get) => ({
  sync: initialSync,
  connection: 'connecting',
  selected: null,
  historyOpen: false,
  repair: initialRepairUi,
  feedback: initialFeedback,
  loaded: false,
  settled: false,
  modelsIn: [],
  markModelIn: (id) => {
    const { modelsIn } = get();
    if (!modelsIn.includes(id)) set({ modelsIn: [...modelsIn, id] });
  },
  blackoutLiveAt: null,
  pickup: idlePickup,
  partPing: initialPing,
  partsNotice: false,
  chipFx: initialChipFx,
  flight: initialFlight,
  selectedPlaced: null,
  placeWait: null,
  lapsed: noLapsed,
  demolish: idleDemolish,
  buildFx: [],
  buildNews: null,
  seen: initialSeen(null, false),
  nudge: 'idle',
  buildNudgeAt: null,
  initSeen: (lastSeenAt, visible) => {
    pageVisible = visible;
    set({ seen: initialSeen(lastSeenAt, visible && get().settled) });
  },
  setVisible: (visible, now) => {
    pageVisible = visible;
    const s = get();
    // The loading screen covers the scene: the tab is not looking until `SETTLE_MS` after it lifts.
    if (!s.settled) return;
    applySeen({ type: 'visibility', visible, list: s.sync.base?.placed ?? null, linked: isLinked(s), now }, now);
  },
  seenTick: (now) => applySeen({ type: 'tick', linked: isLinked(get()), now }, now),
  pageHide: () => applySeen({ type: 'pagehide', linked: isLinked(get()) }, performance.now()),
  receive: (msg, now, dateNow) => {
    const prev = get();
    const sync = applyServerMessage(prev.sync, msg, dateNow);
    let { repair, feedback, pickup, partPing, partsNotice, chipFx, placeWait, demolish, selectedPlaced } = prev;
    let { buildFx, buildNews, lapsed } = prev;
    let repairedByMe = false;
    const outbox: ClientMessage[] = [];
    const feed = (event: HoldEvent) => {
      const r = reduceHold(repair, event);
      repair = r.ui;
      if (r.send) outbox.push(r.send);
    };
    const changed = sync.base !== prev.sync.base;
    if (msg.type === 'repaired' && changed) {
      const outcome = classifyRepaired(repair.hold, msg);
      repairedByMe = outcome === 'mine' || outcome === 'helped';
      feedback = reduceFeedback(feedback, {
        type: 'repaired',
        outcome,
        moduleId: msg.moduleId,
        now,
        part: msg.parts !== null,
      });
      feed({ type: 'repaired', faultId: msg.faultId, now });
    } else if (msg.type === 'fault' && changed) {
      feedback = reduceFeedback(feedback, { type: 'fault', moduleId: msg.fault.moduleId, now });
    } else if (msg.type === 'snapshot') {
      feed({ type: 'snapshot', now });
    }
    if (msg.type === 'snapshot' || msg.type === 'fault' || msg.type === 'repaired') {
      feed({ type: 'faults', ids: (sync.base?.faults ?? []).map((f) => f.id), now });
    }
    if (msg.type === 'snapshot') pickup = reducePickup(pickup, { type: 'snapshot' }).pickup;
    if (msg.type === 'parts') pickup = reducePickup(pickup, msg).pickup;
    const parts = sync.base?.parts ?? 0;
    const before = prev.sync.base?.parts;
    const partsMsg =
      msg.type === 'parts' || msg.type === 'repaired' || msg.type === 'placed' || msg.type === 'demolished';
    if (partsMsg && before !== undefined && parts !== before) {
      chipFx = {
        seq: chipFx.seq + 1,
        delta: parts > before ? 1 : -1,
        mine: msg.type !== 'repaired' && msg.mine,
      };
    }
    // Someone's module landing or sinking, live only (a snapshot or a stale message changes nothing here).
    if (changed && (msg.type === 'placed' || msg.type === 'demolished')) {
      const module = msg.type === 'placed' ? msg.module : prev.sync.base?.placed.find((p) => p.id === msg.id);
      if (module) {
        buildFx = pushBuildFx(buildFx, { type: msg.type === 'placed' ? 'land' : 'sink', module, mine: msg.mine }, now);
        if (!msg.mine) {
          const t = prev.feedback.toast;
          const showing =
            prev.buildNews !== null && t?.kind === 'note' && t.text === presenceText(prev.buildNews) && now < t.until;
          buildNews = mergePresence(
            prev.buildNews,
            msg.type === 'placed' ? 'built' : 'demolished',
            module.kind,
            now,
            showing,
          );
          feedback = reduceFeedback(feedback, { type: 'note', text: presenceText(buildNews), now });
        }
      }
    }
    // Building and demolishing (012-3b): the server's answers end the waits; the panel follows the module.
    const place = reducePlace(placeWait, { type: 'message', msg });
    if (place.outcome && placeWait) feedback = announcePlace(feedback, place.outcome, placeWait.kind, now);
    placeWait = place.wait;
    const late = lateAnswer(lapsed, msg);
    lapsed = late.lapsed;
    if (late.built && late.builtCell)
      feedback = announcePlace(feedback, { type: 'built' }, late.built, now, { cell: late.builtCell });
    if (late.demolished) feedback = reduceFeedback(feedback, { type: 'note', text: LATE_DEMOLISH_TEXT, now });
    const tearId = demolish.kind === 'idle' ? null : demolish.id;
    const tear = reduceDemolish(demolish, { type: 'message', msg });
    demolish = tear.ui;
    if (tear.outcome && tearId !== null)
      ({ feedback, selectedPlaced } = announceDemolish(feedback, selectedPlaced, tearId, tear.outcome, now));
    if (selectedPlaced !== null && sync.base && !sync.base.placed.some((p) => p.id === selectedPlaced)) {
      if (!(msg.type === 'demolished' && msg.mine) && tear.outcome !== 'gone') {
        feedback = reduceFeedback(feedback, { type: 'note', text: '누군가 먼저 철거했어요', now });
      }
      selectedPlaced = null;
      if (demolish.kind === 'holding') demolish = idleDemolish;
    }
    if (
      msg.type === 'parts' &&
      gotPartFollowUp({ mine: msg.mine, before, after: parts, faulted: (sync.base?.faults.length ?? 0) > 0 })
    ) {
      feedback = reduceFeedback(feedback, { type: 'got', now });
    }
    const rejected =
      msg.type === 'repairRejected' && repair.hold.kind !== 'idle' && repair.hold.faultId === msg.faultId;
    if (rejected || (repair.hold.kind === 'holding' && parts === 0)) {
      feed({ type: 'noParts', now });
      partsNotice = true;
    } else if (msg.type === 'repairRejected') {
      partsNotice = true;
    }
    if (parts >= 1) partPing = reducePing(partPing, { type: 'cancel' });
    // A part came in: the notice has done its job.
    if (parts >= 1 && (prev.sync.base?.parts ?? 0) < 1) partsNotice = false;
    let seen = prev.seen;
    const hasClock = msg.type === 'snapshot' || (changed && 'serverNow' in msg && msg.serverNow !== null);
    if (hasClock && sync.base && 'serverNow' in msg && msg.serverNow !== null) {
      const linked =
        msg.type === 'snapshot'
          ? !sync.incompatible
          : prev.connection === 'open' && sync.wsSynced && !sync.incompatible;
      const r = reduceSeen(seen, {
        type: 'applied',
        snapshot: msg.type === 'snapshot',
        placed: msg.type === 'placed',
        serverNow: msg.serverNow,
        list: sync.base.placed,
        linked,
        now,
        arrived: msg.type === 'placed' ? msg.module.id : undefined,
      });
      seen = r.state;
      if (r.newlyFresh > 0)
        feedback = reduceFeedback(feedback, {
          type: 'note',
          text: `내가 없는 동안 ${r.newlyFresh}개가 지어졌어요`,
          now,
        });
    }
    let nudge = prev.nudge;
    let buildNudgeAt = prev.buildNudgeAt;
    const stepped = stepNudge({ ...prev, sync, feedback, nudge }, repairedByMe, now);
    nudge = stepped.nudge;
    feedback = stepped.feedback;
    if (stepped.shown) buildNudgeAt = now;
    const wasDark = (prev.sync.base?.blackout ?? null) !== null;
    const isDark = (sync.base?.blackout ?? null) !== null;
    const pulse = chromaPulse(wasDark, isDark, msg.type === 'snapshot' ? 'snapshot' : 'live');
    const patch: Partial<Store> = {
      sync,
      repair,
      feedback,
      pickup,
      partPing,
      partsNotice,
      chipFx,
      placeWait,
      lapsed,
      demolish,
      selectedPlaced,
      buildFx,
      buildNews,
      seen,
      nudge,
      buildNudgeAt,
    };
    set(pulse ? { ...patch, blackoutLiveAt: now } : patch);
    for (const m of outbox) sendToServer(m);
    saveSeen(prev.seen, seen);
    armBuildTimer(now);
  },
  applyRest: (snap, dateNow) => {
    const sync = applyRestSnapshot(get().sync, snap, dateNow);
    if (sync !== get().sync) set({ sync });
  },
  markIncompatible: () => {
    const sync = markSyncIncompatible(get().sync);
    if (sync !== get().sync) set({ sync });
    feedBuild({ type: 'incompatible' }, performance.now());
  },
  setConnection: (connection) => {
    set({ connection });
    nudgeNow(performance.now());
    feedBuild({ type: 'link', open: connection === 'open', now: performance.now() }, performance.now());
  },
  setLoaded: () => {
    if (get().loaded) return;
    set({ loaded: true });
    setTimeout(() => {
      useStore.setState({ settled: true });
      if (pageVisible) useStore.getState().setVisible(true, performance.now());
      nudgeNow(performance.now());
    }, SETTLE_MS);
  },
  select: (id) => {
    const prev = get();
    if (id !== prev.selected) get().dispatchHold({ type: 'cancel', now: performance.now() });
    const patch: Partial<Store> = { selected: id };
    if (id !== prev.selected) patch.partsNotice = false;
    if (id !== null) {
      cancelDemolishHold();
      patch.selectedPlaced = null;
      patch.partPing = reducePing(get().partPing, { type: 'cancel' });
      patch.historyOpen = false;
      patch.feedback = reduceFeedback(get().feedback, { type: 'moduleTapped' });
    } else if (prev.selectedPlaced !== null) {
      // A tap on empty space (or a panel's close) leaves both kinds of module (#178 Codex).
      cancelDemolishHold();
      patch.selectedPlaced = null;
    }
    set(patch);
  },
  openHistory: (open) => {
    if (open) get().dispatchHold({ type: 'cancel', now: performance.now() });
    if (open) cancelDemolishHold();
    set(open ? { historyOpen: true, selected: null, selectedPlaced: null } : { historyOpen: false });
  },
  dispatchHold: (event) => {
    const r = reduceHold(get().repair, event);
    if (r.ui !== get().repair) set({ repair: r.ui });
    if (r.send) sendToServer(r.send);
  },
  dispatchFeedback: (event) => {
    const feedback = reduceFeedback(get().feedback, event);
    if (feedback !== get().feedback) set({ feedback });
    nudgeNow('now' in event ? event.now : performance.now());
  },
  dispatchPickup: (event) => {
    const r = reducePickup(get().pickup, event);
    if (r.pickup !== get().pickup) set({ pickup: r.pickup });
    if (r.send) sendToServer(r.send);
  },
  collectPiece: (now, dateNow, at) => {
    const { sync, connection, pickup } = get();
    const slot = partSlot(serverNow(sync, dateNow));
    if (!pieceShown(sync.base, slot, pickup)) return;
    const allowed = connection === 'open' && sync.wsSynced && !sync.incompatible;
    get().dispatchPickup({ type: 'tap', slot, now, allowed });
    if (get().pickup === pickup) return;
    if (at) set({ flight: { seq: get().flight.seq + 1, x: at.x, y: at.y } });
    clearTimeout(pickupTimer);
    // The timer and the frame clock can drift by a millisecond: never tick before the deadline.
    const deadline = now + PICKUP_TIMEOUT_MS;
    pickupTimer = setTimeout(
      () => get().dispatchPickup({ type: 'tick', now: Math.max(performance.now(), deadline) }),
      PICKUP_TIMEOUT_MS,
    );
  },
  fetchParts: (dateNow) => {
    get().select(null);
    get().pingNextPiece(dateNow);
  },
  pieceTaken: (now) => get().dispatchFeedback({ type: 'taken', now }),
  pingNextPiece: (dateNow) => {
    const { sync, partPing } = get();
    const slot = partSlot(serverNow(sync, dateNow));
    set({ partPing: reducePing(partPing, { type: 'request', slot, out: pieceOut(sync.base, slot) }) });
    schedulePing(dateNow);
  },
  sendPlace: (kind, cell, now) => {
    if (!selectCanBuild(get()) || get().placeWait) return;
    const reqId = newReqId();
    set({ placeWait: startPlace(reqId, kind, cell, now) });
    sendToServer({ type: 'place', cx: cell.cx, cz: cell.cz, kind, reqId });
    armBuildTimer(now);
  },
  tickBuild: (now) => {
    feedBuild({ type: 'tick', now }, now);
    get().dispatchDemolish({ type: 'tick', now });
  },
  dispatchDemolish: (event) => {
    const prev = get();
    const r = reduceDemolish(prev.demolish, event);
    const patch: Partial<Store> = {};
    if (r.ui !== prev.demolish) patch.demolish = r.ui;
    if (r.outcome === 'retry' && prev.demolish.kind === 'pending') {
      patch.lapsed = lapseDemolish(prev.lapsed, prev.demolish.id);
    }
    if (r.outcome) {
      const now = performance.now();
      const tearId = prev.demolish.kind === 'idle' ? '' : prev.demolish.id;
      const out = announceDemolish(prev.feedback, prev.selectedPlaced, tearId, r.outcome, now);
      if (out.feedback !== prev.feedback) patch.feedback = out.feedback;
      if (out.selectedPlaced !== prev.selectedPlaced) patch.selectedPlaced = out.selectedPlaced;
    }
    if (Object.keys(patch).length > 0) set(patch);
    if (r.send) sendToServer(r.send);
    if (r.ui !== prev.demolish && r.ui.kind === 'pending')
      armBuildTimer('now' in event ? event.now : performance.now());
  },
  pickPlaced: (id) => {
    const prev = get();
    if (id !== prev.selectedPlaced) cancelDemolishHold();
    if (id === null) {
      if (prev.selectedPlaced !== null) set({ selectedPlaced: null });
      return;
    }
    get().dispatchHold({ type: 'cancel', now: performance.now() });
    set({
      selectedPlaced: id,
      selected: null,
      historyOpen: false,
      partsNotice: false,
      partPing: reducePing(get().partPing, { type: 'cancel' }),
    });
  },
  checkPartPing: (dateNow) => {
    const { sync, partPing } = get();
    const slot = partSlot(serverNow(sync, dateNow));
    const next = reducePing(partPing, { type: 'slot', slot, out: pieceOut(sync.base, slot) });
    if (next !== partPing) set({ partPing: next });
    schedulePing(dateNow);
  },
}));

/** Connected and compatible for sure: socket open, a WS snapshot, a protocol that fits. */
function isLinked(s: Store): boolean {
  return s.connection === 'open' && s.sync.wsSynced && !s.sync.incompatible;
}

function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Writes `lastSeenAt` when it moved. */
function saveSeen(prev: SeenState, next: SeenState): void {
  if (next.lastSeenAt !== null && next.lastSeenAt !== prev.lastSeenAt) writeLastSeen(safeStorage(), next.lastSeenAt);
}

/** Feeds a visibility, tick or pagehide event to the seen state, and tells how many were built meanwhile. */
function applySeen(event: SeenEvent, now: number): void {
  const s = useStore.getState();
  const r = reduceSeen(s.seen, event);
  const patch: Partial<Store> = {};
  if (r.state !== s.seen) patch.seen = r.state;
  if (r.newlyFresh > 0)
    patch.feedback = reduceFeedback(s.feedback, {
      type: 'note',
      text: `내가 없는 동안 ${r.newlyFresh}개가 지어졌어요`,
      now,
    });
  if (Object.keys(patch).length > 0) useStore.setState(patch);
  saveSeen(s.seen, r.state);
}

/** One step of the build nudge on `s`: the toast it shows, the next state, and whether it showed. */
function stepNudge(
  s: Pick<Store, 'sync' | 'connection' | 'loaded' | 'settled' | 'feedback' | 'nudge'>,
  repairedByMe: boolean,
  now: number,
): { nudge: NudgeState; feedback: FeedbackState; shown: boolean } {
  const r = reduceNudge(s.nudge, {
    ready: selectReady(s as Store) && s.settled,
    canBuild: selectCanBuild(s as Store),
    buildOpen: useBuild.getState().state.open,
    parts: s.sync.base?.parts ?? 0,
    faults: s.sync.base?.faults.length ?? 0,
    repairedByMe,
    toastShowing: s.feedback.toast !== null,
  });
  const feedback = r.show ? reduceFeedback(s.feedback, { type: 'note', text: NUDGE_TEXT, now }) : s.feedback;
  return { nudge: r.state, feedback, shown: r.show };
}

/** Steps the nudge outside `receive` (a link, the load, a toast tick). */
function nudgeNow(now: number): void {
  const s = useStore.getState();
  const r = stepNudge(s, false, now);
  if (r.nudge === s.nudge && !r.shown) return;
  useStore.setState({ nudge: r.nudge, feedback: r.feedback, ...(r.shown ? { buildNudgeAt: now } : {}) });
}

// Opening building on one's own ends the nudge for the session.
useBuild.subscribe((b) => {
  if (b.state.open && useStore.getState().nudge !== 'done') useStore.setState({ nudge: 'done' });
});

/** A hold of the demolish button ends when the panel's module changes. */
function cancelDemolishHold(): void {
  const { demolish, dispatchDemolish } = useStore.getState();
  if (demolish.kind === 'holding') dispatchDemolish({ type: 'cancel', now: performance.now() });
}

/** Says what a place answer means: a toast line, and the ghost goes once it was answered (a retry keeps it). */
function announcePlace(
  feedback: FeedbackState,
  outcome: PlaceOutcome,
  kind: BuildKind,
  now: number,
  /** A late answer for a lapsed request: only that request's own ghost goes, not a newer one (#190). */
  late?: { cell: Cell },
): FeedbackState {
  const build = useBuild.getState();
  const g = build.state.ghost;
  const mine = !late || (g !== null && g.kind === kind && g.cell.cx === late.cell.cx && g.cell.cz === late.cell.cz);
  if (build.state.open && mine && (outcome.type === 'built' || outcome.type === 'rejected'))
    build.dispatch({ type: 'discard' });
  const text = placeOutcomeText(outcome, kind, build.state.open && !late);
  return text ? reduceFeedback(feedback, { type: 'note', text, now }) : feedback;
}

/**
 * Says what a demolish answer about module `id` means: a toast line, and that module's panel closes
 * once it is gone. Another module's open panel stays (#174 QA).
 */
function announceDemolish(
  feedback: FeedbackState,
  selectedPlaced: string | null,
  id: string,
  outcome: DemolishOutcome,
  now: number,
): { feedback: FeedbackState; selectedPlaced: string | null } {
  const text = demolishOutcomeText(outcome);
  return {
    feedback: text ? reduceFeedback(feedback, { type: 'note', text, now }) : feedback,
    selectedPlaced: demolishClosesPanel(outcome) && selectedPlaced === id ? null : selectedPlaced,
  };
}

/** The demolish hold or wait as module `id`'s panel shows it: idle when it is about another module. */
export function selectDemolishFor(s: Store, id: string | null): DemolishUi {
  return id !== null && s.demolish.kind !== 'idle' && s.demolish.id === id ? s.demolish : idleDemolish;
}

/** Feeds a link, tick or incompatible event to the place wait. */
function feedBuild(event: WaitEvent, now: number): void {
  const s = useStore.getState();
  const r = reducePlace(s.placeWait, event);
  const patch: Partial<Store> = {};
  if (r.wait !== s.placeWait) patch.placeWait = r.wait;
  if (r.outcome && s.placeWait) patch.feedback = announcePlace(s.feedback, r.outcome, s.placeWait.kind, now);
  if (r.outcome?.type === 'retry' && event.type === 'tick' && s.placeWait) {
    patch.lapsed = lapsePlace(s.lapsed, s.placeWait);
  }
  if (event.type === 'incompatible' || event.type === 'link') {
    const d = reduceDemolish(s.demolish, event);
    if (d.ui !== s.demolish) patch.demolish = d.ui;
  }
  if (Object.keys(patch).length > 0) useStore.setState(patch);
  armBuildTimer(now);
}

/** One timer for the soonest running wait (place or demolish); it ticks `tickBuild` at the deadline. */
function armBuildTimer(now: number): void {
  clearTimeout(buildTimer);
  const { placeWait, demolish } = useStore.getState();
  const left = [placeWait?.wait, demolish.kind === 'pending' ? demolish.wait : null]
    .map((w) => (w ? waitRemaining(w, now) : null))
    .filter((n): n is number => n !== null);
  if (left.length === 0) return;
  const wait = Math.max(0, Math.min(...left, BUILD_WAIT_MS));
  // The timer and the frame clock can drift by a millisecond: never tick before the deadline.
  buildTimer = setTimeout(() => useStore.getState().tickBuild(Math.max(performance.now(), now + wait)), wait);
}

/** Arms the timer of a waiting ping for the start of the slot it waits for (one timer at a time). */
function schedulePing(dateNow: number): void {
  clearTimeout(pingTimer);
  const { sync, partPing } = useStore.getState();
  if (partPing.waitFor === null) return;
  const wait = partPing.waitFor * PART_SLOT_MS - serverNow(sync, dateNow);
  pingTimer = setTimeout(() => useStore.getState().checkPartPing(Date.now()), Math.max(0, wait) + PING_CHECK_SLACK_MS);
}

// ---- selectors: the scene track reads these; every one returns a stable value for unchanged state ----

const NO_FAULTS: readonly Fault[] = [];

/** Current faults, oldest first (`NO_FAULTS` before the first snapshot). Same array until it changes. */
export function selectFaults(s: Store): readonly Fault[] {
  return s.sync.base?.faults ?? NO_FAULTS;
}

const NO_PLACED: readonly PlacedModule[] = Object.freeze([]);

/** Placed modules in server order (`NO_PLACED` before the first snapshot). Same array until it changes (plan 012 B.10). */
export function selectPlaced(s: Store): readonly PlacedModule[] {
  return s.sync.base?.placed ?? NO_PLACED;
}

/** The socket, snapshot and protocol allow building; parts and blackout are the verdict's (`canBuild`). */
export function selectCanBuild(s: Store): boolean {
  return canBuild(s.sync, s.connection);
}

/** The fault on module `id`, or null. */
export function selectModuleFault(s: Store, id: ModuleId): Fault | null {
  return s.sync.base?.faults.find((f) => f.moduleId === id) ?? null;
}

/** `fault` when module `id` has a fault, else `ok` (also `ok` before the first snapshot). */
export function selectModuleStatus(s: Store, id: ModuleId): 'fault' | 'ok' {
  return selectModuleFault(s, id) ? 'fault' : 'ok';
}

/** True while any module is broken. */
export function selectAnyFault(s: Store): boolean {
  return (s.sync.base?.faults.length ?? 0) > 0;
}

/** The store count for the HUD chip, or null until a WS snapshot told it (no `0/5` that is not known). */
export function selectPartsChip(s: Store): number | null {
  return s.sync.wsSynced && s.sync.base ? s.sync.base.parts : null;
}

/** Scene and base are in (`hudReady`): before that, no state is shown (playtest #47). */
export function selectReady(s: Store): boolean {
  return hudReady({ loaded: s.loaded, hasBase: s.sync.base !== null, incompatible: s.sync.incompatible });
}

/**
 * The first snapshot is in and compatible, whether or not the scene has finished loading. Labels
 * mount on this (hidden until `selectReady`) so `Html`'s separate React root is already rendered
 * when the HUD appears (#61); showing them still waits for `selectReady`.
 */
export function selectBaseIn(s: Store): boolean {
  return s.sync.base !== null && !s.sync.incompatible;
}

/** True during a blackout. */
export function selectBlackout(s: Store): boolean {
  return (s.sync.base?.blackout ?? null) !== null;
}

/**
 * Other people holding the repair on module `id`'s fault right now: `activity[fault.id]` as the
 * server sent it (it already left this tab out; never subtract this tab's own hold). 0 without a fault.
 */
export function selectOthersHolding(s: Store, id: ModuleId): number {
  const fault = selectModuleFault(s, id);
  return fault ? (s.sync.activity[fault.id] ?? 0) : 0;
}

/** faultId → others holding, as last received (stable object). */
export function selectActivity(s: Store): Readonly<Record<string, number>> {
  return s.sync.activity;
}

/** Server time (epoch ms) for `dateNow = Date.now()`, for sensors and "N초 전" in the scene and UI. */
export function selectServerNow(s: Store, dateNow: number): number {
  return serverNow(s.sync, dateNow);
}
