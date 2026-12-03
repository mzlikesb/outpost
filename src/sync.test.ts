import { describe, expect, it } from 'vitest';
import type { PlacedModule } from '../shared/build';
import type {
  BuildRejectedMessage,
  DemolishedMessage,
  FaultMessage,
  PartsMessage,
  PlacedMessage,
  RepairedMessage,
  ServerMessage,
  SnapshotMessage,
} from '../shared/protocol';
import {
  applyRestSnapshot,
  applyServerMessage,
  canBuild,
  canDemolish,
  canRepair,
  initialSync,
  markIncompatible,
  serverNow,
  type SyncState,
} from './sync';

const T = 1_800_000_000_000;
const oxy = { id: 'f1', moduleId: 'oxygen', createdAt: T - 9000 } as const;
const gen = { id: 'g1', moduleId: 'generator', createdAt: T - 8000 } as const;
const comms = { id: 'c1', moduleId: 'comms', createdAt: T - 7000 } as const;

function snapshot(overrides: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return {
    type: 'snapshot',
    protocol: 4,
    version: 5,
    faults: [oxy],
    repairs: 2,
    uptimeStartedAt: T - 60_000,
    longestUptimeMs: 1000,
    blackout: null,
    blackouts: [],
    lastRepair: null,
    presence: 2,
    instanceId: 'inst',
    serverNow: T,
    parts: 0,
    lastPartSlot: -1,
    placed: [],
    ...overrides,
  };
}

function faultMsg(overrides: Partial<FaultMessage> = {}): FaultMessage {
  return { type: 'fault', version: 6, fault: comms, blackoutStart: null, ...overrides };
}

function repaired(overrides: Partial<RepairedMessage> = {}): RepairedMessage {
  return {
    type: 'repaired',
    version: 6,
    faultId: 'f1',
    moduleId: 'oxygen',
    repairs: 3,
    mine: false,
    helped: false,
    helpers: 0,
    at: T + 100,
    blackoutEnd: null,
    parts: null,
    serverNow: null,
    ...overrides,
  };
}

function run(msgs: ServerMessage[], start: SyncState = initialSync, dateNow = T): SyncState {
  return msgs.reduce((s, m) => applyServerMessage(s, m, dateNow), start);
}

describe('snapshot', () => {
  it('fills the base and the clock offset', () => {
    const s = applyServerMessage(initialSync, snapshot(), T - 2500);
    expect(s.base).toEqual({
      faults: [oxy],
      repairs: 2,
      version: 5,
      instanceId: 'inst',
      uptimeStartedAt: T - 60_000,
      longestUptimeMs: 1000,
      blackout: null,
      blackouts: [],
      lastRepair: null,
      parts: 0,
      lastPartSlot: -1,
      placed: [],
    });
    expect(s.presence).toBe(2);
    expect(s.wsSynced).toBe(true);
    expect(s.clockOffsetMs).toBe(2500);
    expect(serverNow(s, T)).toBe(T + 2500);
  });

  it('keeps who-repaired unknown for a last repair from the snapshot', () => {
    const s = run([snapshot({ lastRepair: { moduleId: 'comms', at: T - 5000 } })]);
    expect(s.base?.lastRepair).toEqual({ moduleId: 'comms', at: T - 5000, mine: null, helpers: 0, helped: false });
  });

  it('drops a snapshot with a lower version from the same base', () => {
    const s = run([snapshot({ version: 10 }), snapshot({ version: 9, faults: [] })]);
    expect(s.base?.version).toBe(10);
    expect(s.base?.faults).toEqual([oxy]);
  });

  it('#15-1: takes a snapshot from another base (instanceId changed) whatever its version', () => {
    const s = run([snapshot({ version: 10 }), snapshot({ version: 2, instanceId: 'other', faults: [] })]);
    expect(s.base?.instanceId).toBe('other');
    expect(s.base?.version).toBe(2);
    expect(s.base?.faults).toEqual([]);
  });

  it('clears activity (a new connection)', () => {
    const s = run([snapshot(), { type: 'activity', holds: { f1: 2 } }, snapshot({ version: 7 })]);
    expect(s.activity).toEqual({});
  });
});

