import { describe, expect, it } from 'vitest';
import {
  MAX_CLIENT_MESSAGE_BYTES,
  MAX_FAULTS,
  MODULE_IDS,
  PROTOCOL_VERSION,
  isIncompatibleSnapshot,
  parseClientMessage,
  parseServerMessage,
  socketProtocol,
  type BuildRejectedMessage,
  type DemolishedMessage,
  type FaultMessage,
  type PartsMessage,
  type PlacedMessage,
  type RepairedMessage,
  type SnapshotMessage,
} from './protocol';
import { BUILDABLE_CELLS, BUILDABLE_KINDS, MAX_PLACED } from './build';
import { PRE009_REPAIRED, PRE009_SNAPSHOT } from './testdata/pre009';

const built = { id: 'm1', kind: 'comms', cx: 0, cz: 4, placedAt: 1500, reqId: 'r1' } as const;
const fault = { id: 'f1', moduleId: 'oxygen', createdAt: 1000 } as const;
const gen = { id: 'g1', moduleId: 'generator', createdAt: 900 } as const;

const snapshot: SnapshotMessage = {
  type: 'snapshot',
  protocol: 4,
  version: 3,
  faults: [gen, fault],
  repairs: 2,
  uptimeStartedAt: 500,
  longestUptimeMs: 60_000,
  blackout: null,
  blackouts: [{ id: 'b1', startedAt: 100, endedAt: 400 }],
  lastRepair: { moduleId: 'comms', at: 450 },
  presence: 1,
  instanceId: 'abc',
  serverNow: 2000,
  parts: 3,
  lastPartSlot: 199,
  placed: [built],
};

const json = (v: unknown) => JSON.stringify(v);

describe('constants', () => {
  it('matches the plan', () => {
    expect(PROTOCOL_VERSION).toBe(4);
    expect(MAX_FAULTS).toBe(3);
    expect(MODULE_IDS).toEqual(['generator', 'oxygen', 'greenhouse', 'comms', 'habitat']);
  });
});

describe('parseServerMessage: snapshot', () => {
  it('parses a full snapshot', () => {
    expect(parseServerMessage(json(snapshot))).toEqual(snapshot);
  });

  it('parses a blackout snapshot (no uptime, a blackout in progress, no last repair)', () => {
    const dark = {
      ...snapshot,
      uptimeStartedAt: null,
      blackout: { id: 'b2', startedAt: 1500 },
      blackouts: [{ id: 'b2', startedAt: 1500, endedAt: null }],
      lastRepair: null,
    };
    expect(parseServerMessage(json(dark))).toEqual(dark);
  });

  it('drops unknown fields', () => {
    expect(parseServerMessage(json({ ...snapshot, extra: 1, faults: [{ ...gen, extra: true }, fault] }))).toEqual(
      snapshot,
    );
  });

  it('rejects a snapshot of another protocol or with broken fields', () => {
    expect(parseServerMessage(json({ ...snapshot, protocol: 1 }))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, protocol: 2 }))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, protocol: 3 }))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, protocol: 5 }))).toBeNull();
    const { protocol: _p, ...noProtocol } = snapshot;
    expect(parseServerMessage(json(noProtocol))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, faults: [{ ...fault, moduleId: 'kitchen' }] }))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, faults: null }))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, serverNow: '2000' }))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, blackouts: [{ id: 'b', startedAt: 1, endedAt: 'x' }] }))).toBeNull();
    expect(parseServerMessage(json({ ...snapshot, blackout: { id: '' } }))).toBeNull();
  });

  it('rejects the protocol-1 snapshot shape', () => {
    const v1 = { type: 'snapshot', version: 3, fault: gen, repairs: 2, presence: 1, instanceId: 'abc' };
    expect(parseServerMessage(json(v1))).toBeNull();
  });

  it('(R2) a rolled-back server that reads ?protocol=3 as protocol 1 sends a legacy snapshot: banner', () => {
    // A protocol-1 snapshot as servers before 009-2 sent it (no `protocol` field; `toLegacySnapshot`).
    const legacy =
      '{"type":"snapshot","version":7,"fault":{"id":"00000000-0000-4000-8000-000000000001","moduleId":"generator","createdAt":1795000030000},"repairs":4,"presence":2,"instanceId":"6f1c2a9e-4b7d-4e21-9a3c-5d8e7f60b112"}';
    expect(parseServerMessage(legacy)).toBeNull();
    expect(isIncompatibleSnapshot(legacy)).toBe(true);
  });
});

