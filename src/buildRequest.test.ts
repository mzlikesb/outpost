import { describe, expect, it } from 'vitest';
import { isReqId, type PlacedModule } from '../shared/build';
import { PARTS_CAP } from '../shared/parts';
import type { ServerMessage, SnapshotMessage } from '../shared/protocol';
import {
  BUILD_WAIT_MS,
  DEMOLISH_HOLD_MS,
  builtAgoText,
  demolishClosesPanel,
  demolishLabel,
  demolishOutcomeText,
  demolishProgress,
  idleDemolish,
  newReqId,
  placeOutcomeText,
  reduceDemolish,
  reducePlace,
  startPlace,
  waitRemaining,
  type DemolishUi,
  type PlaceWait,
} from './buildRequest';

const CELL = { cx: 0, cz: 4 };
const mod = (id: string, reqId: string): PlacedModule => ({ id, kind: 'comms', cx: 0, cz: 4, placedAt: 1, reqId });

function snap(placed: PlacedModule[]): SnapshotMessage {
  return {
    type: 'snapshot',
    protocol: 4,
    version: 9,
    faults: [],
    repairs: 0,
    uptimeStartedAt: 0,
    longestUptimeMs: 0,
    blackout: null,
    blackouts: [],
    lastRepair: null,
    presence: 1,
    instanceId: 'i',
    serverNow: 1,
    parts: 2,
    lastPartSlot: -1,
    placed,
  };
}
const placedMsg = (module: PlacedModule, mine: boolean): ServerMessage => ({
  type: 'placed',
  version: 10,
  module,
  parts: 1,
  mine,
  serverNow: 1,
});
const demolishedMsg = (id: string, mine: boolean): ServerMessage => ({
  type: 'demolished',
  version: 10,
  id,
  parts: 3,
  refunded: 1,
  mine,
  serverNow: 1,
});
const rejected = (r: { reqId?: string; id?: string }, reason: string): ServerMessage =>
  ({ type: 'buildRejected', reqId: r.reqId ?? null, id: r.id ?? null, reason }) as ServerMessage;

describe('newReqId (R7)', () => {
  it('12-16 characters the server accepts', () => {
    for (let i = 0; i < 200; i++) {
      const id = newReqId();
      expect(id.length).toBeGreaterThanOrEqual(12);
      expect(id.length).toBeLessThanOrEqual(16);
      expect(isReqId(id)).toBe(true);
    }
  });

  it('comes from crypto.getRandomValues-style bytes: the same bytes give the same id, other bytes another', () => {
    const fill = (b: number) => (a: Uint8Array) => a.fill(b);
    expect(newReqId(fill(7))).toBe(newReqId(fill(7)));
    expect(newReqId(fill(7))).not.toBe(newReqId(fill(8)));
    // Every byte value maps into the alphabet.
    expect(isReqId(newReqId(fill(255)))).toBe(true);
    expect(isReqId(newReqId(fill(0)))).toBe(true);
  });

  it('two ids in a row differ', () => {
    expect(newReqId()).not.toBe(newReqId());
  });
});