describe('fault', () => {
  it('adds the fault and bumps the version', () => {
    const s = run([snapshot(), faultMsg()]);
    expect(s.base?.faults).toEqual([oxy, comms]);
    expect(s.base?.version).toBe(6);
  });

  it('ignores a stale fault and one before any base', () => {
    const before = run([snapshot({ version: 10 })]);
    expect(applyServerMessage(before, faultMsg({ version: 9 }), T)).toBe(before);
    expect(applyServerMessage(initialSync, faultMsg(), T)).toBe(initialSync);
  });

  it('does not duplicate a fault it already has', () => {
    const s = run([snapshot({ faults: [oxy, comms] }), faultMsg()]);
    expect(s.base?.faults).toEqual([oxy, comms]);
  });

  it('(e) a blackout-starting fault cuts the uptime, updates the longest record and the history', () => {
    const record = { id: 'b9', startedAt: T + 50, endedAt: null };
    const old = Array.from({ length: 5 }, (_, i) => ({
      id: `b${i}`,
      startedAt: T - (i + 1) * 1000,
      endedAt: T - i * 1000,
    }));
    const s = run([
      snapshot({ faults: [oxy, comms], blackouts: old }),
      faultMsg({
        fault: gen,
        blackoutStart: {
          blackout: { id: 'b9', startedAt: T + 50 },
          uptimeStartedAt: null,
          longestUptimeMs: 60_050,
          record,
        },
      }),
    ]);
    expect(s.base?.blackout).toEqual({ id: 'b9', startedAt: T + 50 });
    expect(s.base?.uptimeStartedAt).toBeNull();
    expect(s.base?.longestUptimeMs).toBe(60_050);
    expect(s.base?.blackouts).toHaveLength(5);
    expect(s.base?.blackouts[0]).toEqual(record);
    expect(s.base?.blackouts[1]).toEqual(old[0]);
  });
});

describe('repaired', () => {
  it('removes only that fault and remembers the repair with mine', () => {
    const s = run([snapshot({ faults: [oxy, comms] }), repaired({ mine: true })]);
    expect(s.base?.faults).toEqual([comms]);
    expect(s.base?.repairs).toBe(3);
    expect(s.base?.lastRepair).toEqual({ moduleId: 'oxygen', at: T + 100, mine: true, helpers: 0, helped: false });
  });

  it('remembers how many helped (#56)', () => {
    const s = run([snapshot(), repaired({ helped: true, helpers: 2 })]);
    expect(s.base?.lastRepair).toEqual({ moduleId: 'oxygen', at: T + 100, mine: false, helpers: 2, helped: true });
  });

  it('ignores a stale repaired', () => {
    const before = run([snapshot({ version: 10 })]);
    expect(applyServerMessage(before, repaired({ version: 9 }), T)).toBe(before);
  });

  it('a blackout-ending repair restarts the uptime from the server value and closes the record', () => {
    const dark = snapshot({
      faults: [oxy, comms, gen],
      uptimeStartedAt: null,
      blackout: { id: 'b9', startedAt: T - 5000 },
      blackouts: [
        { id: 'b9', startedAt: T - 5000, endedAt: null },
        { id: 'b8', startedAt: T - 90_000, endedAt: T - 80_000 },
      ],
    });
    const s = run([
      dark,
      repaired({
        faultId: 'g1',
        moduleId: 'generator',
        blackoutEnd: { blackoutId: 'b9', endedAt: T + 100, uptimeStartedAt: T + 100, longestUptimeMs: 7000 },
      }),
    ]);
    expect(s.base?.blackout).toBeNull();
    expect(s.base?.uptimeStartedAt).toBe(T + 100);
    expect(s.base?.longestUptimeMs).toBe(7000);
    expect(s.base?.blackouts).toEqual([
      { id: 'b9', startedAt: T - 5000, endedAt: T + 100 },
      { id: 'b8', startedAt: T - 90_000, endedAt: T - 80_000 },
    ]);
    expect(s.base?.faults).toEqual([oxy, comms]);
  });

  it('drops the repaired fault from activity', () => {
    const s = run([snapshot({ faults: [oxy, comms] }), { type: 'activity', holds: { f1: 1, c1: 2 } }, repaired()]);
    expect(s.activity).toEqual({ c1: 2 });
  });
});