describe('parseServerMessage: events', () => {
  it('parses a fault with and without a blackout start', () => {
    const plain: FaultMessage = { type: 'fault', version: 4, fault, blackoutStart: null };
    expect(parseServerMessage(json(plain))).toEqual(plain);
    const { blackoutStart: _b, ...missing } = plain;
    expect(parseServerMessage(json(missing))).toEqual(plain);

    const dark: FaultMessage = {
      type: 'fault',
      version: 5,
      fault: gen,
      blackoutStart: {
        blackout: { id: 'b2', startedAt: 3000 },
        uptimeStartedAt: null,
        longestUptimeMs: 90_000,
        record: { id: 'b2', startedAt: 3000, endedAt: null },
      },
    };
    expect(parseServerMessage(json(dark))).toEqual(dark);
    expect(
      parseServerMessage(json({ ...dark, blackoutStart: { ...dark.blackoutStart, uptimeStartedAt: 5 } })),
    ).toBeNull();
  });

  it('parses a repaired with and without a blackout end', () => {
    const plain: RepairedMessage = {
      type: 'repaired',
      version: 6,
      faultId: 'f1',
      moduleId: 'oxygen',
      repairs: 3,
      mine: true,
      helped: false,
      helpers: 0,
      at: 4000,
      blackoutEnd: null,
      parts: 2,
      serverNow: 4001,
    };
    expect(parseServerMessage(json(plain))).toEqual(plain);

    const end: RepairedMessage = {
      ...plain,
      faultId: 'g1',
      moduleId: 'generator',
      blackoutEnd: { blackoutId: 'b2', endedAt: 4000, uptimeStartedAt: 4000, longestUptimeMs: 90_000 },
    };
    expect(parseServerMessage(json(end))).toEqual(end);
    expect(parseServerMessage(json({ ...end, blackoutEnd: { blackoutId: 'b2' } }))).toBeNull();
  });

  it('reads only the boolean true as mine', () => {
    const base = { type: 'repaired', version: 6, faultId: 'f1', moduleId: 'oxygen', repairs: 3, at: 4000 };
    for (const mine of [undefined, 'true', 1, null, {}]) {
      expect((parseServerMessage(json({ ...base, mine })) as RepairedMessage).mine).toBe(false);
    }
  });

  it('reads only the boolean true as helped (#56)', () => {
    const base = { type: 'repaired', version: 6, faultId: 'f1', moduleId: 'oxygen', repairs: 3, at: 4000, mine: false };
    expect((parseServerMessage(json({ ...base, helped: true })) as RepairedMessage).helped).toBe(true);
    for (const helped of [undefined, 'true', 1, null, {}]) {
      expect((parseServerMessage(json({ ...base, helped })) as RepairedMessage).helped).toBe(false);
    }
  });

  it('reads helpers as a count; missing or malformed is 0, never a rejection (#56)', () => {
    const base = { type: 'repaired', version: 6, faultId: 'f1', moduleId: 'oxygen', repairs: 3, at: 4000, mine: true };
    expect((parseServerMessage(json({ ...base, helpers: 2 })) as RepairedMessage).helpers).toBe(2);
    for (const helpers of [undefined, null, -1, 1.5, '2', {}]) {
      const msg = parseServerMessage(json({ ...base, helpers })) as RepairedMessage;
      expect(msg).not.toBeNull();
      expect(msg.helpers).toBe(0);
    }
  });

  it('parses activity, keeping counts of one or more', () => {
    expect(parseServerMessage(json({ type: 'activity', holds: { f1: 1, g1: 2 } }))).toEqual({
      type: 'activity',
      holds: { f1: 1, g1: 2 },
    });
    expect(parseServerMessage(json({ type: 'activity', holds: { f1: 0 } }))).toEqual({ type: 'activity', holds: {} });
    expect(parseServerMessage(json({ type: 'activity', holds: {} }))).toEqual({ type: 'activity', holds: {} });
    expect(parseServerMessage(json({ type: 'activity', holds: { f1: -1 } }))).toBeNull();
    expect(parseServerMessage(json({ type: 'activity', holds: { f1: '1' } }))).toBeNull();
    expect(parseServerMessage(json({ type: 'activity' }))).toBeNull();
  });

  it('parses presence', () => {
    expect(parseServerMessage(json({ type: 'presence', count: 2 }))).toEqual({ type: 'presence', count: 2 });
    expect(parseServerMessage(json({ type: 'presence', count: '2' }))).toBeNull();
  });

  it('rejects malformed or unknown input', () => {
    expect(parseServerMessage('not json')).toBeNull();
    expect(parseServerMessage('null')).toBeNull();
    expect(parseServerMessage('[]')).toBeNull();
    expect(parseServerMessage('{"type":"other"}')).toBeNull();
    expect(parseServerMessage('{"type":"fault","version":4,"fault":null}')).toBeNull();
    expect(parseServerMessage(json({ type: 'repaired', version: 6, faultId: 'f1', repairs: 3, at: 1 }))).toBeNull();
  });
});