describe('place wait (C.5, R5)', () => {
  const start = (now = 0): PlaceWait => startPlace('r1', 'comms', CELL, now);

  it('starts running from the send', () => {
    const w = start(100);
    expect(w).toMatchObject({ reqId: 'r1', kind: 'comms', cell: CELL });
    expect(waitRemaining(w.wait, 100)).toBe(BUILD_WAIT_MS);
    expect(waitRemaining(w.wait, 1100)).toBe(BUILD_WAIT_MS - 1000);
  });

  it('3 s boundary: one ms short keeps waiting (same object), at 3 s it is a retry', () => {
    const w = start(0);
    const early = reducePlace(w, { type: 'tick', now: BUILD_WAIT_MS - 1 });
    expect(early).toEqual({ wait: w, outcome: null });
    expect(early.wait).toBe(w);
    expect(reducePlace(w, { type: 'tick', now: BUILD_WAIT_MS })).toEqual({ wait: null, outcome: { type: 'retry' } });
  });

  it('my placed (by reqId) builds it; someone else’s placed does not touch the wait', () => {
    const w = start();
    expect(reducePlace(w, { type: 'message', msg: placedMsg(mod('m1', 'r1'), true) })).toEqual({
      wait: null,
      outcome: { type: 'built' },
    });
    const other = reducePlace(w, { type: 'message', msg: placedMsg(mod('m2', 'zz'), false) });
    expect(other.wait).toBe(w);
    expect(other.outcome).toBeNull();
  });

  it('a buildRejected of my reqId ends it with the reason; another reqId or a demolish answer does not', () => {
    const w = start();
    expect(reducePlace(w, { type: 'message', msg: rejected({ reqId: 'r1' }, 'occupied') })).toEqual({
      wait: null,
      outcome: { type: 'rejected', reason: 'occupied' },
    });
    expect(reducePlace(w, { type: 'message', msg: rejected({ reqId: 'r2' }, 'occupied') }).wait).toBe(w);
    expect(reducePlace(w, { type: 'message', msg: rejected({ id: 'm1' }, 'gone') }).wait).toBe(w);
  });

  it('the socket dropping stops the clock: no amount of time times it out', () => {
    let w = start(0);
    w = reducePlace(w, { type: 'link', open: false, now: 1000 }).wait!;
    expect(waitRemaining(w.wait, 1000)).toBeNull();
    expect(reducePlace(w, { type: 'tick', now: 60_000 })).toEqual({ wait: w, outcome: null });
    // Back open: still stopped, the reconnect snapshot decides.
    w = reducePlace(w, { type: 'link', open: true, now: 2000 }).wait!;
    expect(reducePlace(w, { type: 'tick', now: 60_000 }).outcome).toBeNull();
  });

  it('the reconnect snapshot decides: my reqId in it is built, missing is a retry (nothing is resent)', () => {
    const w = reducePlace(start(0), { type: 'link', open: false, now: 500 }).wait;
    expect(reducePlace(w, { type: 'message', msg: snap([mod('m1', 'r1')]) })).toEqual({
      wait: null,
      outcome: { type: 'built' },
    });
    expect(reducePlace(w, { type: 'message', msg: snap([mod('m9', 'other')]) })).toEqual({
      wait: null,
      outcome: { type: 'retry' },
    });
  });

  it('incompatible releases the wait and the locks without a word (R5)', () => {
    expect(reducePlace(start(), { type: 'incompatible' })).toEqual({ wait: null, outcome: { type: 'dropped' } });
  });

  it('no wait: every event is a no-op', () => {
    expect(reducePlace(null, { type: 'message', msg: placedMsg(mod('m1', 'r1'), true) })).toEqual({
      wait: null,
      outcome: null,
    });
    expect(reducePlace(null, { type: 'tick', now: 99_999 })).toEqual({ wait: null, outcome: null });
  });
});

describe('placeOutcomeText (C.5, R5)', () => {
  it('built: a toast only once building is closed', () => {
    expect(placeOutcomeText({ type: 'built' }, 'comms', false)).toBe('통신탑을 지었어요');
    expect(placeOutcomeText({ type: 'built' }, 'oxygen', false)).toBe('산소 탱크를 지었어요');
    expect(placeOutcomeText({ type: 'built' }, 'comms', true)).toBeNull();
  });

  it('rejections by reason; invalid (building off, a rollback) reads as "not now", not as a fault', () => {
    expect(placeOutcomeText({ type: 'rejected', reason: 'invalid' }, 'comms', true)).toBe('지금은 지을 수 없어요');
    expect(placeOutcomeText({ type: 'rejected', reason: 'occupied' }, 'comms', true)).toBe('이미 지은 곳이에요');
    expect(placeOutcomeText({ type: 'rejected', reason: 'full' }, 'comms', false)).toBe('더 지을 자리가 없어요');
    expect(placeOutcomeText({ type: 'rejected', reason: 'blackout' }, 'comms', true)).toBe('정전 중엔 발전기부터');
    expect(placeOutcomeText({ type: 'rejected', reason: 'noParts' }, 'comms', true)).toBe('부품을 먼저 주워요');
  });

  it('retry asks again; dropped says nothing (the update banner does)', () => {
    expect(placeOutcomeText({ type: 'retry' }, 'comms', true)).toBe('다시 해 주세요');
    expect(placeOutcomeText({ type: 'retry' }, 'comms', false)).toBe('다시 해 주세요');
    expect(placeOutcomeText({ type: 'dropped' }, 'comms', true)).toBeNull();
  });
});