describe('activity and presence', () => {
  it('replace their value, unversioned', () => {
    const s = run([snapshot(), { type: 'activity', holds: { f1: 1 } }, { type: 'presence', count: 4 }]);
    expect(s.activity).toEqual({ f1: 1 });
    expect(s.presence).toBe(4);
    expect(run([{ type: 'activity', holds: {} }], s).activity).toEqual({});
  });
});

describe('applyRestSnapshot', () => {
  it('fills the base before the socket does, with the clock offset', () => {
    const s = applyRestSnapshot(initialSync, snapshot(), T - 1000);
    expect(s.base?.faults).toEqual([oxy]);
    expect(s.clockOffsetMs).toBe(1000);
    expect(s.wsSynced).toBe(false);
  });

  it('is ignored once a WS snapshot arrived', () => {
    const ws = run([snapshot({ version: 3 })]);
    expect(applyRestSnapshot(ws, snapshot({ version: 8 }), T)).toBe(ws);
  });
});

describe('canRepair', () => {
  const synced = run([snapshot({ parts: 2 })]);

  it('needs an open socket, a WS snapshot and that fault', () => {
    expect(canRepair(synced, 'open', 'f1')).toBe(true);
    expect(canRepair(synced, 'open', 'gone')).toBe(false);
    expect(canRepair(synced, 'reconnecting', 'f1')).toBe(false);
    expect(canRepair(applyRestSnapshot(initialSync, snapshot(), T), 'open', 'f1')).toBe(false);
  });

  it('needs a part in the store (plan 009 A.4)', () => {
    expect(canRepair(run([snapshot({ parts: 0 })]), 'open', 'f1')).toBe(false);
    expect(canRepair(run([snapshot({ parts: 1 })]), 'open', 'f1')).toBe(true);
  });

  it('locks when the protocol is incompatible (update banner)', () => {
    const locked = markIncompatible(synced);
    expect(locked.incompatible).toBe(true);
    expect(canRepair(locked, 'open', 'f1')).toBe(false);
    expect(markIncompatible(locked)).toBe(locked);
  });
});

describe('the parts store (plan 009 B)', () => {
  const parts = (overrides: Partial<PartsMessage> = {}): PartsMessage => ({
    type: 'parts',
    version: 6,
    count: 1,
    slot: 180_000_000,
    mine: false,
    serverNow: T + 5000,
    ...overrides,
  });

  it('a snapshot brings the store and the last slot collected', () => {
    const s = run([snapshot({ parts: 3, lastPartSlot: 179_999_999 })]);
    expect(s.base).toMatchObject({ parts: 3, lastPartSlot: 179_999_999 });
  });

  it('parts sets the count, the slot, the version and the clock offset (R5)', () => {
    const s0 = run([snapshot()]);
    const s = applyServerMessage(s0, parts(), T + 4000);
    expect(s.base).toMatchObject({ parts: 1, lastPartSlot: 180_000_000, version: 6 });
    expect(s.clockOffsetMs).toBe(1000);
  });

  it('a stale parts changes nothing', () => {
    const s0 = run([snapshot({ version: 9 })]);
    expect(applyServerMessage(s0, parts({ version: 8 }), T)).toBe(s0);
  });

  it('repaired takes the store count and the server clock when it carries them (R5)', () => {
    const s = applyServerMessage(run([snapshot({ parts: 2 })]), repaired({ parts: 1, serverNow: T + 900 }), T + 1000);
    expect(s.base?.parts).toBe(1);
    expect(s.clockOffsetMs).toBe(-100);
  });

  it('repaired without them (a server from before 009) keeps the store and the offset', () => {
    const s0 = run([snapshot({ parts: 2 })]);
    const s = applyServerMessage(s0, repaired(), T + 1000);
    expect(s.base?.parts).toBe(2);
    expect(s.clockOffsetMs).toBe(s0.clockOffsetMs);
  });

  it('repairRejected leaves the mirrored base alone (009-1 QA suggestion 4)', () => {
    const s0 = run([snapshot()]);
    expect(applyServerMessage(s0, { type: 'repairRejected', faultId: 'f1', reason: 'noParts' }, T)).toBe(s0);
  });
});