describe('parseServerMessage: the parts store (plan 009)', () => {
  it('reads parts and lastPartSlot on a snapshot; missing or malformed is 0 and -1, never a rejection', () => {
    const { parts: _p, lastPartSlot: _l, ...old } = snapshot;
    expect(parseServerMessage(json(old))).toEqual({ ...snapshot, parts: 0, lastPartSlot: -1 });
    for (const parts of [null, -1, 1.5, '2']) {
      expect((parseServerMessage(json({ ...snapshot, parts })) as SnapshotMessage).parts).toBe(0);
    }
    for (const lastPartSlot of [null, -2, 1.5, '7']) {
      expect((parseServerMessage(json({ ...snapshot, lastPartSlot })) as SnapshotMessage).lastPartSlot).toBe(-1);
    }
    expect((parseServerMessage(json({ ...snapshot, parts: 5 })) as SnapshotMessage).parts).toBe(5);
  });

  it('cuts parts to 0..5 the way the server reads storage (clampParts)', () => {
    for (const [parts, read] of [
      [6, 5],
      [99, 5],
      [-3, 0],
    ] as const) {
      expect((parseServerMessage(json({ ...snapshot, parts })) as SnapshotMessage).parts).toBe(read);
    }
    const base = { type: 'repaired', version: 6, faultId: 'f1', moduleId: 'oxygen', repairs: 3, at: 4000 };
    expect(parseServerMessage(json({ ...base, parts: 7 }))).toMatchObject({ parts: 5 });
    const msg = { type: 'parts', version: 9, count: 8, slot: 1, mine: false, serverNow: 5000 };
    expect(parseServerMessage(json(msg))).toMatchObject({ count: 5 });
  });

  it('reads parts and serverNow on a repaired; missing or malformed is null', () => {
    const base = { type: 'repaired', version: 6, faultId: 'f1', moduleId: 'oxygen', repairs: 3, at: 4000 };
    expect(parseServerMessage(json(base))).toMatchObject({ parts: null, serverNow: null });
    expect(parseServerMessage(json({ ...base, parts: 'x', serverNow: '1' }))).toMatchObject({
      parts: null,
      serverNow: null,
    });
    expect(parseServerMessage(json({ ...base, parts: 0, serverNow: 4000 }))).toMatchObject({
      parts: 0,
      serverNow: 4000,
    });
  });

  it('parses parts, reading only the boolean true as mine', () => {
    const msg: PartsMessage = { type: 'parts', version: 9, count: 2, slot: 180_000_001, mine: true, serverNow: 5000 };
    expect(parseServerMessage(json({ ...msg, extra: 1 }))).toEqual(msg);
    for (const mine of [undefined, 'true', 1]) {
      expect((parseServerMessage(json({ ...msg, mine })) as PartsMessage).mine).toBe(false);
    }
    for (const bad of [
      { count: 1.5 },
      { count: '2' },
      { slot: -1 },
      { slot: 1.5 },
      { version: 'x' },
      { serverNow: null },
    ]) {
      expect(parseServerMessage(json({ ...msg, ...bad }))).toBeNull();
    }
  });

  it('parses repairRejected with the noParts reason only', () => {
    const msg = { type: 'repairRejected', faultId: 'f1', reason: 'noParts' };
    expect(parseServerMessage(json(msg))).toEqual(msg);
    expect(parseServerMessage(json({ ...msg, reason: 'other' }))).toBeNull();
    expect(parseServerMessage(json({ ...msg, faultId: '' }))).toBeNull();
  });
});