describe('demolish hold and wait (C.6)', () => {
  const holding: DemolishUi = { kind: 'holding', id: 'm1', startedAt: 0 };
  const pendingAt = (now: number) => reduceDemolish(holding, { type: 'tick', now: DEMOLISH_HOLD_MS + now }).ui;

  it('press starts a hold only when allowed (socket open, compatible)', () => {
    expect(reduceDemolish(idleDemolish, { type: 'press', id: 'm1', now: 0, allowed: true }).ui).toEqual(holding);
    expect(reduceDemolish(idleDemolish, { type: 'press', id: 'm1', now: 0, allowed: false }).ui).toBe(idleDemolish);
  });

  it('1 s boundary: one ms short keeps holding, at 1 s it sends demolish once and waits', () => {
    const short = reduceDemolish(holding, { type: 'tick', now: DEMOLISH_HOLD_MS - 1 });
    expect(short).toEqual({ ui: holding, send: null, outcome: null });
    const r = reduceDemolish(holding, { type: 'tick', now: DEMOLISH_HOLD_MS });
    expect(r.send).toEqual({ type: 'demolish', id: 'm1' });
    expect(r.ui.kind).toBe('pending');
    // A later tick while waiting sends nothing more.
    expect(reduceDemolish(r.ui, { type: 'tick', now: DEMOLISH_HOLD_MS + 10 }).send).toBeNull();
  });

  it('letting go or cancelling before 1 s sends nothing', () => {
    expect(reduceDemolish(holding, { type: 'release', now: 500 })).toEqual({
      ui: idleDemolish,
      send: null,
      outcome: null,
    });
    expect(reduceDemolish(holding, { type: 'cancel', now: 500 }).ui).toEqual(idleDemolish);
  });

  it('my demolished: done (the panel closes)', () => {
    expect(reduceDemolish(pendingAt(0), { type: 'message', msg: demolishedMsg('m1', true) })).toEqual({
      ui: idleDemolish,
      send: null,
      outcome: 'done',
    });
  });

  it('someone else demolishing it while I hold: gone, no demolish is sent', () => {
    expect(reduceDemolish(holding, { type: 'message', msg: demolishedMsg('m1', false) })).toEqual({
      ui: idleDemolish,
      send: null,
      outcome: 'gone',
    });
    expect(reduceDemolish(holding, { type: 'message', msg: demolishedMsg('m2', false) }).ui).toBe(holding);
  });

  it('buildRejected gone: gone; invalid (building off): the button comes back without a word', () => {
    expect(reduceDemolish(pendingAt(0), { type: 'message', msg: rejected({ id: 'm1' }, 'gone') }).outcome).toBe('gone');
    const inv = reduceDemolish(pendingAt(0), { type: 'message', msg: rejected({ id: 'm1' }, 'invalid') });
    expect(inv).toEqual({ ui: idleDemolish, send: null, outcome: 'restore' });
    // A place answer is not about this module.
    expect(reduceDemolish(pendingAt(0), { type: 'message', msg: rejected({ reqId: 'm1' }, 'occupied') }).outcome).toBe(
      null,
    );
  });

  it('3 s boundary of the wait: one ms short keeps waiting, at 3 s the button comes back (retry)', () => {
    const p = pendingAt(0);
    const sent = DEMOLISH_HOLD_MS;
    expect(reduceDemolish(p, { type: 'tick', now: sent + BUILD_WAIT_MS - 1 }).outcome).toBeNull();
    expect(reduceDemolish(p, { type: 'tick', now: sent + BUILD_WAIT_MS })).toEqual({
      ui: idleDemolish,
      send: null,
      outcome: 'retry',
    });
  });

  it('the socket dropping: a hold just ends; a wait stops its clock and the snapshot decides', () => {
    expect(reduceDemolish(holding, { type: 'link', open: false, now: 300 })).toEqual({
      ui: idleDemolish,
      send: null,
      outcome: null,
    });
    let p = pendingAt(0);
    p = reduceDemolish(p, { type: 'link', open: false, now: DEMOLISH_HOLD_MS + 100 }).ui;
    expect(reduceDemolish(p, { type: 'tick', now: 60_000 }).outcome).toBeNull();
    p = reduceDemolish(p, { type: 'link', open: true, now: 50_000 }).ui;
    expect(reduceDemolish(p, { type: 'tick', now: 60_000 }).outcome).toBeNull();
    expect(reduceDemolish(p, { type: 'message', msg: snap([]) }).outcome).toBe('done');
    expect(reduceDemolish(p, { type: 'message', msg: snap([mod('m1', 'r1')]) }).outcome).toBe('restore');
  });

  it('incompatible: back to idle without a word', () => {
    expect(reduceDemolish(pendingAt(0), { type: 'incompatible' })).toEqual({
      ui: idleDemolish,
      send: null,
      outcome: null,
    });
  });

  it('progress: 0 idle, the hold fraction, 1 while waiting', () => {
    expect(demolishProgress(idleDemolish, 0)).toBe(0);
    expect(demolishProgress(holding, DEMOLISH_HOLD_MS / 2)).toBeCloseTo(0.5);
    expect(demolishProgress(holding, DEMOLISH_HOLD_MS * 3)).toBe(1);
    expect(demolishProgress(pendingAt(0), 0)).toBe(1);
  });
});