describe('placed modules (plan 012 B.6, 012-2)', () => {
  const mod = (id: string, cx: number, cz: number, kind: PlacedModule['kind'] = 'comms'): PlacedModule => ({
    id,
    kind,
    cx,
    cz,
    placedAt: T - 1000,
    reqId: `r${id}`,
  });
  const a = mod('a', 0, 4);
  const b = mod('b', -4, 0, 'oxygen');
  const c = mod('c', 2, -4);
  const placed = (module: PlacedModule, overrides: Partial<PlacedMessage> = {}): PlacedMessage => ({
    type: 'placed',
    version: 6,
    module,
    parts: 1,
    mine: false,
    serverNow: T + 5000,
    ...overrides,
  });
  const demolished = (id: string, overrides: Partial<DemolishedMessage> = {}): DemolishedMessage => ({
    type: 'demolished',
    version: 6,
    id,
    parts: 3,
    refunded: 1,
    mine: false,
    serverNow: T + 5000,
    ...overrides,
  });

  it('a snapshot brings the list in server order', () => {
    expect(run([snapshot({ placed: [b, a] })]).base?.placed).toEqual([b, a]);
  });

  it('a newer snapshot replaces the list (not merged)', () => {
    const s = run([snapshot({ placed: [a, b] }), snapshot({ version: 7, placed: [c] })]);
    expect(s.base?.placed).toEqual([c]);
  });

  it('an empty snapshot list clears it', () => {
    expect(run([snapshot({ placed: [a] }), snapshot({ version: 7, placed: [] })]).base?.placed).toEqual([]);
  });

  it('a stale snapshot of the same base keeps the list', () => {
    const s0 = run([snapshot({ version: 9, placed: [a] })]);
    expect(applyServerMessage(s0, snapshot({ version: 8, placed: [] }), T)).toBe(s0);
  });

  it('placed appends at the end and takes the store, the version and the clock offset', () => {
    const s0 = run([snapshot({ placed: [b], parts: 2 })]);
    const s = applyServerMessage(s0, placed(a), T + 4000);
    expect(s.base?.placed).toEqual([b, a]);
    expect(s.base).toMatchObject({ parts: 1, version: 6 });
    expect(s.clockOffsetMs).toBe(1000);
  });

  it('placed keeps arrival order over several messages', () => {
    const s = run([
      snapshot({ placed: [] }),
      placed(c, { version: 6 }),
      placed(a, { version: 7 }),
      placed(b, { version: 8 }),
    ]);
    expect(s.base?.placed.map((m) => m.id)).toEqual(['c', 'a', 'b']);
    expect(s.base?.version).toBe(8);
  });

  it('a duplicate placed (an id already in the list) changes nothing', () => {
    const s0 = run([snapshot({ placed: [a], version: 6 })]);
    expect(applyServerMessage(s0, placed(a, { version: 6 }), T)).toBe(s0);
    // Also after it was applied live.
    const s1 = applyServerMessage(run([snapshot()]), placed(a), T);
    expect(applyServerMessage(s1, placed(a), T)).toBe(s1);
    expect(s1.base?.placed).toEqual([a]);
  });

  it('a stale placed changes nothing, and none before any base', () => {
    const s0 = run([snapshot({ version: 9 })]);
    expect(applyServerMessage(s0, placed(a, { version: 8 }), T)).toBe(s0);
    expect(applyServerMessage(initialSync, placed(a), T)).toBe(initialSync);
  });

  it('demolished removes that id, keeps the order of the rest, and takes the store, the version and the offset', () => {
    const s0 = run([snapshot({ placed: [a, b, c], parts: 2 })]);
    const s = applyServerMessage(s0, demolished('b'), T + 4000);
    expect(s.base?.placed).toEqual([a, c]);
    expect(s.base).toMatchObject({ parts: 3, version: 6 });
    expect(s.clockOffsetMs).toBe(1000);
  });

  it('demolished of an id not in the list (already gone) changes nothing', () => {
    const s0 = run([snapshot({ placed: [a] })]);
    expect(applyServerMessage(s0, demolished('zz'), T)).toBe(s0);
    const s1 = applyServerMessage(s0, demolished('a'), T);
    expect(applyServerMessage(s1, demolished('a'), T)).toBe(s1);
  });

  it('a stale demolished changes nothing, and none before any base', () => {
    const s0 = run([snapshot({ version: 9, placed: [a] })]);
    expect(applyServerMessage(s0, demolished('a', { version: 8 }), T)).toBe(s0);
    expect(applyServerMessage(initialSync, demolished('a'), T)).toBe(initialSync);
  });

  it('the list is a new array only when it changes (stable for selectors)', () => {
    const s0 = run([snapshot({ placed: [a] })]);
    const s = applyServerMessage(s0, { type: 'parts', version: 6, count: 2, slot: 1, mine: false, serverNow: T }, T);
    expect(s.base?.placed).toBe(s0.base?.placed);
    const f = applyServerMessage(s0, { type: 'fault', version: 7, fault: comms, blackoutStart: null }, T);
    expect(f.base?.placed).toBe(s0.base?.placed);
  });

  it('buildRejected leaves the mirrored base alone', () => {
    const s0 = run([snapshot({ placed: [a] })]);
    const rej: BuildRejectedMessage = { type: 'buildRejected', reqId: 'r1', id: null, reason: 'invalid' };
    expect(applyServerMessage(s0, rej, T)).toBe(s0);
  });

  it('a REST snapshot brings the list too', () => {
    expect(applyRestSnapshot(initialSync, snapshot({ placed: [a] }), T).base?.placed).toEqual([a]);
  });
});