describe('base expansion messages (plan 012 B)', () => {
  it('a snapshot carries placed; missing or not a list reads as [], never a rejection (a 012-0 server)', () => {
    const { placed: _p, ...old } = snapshot;
    expect(parseServerMessage(json(old))).toEqual({ ...snapshot, placed: [] });
    for (const placed of [null, 'x', 5, { 0: built }]) {
      expect((parseServerMessage(json({ ...snapshot, placed })) as SnapshotMessage).placed).toEqual([]);
    }
  });

  it('a snapshot reads placed by the storage rule: bad, repeated or overlapping entries are dropped', () => {
    const dup = { ...built, cx: 2 };
    const overlap = { ...built, id: 'm2', cx: 1 };
    const bad = { ...built, id: 'm3', cx: 2, reqId: '' };
    const good = { ...built, id: 'm4', cx: 2, kind: 'oxygen' };
    const msg = parseServerMessage(json({ ...snapshot, placed: [built, dup, overlap, bad, { ...good, extra: 1 }] }));
    expect((msg as SnapshotMessage).placed).toEqual([built, good]);
  });

  it('parses placed, reading only the boolean true as mine', () => {
    const msg: PlacedMessage = { type: 'placed', version: 8, module: built, parts: 2, mine: true, serverNow: 1500 };
    expect(parseServerMessage(json({ ...msg, extra: 1 }))).toEqual(msg);
    for (const mine of [undefined, 'true', 1]) {
      expect((parseServerMessage(json({ ...msg, mine })) as PlacedMessage).mine).toBe(false);
    }
    expect((parseServerMessage(json({ ...msg, parts: 9 })) as PlacedMessage).parts).toBe(5);
    for (const bad of [
      { version: -1 },
      { module: { ...built, cx: 0, cz: 0 } },
      { module: { ...built, kind: 'generator' } },
      { module: null },
      { parts: 1.5 },
      { parts: undefined },
      { serverNow: '1' },
    ]) {
      expect(parseServerMessage(json({ ...msg, ...bad }))).toBeNull();
    }
  });

  it('parses demolished; refunded is 0 or 1', () => {
    const msg: DemolishedMessage = {
      type: 'demolished',
      version: 9,
      id: 'm1',
      parts: 5,
      refunded: 0,
      mine: false,
      serverNow: 1600,
    };
    expect(parseServerMessage(json({ ...msg, extra: 1 }))).toEqual(msg);
    expect(parseServerMessage(json({ ...msg, refunded: 1, mine: true }))).toEqual({ ...msg, refunded: 1, mine: true });
    for (const bad of [
      { id: '' },
      { id: 'a b' },
      { refunded: 2 },
      { refunded: -1 },
      { parts: 'x' },
      { serverNow: null },
    ]) {
      expect(parseServerMessage(json({ ...msg, ...bad }))).toBeNull();
    }
  });

  it('parses buildRejected for a place (reqId) and a demolish (id), every reason', () => {
    for (const reason of ['invalid', 'occupied', 'full', 'blackout', 'noParts'] as const) {
      const msg: BuildRejectedMessage = { type: 'buildRejected', reqId: 'r1', id: null, reason };
      expect(parseServerMessage(json(msg))).toEqual(msg);
    }
    const gone: BuildRejectedMessage = { type: 'buildRejected', reqId: null, id: 'm1', reason: 'gone' };
    expect(parseServerMessage(json(gone))).toEqual(gone);
    expect(parseServerMessage(json({ type: 'buildRejected', id: 'm1', reason: 'invalid' }))).toEqual({
      type: 'buildRejected',
      reqId: null,
      id: 'm1',
      reason: 'invalid',
    });
    expect(parseServerMessage(json({ type: 'buildRejected', reqId: 'r1', reason: 'other' }))).toBeNull();
    expect(parseServerMessage(json({ type: 'buildRejected', reason: 'invalid' }))).toBeNull();
    expect(parseServerMessage(json({ type: 'buildRejected', reqId: '', reason: 'invalid' }))).toBeNull();
  });
});