describe('demolish words (C.6)', () => {
  it('button: refund, full store, waiting', () => {
    expect(demolishLabel(idleDemolish, 0)).toBe('꾹 눌러 철거 (1초 · 부품 +1)');
    expect(demolishLabel(idleDemolish, PARTS_CAP - 1)).toBe('꾹 눌러 철거 (1초 · 부품 +1)');
    expect(demolishLabel(idleDemolish, PARTS_CAP)).toBe('꾹 눌러 철거 (창고 가득 · 환급 없음)');
    expect(demolishLabel({ kind: 'pending', id: 'm1', wait: { elapsed: 0, since: 0 } }, 1)).toBe('철거 중…');
  });

  it('outcome lines and which outcomes close the panel', () => {
    expect(demolishOutcomeText('gone')).toBe('누군가 먼저 철거했어요');
    expect(demolishOutcomeText('retry')).toBe('다시 눌러 주세요');
    expect(demolishOutcomeText('done')).toBeNull();
    expect(demolishOutcomeText('restore')).toBeNull();
    expect(demolishClosesPanel('done')).toBe(true);
    expect(demolishClosesPanel('gone')).toBe(true);
    expect(demolishClosesPanel('retry')).toBe(false);
    expect(demolishClosesPanel('restore')).toBe(false);
  });

  it('built-ago line in server time', () => {
    expect(builtAgoText(1000, 3000)).toBe('방금 지어짐');
    expect(builtAgoText(0, 3 * 3600_000 + 5)).toBe('3시간 전에 지어짐');
    expect(builtAgoText(0, 12 * 60_000)).toBe('12분 전에 지어짐');
  });
});