describe('canBuild and canDemolish (plan 012 B.10)', () => {
  const a: PlacedModule = { id: 'a', kind: 'comms', cx: 0, cz: 4, placedAt: T, reqId: 'ra' };
  const synced = run([snapshot({ placed: [a], parts: 0 })]);

  it('are true with an open socket, a WS snapshot and a compatible protocol', () => {
    expect(canBuild(synced, 'open')).toBe(true);
    expect(canDemolish(synced, 'open', 'a')).toBe(true);
  });

  it('are false while connecting or reconnecting', () => {
    for (const status of ['connecting', 'reconnecting'] as const) {
      expect(canBuild(synced, status)).toBe(false);
      expect(canDemolish(synced, status, 'a')).toBe(false);
    }
  });

  it('are false before any WS snapshot (REST only)', () => {
    const rest = applyRestSnapshot(initialSync, snapshot({ placed: [a] }), T);
    expect(canBuild(rest, 'open')).toBe(false);
    expect(canDemolish(rest, 'open', 'a')).toBe(false);
    expect(canBuild(initialSync, 'open')).toBe(false);
  });

  it('are false once the protocol is incompatible (update banner), even with an open socket', () => {
    const locked = markIncompatible(synced);
    expect(canBuild(locked, 'open')).toBe(false);
    expect(canDemolish(locked, 'open', 'a')).toBe(false);
  });

  it('canDemolish needs that module in the list (a base module id or a gone one is false)', () => {
    expect(canDemolish(synced, 'open', 'zz')).toBe(false);
    expect(canDemolish(synced, 'open', 'generator')).toBe(false);
  });

  it('do not look at the store or a blackout: those are the verdict, not the lock', () => {
    // parts 0 above; a blackout too.
    const dark = run([snapshot({ placed: [a], parts: 0, blackout: { id: 'b1', startedAt: T - 5 } })]);
    expect(canBuild(dark, 'open')).toBe(true);
    expect(canDemolish(dark, 'open', 'a')).toBe(true);
  });
});