describe('fixed frames from before plan 009 (R3)', () => {
  const oldSnapshot = JSON.parse(PRE009_SNAPSHOT) as Record<string, unknown>;
  const oldRepaired = JSON.parse(PRE009_REPAIRED) as Record<string, unknown>;

  it('(R2) a snapshot from before 009 (protocol 2, no parts) is incompatible: banner, not a silent drop', () => {
    expect(parseServerMessage(PRE009_SNAPSHOT)).toBeNull();
    expect(isIncompatibleSnapshot(PRE009_SNAPSHOT)).toBe(true);
  });

  it('(R2) a 009-1 snapshot (protocol 2 with the parts fields, a rollback server) is incompatible too', () => {
    const rolledBack = json({ ...oldSnapshot, parts: 4, lastPartSlot: 179_500_004 });
    expect(isIncompatibleSnapshot(rolledBack)).toBe(true);
  });

  it('(R2) the protocol is checked first: a current-protocol snapshot with the old fields only still parses', () => {
    const now = { ...oldSnapshot, protocol: PROTOCOL_VERSION, parts: 4, lastPartSlot: 179_500_004 };
    expect(parseServerMessage(json(now))).toEqual({ ...now, placed: [] });
    expect(parseServerMessage(json({ ...oldSnapshot, protocol: PROTOCOL_VERSION }))).toEqual({
      ...oldSnapshot,
      protocol: PROTOCOL_VERSION,
      parts: 0,
      lastPartSlot: -1,
      placed: [],
    });
  });

  it('a store count above the cap reads as full, not empty (009-1 QA suggestion 2)', () => {
    const over = parseServerMessage(json({ ...snapshot, parts: 9 })) as SnapshotMessage;
    expect(over.parts).toBe(5);
  });

  it('an old repaired still parses, every old field the same', () => {
    expect(parseServerMessage(PRE009_REPAIRED)).toEqual({ ...oldRepaired, parts: null, serverNow: null });
  });

  it('a 009 repaired (old frame plus the new fields) keeps every old field the same', () => {
    const now = { ...oldRepaired, parts: 1, serverNow: 1_795_000_041_000 };
    expect(parseServerMessage(json(now))).toEqual(now);
  });
});

describe('isIncompatibleSnapshot', () => {
  it('is true for a snapshot this build cannot read', () => {
    expect(isIncompatibleSnapshot(json({ ...snapshot, protocol: 2 }))).toBe(true);
    expect(isIncompatibleSnapshot(json({ ...snapshot, protocol: 3 }))).toBe(true);
    expect(isIncompatibleSnapshot(json({ ...snapshot, protocol: 5 }))).toBe(true);
    expect(isIncompatibleSnapshot(json({ type: 'snapshot', version: 1, fault: null, repairs: 0 }))).toBe(true);
    expect(isIncompatibleSnapshot(json({ ...snapshot, faults: 'x' }))).toBe(true);
  });

  it('is false for a good snapshot and for anything that is not a snapshot', () => {
    expect(isIncompatibleSnapshot(json(snapshot))).toBe(false);
    expect(isIncompatibleSnapshot(json({ type: 'presence', count: 1 }))).toBe(false);
    expect(isIncompatibleSnapshot('pong')).toBe(false);
    expect(isIncompatibleSnapshot('{"type":"unknown"}')).toBe(false);
  });
});

describe('protocol 4 both ways (plan 012 B.10): the check takes the protocol as an argument', () => {
  const v3 = json({ ...snapshot, protocol: 3 });
  const v4 = json({ ...snapshot, protocol: 4 });

  it('a protocol-3 build reads a protocol-4 snapshot as incompatible (012-2 deployed under an open tab)', () => {
    expect(parseServerMessage(v4, 3)).toBeNull();
    expect(isIncompatibleSnapshot(v4, 3)).toBe(true);
    expect(isIncompatibleSnapshot(v3, 3)).toBe(false);
  });

  it('a protocol-4 build reads a protocol-3 snapshot as incompatible (012-2 rolled back)', () => {
    expect(parseServerMessage(v3, 4)).toBeNull();
    expect(isIncompatibleSnapshot(v3, 4)).toBe(true);
    expect(isIncompatibleSnapshot(v4, 4)).toBe(false);
  });

  it('defaults to this build: PROTOCOL_VERSION', () => {
    expect(isIncompatibleSnapshot(v3)).toBe(isIncompatibleSnapshot(v3, PROTOCOL_VERSION));
    expect(isIncompatibleSnapshot(v4)).toBe(isIncompatibleSnapshot(v4, PROTOCOL_VERSION));
    expect(parseServerMessage(v4)).toEqual(parseServerMessage(v4, PROTOCOL_VERSION));
  });

  it('the parsed snapshot carries the protocol it was checked against', () => {
    expect((parseServerMessage(v3, 3) as SnapshotMessage).protocol).toBe(3);
  });

  it('non-snapshot messages parse whatever the protocol argument', () => {
    const presence = json({ type: 'presence', count: 2 });
    expect(parseServerMessage(presence, 3)).toEqual(parseServerMessage(presence, 4));
  });
});

describe('the build rules a client reads placed modules with (012-1 QA suggestion 3)', () => {
  // The client drops a `placed` entry whose cell is not in its own `BUILDABLE_CELLS` (`sanitizePlaced`,
  // `parsePlacedModule`). A build with another table would quietly see another base (principle 1), so
  // the rules travel with the protocol: change any of these and this test asks for a new
  // `PROTOCOL_VERSION` (older tabs then show the update banner instead).
  it('are pinned to this protocol version', () => {
    expect({
      protocol: PROTOCOL_VERSION,
      cells: BUILDABLE_CELLS,
      max: MAX_PLACED,
      kinds: BUILDABLE_KINDS,
    }).toEqual({
      protocol: 4,
      cells: [
        { cx: -4, cz: 0 },
        { cx: -4, cz: 1 },
        { cx: -4, cz: 2 },
        { cx: -3, cz: 3 },
        { cx: -2, cz: 4 },
        { cx: -1, cz: -4 },
        { cx: -1, cz: 4 },
        { cx: 0, cz: -4 },
        { cx: 0, cz: 4 },
        { cx: 1, cz: -4 },
        { cx: 1, cz: 4 },
        { cx: 2, cz: -4 },
        { cx: 2, cz: 4 },
        { cx: 3, cz: -3 },
        { cx: 3, cz: 3 },
        { cx: 4, cz: 2 },
      ],
      max: 9,
      kinds: ['oxygen', 'comms'],
    });
  });
});

describe('socketProtocol', () => {
  it('is 2 (a versioned socket) for ?protocol=2 and up, 1 without one (closed with 4400, R2)', () => {
    expect(socketProtocol(new URL('https://x.dev/ws?protocol=3'))).toBe(2);
    expect(socketProtocol(new URL('https://x.dev/ws?protocol=2'))).toBe(2);
    expect(socketProtocol(new URL('https://x.dev/ws?protocol=4'))).toBe(2);
    expect(socketProtocol(new URL('https://x.dev/ws'))).toBe(1);
    expect(socketProtocol(new URL('https://x.dev/ws?protocol=1'))).toBe(1);
    expect(socketProtocol(new URL('https://x.dev/ws?protocol=abc'))).toBe(1);
  });
});

describe('parseClientMessage', () => {
  it('parses repair, hold and release, dropping extra fields', () => {
    for (const type of ['repair', 'hold', 'release'] as const) {
      expect(parseClientMessage(json({ type, faultId: 'f1', extra: 1 }))).toEqual({ type, faultId: 'f1' });
    }
  });

  it('parses collect with a non-negative integer slot (plan 009 A.3)', () => {
    expect(parseClientMessage(json({ type: 'collect', slot: 180_000_000, faultId: 'x' }))).toEqual({
      type: 'collect',
      slot: 180_000_000,
    });
    for (const slot of [undefined, null, -1, 1.5, '3', Infinity]) {
      expect(parseClientMessage(json({ type: 'collect', slot }))).toBeNull();
    }
  });

  it('parses place: integer cell, a buildable kind, a well-formed reqId (plan 012 B.4, B.7)', () => {
    const msg = { type: 'place', cx: -4, cz: 1, kind: 'oxygen', reqId: 'aB3dE6gH9jK2' };
    expect(parseClientMessage(json({ ...msg, extra: 1 }))).toEqual(msg);
    // A cell off the table still parses; the server's verdict turns it away as invalid.
    expect(parseClientMessage(json({ ...msg, cx: 50, cz: -50 }))).toEqual({ ...msg, cx: 50, cz: -50 });
    for (const bad of [
      { cx: 1.5 },
      { cz: '1' },
      { cx: null },
      { cx: undefined },
      { kind: 'generator' },
      { kind: 'habitat' },
      { kind: undefined },
      { reqId: '' },
      { reqId: 'x'.repeat(17) },
      { reqId: 'a-b' },
      { reqId: 5 },
    ]) {
      expect(parseClientMessage(json({ ...msg, ...bad }))).toBeNull();
    }
  });

  it('parses demolish with a well-formed id', () => {
    const id = '3f2b8c1e-7d4a-4b9e-9c1f-2a6d8e0b5c7f';
    expect(parseClientMessage(json({ type: 'demolish', id, extra: 1 }))).toEqual({ type: 'demolish', id });
    for (const bad of ['', 'a b', 'x'.repeat(65), 7, null, undefined]) {
      expect(parseClientMessage(json({ type: 'demolish', id: bad }))).toBeNull();
    }
  });

  it(`ignores a place over ${MAX_CLIENT_MESSAGE_BYTES} bytes`, () => {
    const msg = { type: 'place', cx: 0, cz: 4, kind: 'comms', reqId: 'r1', pad: 'x'.repeat(MAX_CLIENT_MESSAGE_BYTES) };
    expect(parseClientMessage(json(msg))).toBeNull();
  });

  it(`ignores a collect over ${MAX_CLIENT_MESSAGE_BYTES} bytes`, () => {
    expect(
      parseClientMessage(json({ type: 'collect', slot: 1, pad: 'x'.repeat(MAX_CLIENT_MESSAGE_BYTES) })),
    ).toBeNull();
  });

  it('ignores malformed, unknown, and binary messages', () => {
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage('null')).toBeNull();
    expect(parseClientMessage('"repair"')).toBeNull();
    expect(parseClientMessage('{"type":"other","faultId":"f1"}')).toBeNull();
    expect(parseClientMessage('{"type":"repair"}')).toBeNull();
    expect(parseClientMessage('{"type":"hold","faultId":1}')).toBeNull();
    expect(parseClientMessage('{"type":"release","faultId":""}')).toBeNull();
    expect(parseClientMessage('ping')).toBeNull();
    expect(parseClientMessage(new ArrayBuffer(8))).toBeNull();
  });

  it(`ignores messages over ${MAX_CLIENT_MESSAGE_BYTES} bytes, counting UTF-8 bytes`, () => {
    const wrap = (id: string) => `{"type":"repair","faultId":"${id}"}`;
    const overhead = wrap('').length;

    const fits = wrap('a'.repeat(MAX_CLIENT_MESSAGE_BYTES - overhead));
    expect(new TextEncoder().encode(fits).byteLength).toBe(MAX_CLIENT_MESSAGE_BYTES);
    expect(parseClientMessage(fits)).not.toBeNull();

    expect(parseClientMessage(wrap('a'.repeat(MAX_CLIENT_MESSAGE_BYTES - overhead + 1)))).toBeNull();

    const multibyte = wrap('가'.repeat(80));
    expect(multibyte.length).toBeLessThanOrEqual(MAX_CLIENT_MESSAGE_BYTES);
    expect(parseClientMessage(multibyte)).toBeNull();
  });
});
