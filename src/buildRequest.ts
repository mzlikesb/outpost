/**
 * Waiting for the server's answer to a `place` or a `demolish`, and the demolish hold (plan 012 C.5,
 * C.6, tasks R5, R7). Pure: `store.ts` keeps the state, feeds the events and sends what comes out.
 * Nothing here is ever sent twice: a lost request is asked again by the player, never by the code.
 */
import type { BuildKind, BuildRejectReason, Cell } from '../shared/build';
import { PARTS_CAP } from '../shared/parts';
import type { ClientMessage, ServerMessage } from '../shared/protocol';
import { moduleName, withObjectParticle } from './modules';
import { verdictText } from './ui/build';
import { agoText } from './ui/view';

/** How long a request waits for its answer while the socket is open (ms). */
export const BUILD_WAIT_MS = 3000;
/** How long the demolish button is held (ms). */
export const DEMOLISH_HOLD_MS = 1000;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** A fresh 16-character request id (`[A-Za-z0-9]`), from `crypto.getRandomValues` unless `fill` is given. */
export function newReqId(
  fill: (a: Uint8Array) => void = (a) => void crypto.getRandomValues(a as Uint8Array<ArrayBuffer>),
): string {
  const bytes = new Uint8Array(16);
  fill(bytes);
  let id = '';
  for (const b of bytes) id += ALPHABET[b % ALPHABET.length];
  return id;
}

/** A clock that runs only while `since` is set (the socket is open). `elapsed` is what ran before. */
export interface Wait {
  elapsed: number;
  since: number | null;
}

/** Milliseconds left, or null while the clock is stopped. */
export function waitRemaining(wait: Wait, now: number): number | null {
  return wait.since === null ? null : BUILD_WAIT_MS - (wait.elapsed + now - wait.since);
}

/** A dropped socket stops the clock; it does not start again on reconnect, the next snapshot decides. */
function stopWait(wait: Wait, now: number): Wait {
  return wait.since === null ? wait : { elapsed: wait.elapsed + (now - wait.since), since: null };
}

function expired(wait: Wait, now: number): boolean {
  const left = waitRemaining(wait, now);
  return left !== null && left <= 0;
}

export type WaitEvent =
  | { type: 'tick'; now: number }
  | { type: 'link'; open: boolean; now: number }
  | { type: 'message'; msg: ServerMessage }
  | { type: 'incompatible' };

export interface PlaceWait {
  reqId: string;
  kind: BuildKind;
  cell: Cell;
  wait: Wait;
}

export type PlaceOutcome =
  { type: 'built' } | { type: 'rejected'; reason: BuildRejectReason } | { type: 'retry' } | { type: 'dropped' };

export function startPlace(reqId: string, kind: BuildKind, cell: Cell, now: number): PlaceWait {
  return { reqId, kind, cell, wait: { elapsed: 0, since: now } };
}

/** Advances a place wait; `wait` is the same object when nothing changed. */
export function reducePlace(
  place: PlaceWait | null,
  event: WaitEvent,
): { wait: PlaceWait | null; outcome: PlaceOutcome | null } {
  if (!place) return { wait: null, outcome: null };
  const keep = { wait: place, outcome: null };
  switch (event.type) {
    case 'tick':
      return expired(place.wait, event.now) ? { wait: null, outcome: { type: 'retry' } } : keep;
    case 'link': {
      if (event.open) return keep;
      const wait = stopWait(place.wait, event.now);
      return wait === place.wait ? keep : { wait: { ...place, wait }, outcome: null };
    }
    case 'incompatible':
      return { wait: null, outcome: { type: 'dropped' } };
    case 'message': {
      const msg = event.msg;
      if (msg.type === 'placed' && msg.module.reqId === place.reqId) return { wait: null, outcome: { type: 'built' } };
      if (msg.type === 'buildRejected' && msg.reqId === place.reqId) {
        return { wait: null, outcome: { type: 'rejected', reason: msg.reason } };
      }
      if (msg.type === 'snapshot') {
        const built = msg.placed.some((p) => p.reqId === place.reqId);
        return { wait: null, outcome: built ? { type: 'built' } : { type: 'retry' } };
      }
      return keep;
    }
  }
}

/** The line for a place answer; null says nothing (`buildOpen`: the ghost's own landing says it). */
export function placeOutcomeText(outcome: PlaceOutcome, kind: BuildKind, buildOpen: boolean): string | null {
  switch (outcome.type) {
    case 'built':
      return buildOpen ? null : `${withObjectParticle(moduleName(kind))} 지었어요`;
    case 'rejected':
      if (outcome.reason === 'invalid' || outcome.reason === 'gone') return '지금은 지을 수 없어요';
      return verdictText(outcome.reason);
    case 'retry':
      return '다시 해 주세요';
    case 'dropped':
      return null;
  }
}

/**
 * The one place request and the one demolish whose wait ran out (#175). The server may still have
 * done them: an answer with the same id that comes late is told as if it had come in time.
 */
export interface Lapsed {
  place: { reqId: string; kind: BuildKind; cell: Cell } | null;
  demolishId: string | null;
}

export const noLapsed: Lapsed = { place: null, demolishId: null };

/** A newer lapse replaces the older one (only one is kept). */
export function lapsePlace(lapsed: Lapsed, place: PlaceWait): Lapsed {
  return { ...lapsed, place: { reqId: place.reqId, kind: place.kind, cell: place.cell } };
}

export function lapseDemolish(lapsed: Lapsed, id: string): Lapsed {
  return { ...lapsed, demolishId: id };
}

export interface LateAnswer {
  lapsed: Lapsed;
  /** A late `placed(mine)` for the lapsed request: the kind that was built. */
  built: BuildKind | null;
  /** The cell of that lapsed request (the ghost it came from). */
  builtCell: Cell | null;
  /** A late `demolished(mine)` for the lapsed id. */
  demolished: boolean;
}

/** Matches a message against what lapsed. A snapshot is the truth and forgets it; a match is used once. */
export function lateAnswer(lapsed: Lapsed, msg: ServerMessage): LateAnswer {
  const none = { lapsed, built: null, builtCell: null, demolished: false };
  if (msg.type === 'snapshot') return lapsed === noLapsed ? none : { ...none, lapsed: noLapsed };
  if (msg.type === 'placed' && msg.mine && lapsed.place && msg.module.reqId === lapsed.place.reqId) {
    return {
      lapsed: { ...lapsed, place: null },
      built: lapsed.place.kind,
      builtCell: lapsed.place.cell,
      demolished: false,
    };
  }
  if (msg.type === 'demolished' && msg.mine && lapsed.demolishId !== null && msg.id === lapsed.demolishId) {
    return { lapsed: { ...lapsed, demolishId: null }, built: null, builtCell: null, demolished: true };
  }
  return none;
}

export type DemolishUi =
  { kind: 'idle' } | { kind: 'holding'; id: string; startedAt: number } | { kind: 'pending'; id: string; wait: Wait };

export const idleDemolish: DemolishUi = { kind: 'idle' };

export type DemolishOutcome = 'done' | 'gone' | 'restore' | 'retry';

export type DemolishEvent =
  | { type: 'press'; id: string; now: number; allowed: boolean }
  | { type: 'release'; now: number }
  | { type: 'cancel'; now: number }
  | WaitEvent;

/** Advances the demolish hold and wait; `send` is the one `demolish` a finished hold puts on the wire. */
export function reduceDemolish(
  ui: DemolishUi,
  event: DemolishEvent,
): { ui: DemolishUi; send: ClientMessage | null; outcome: DemolishOutcome | null } {
  const out = (next: DemolishUi, outcome: DemolishOutcome | null = null) => ({ ui: next, send: null, outcome });
  switch (event.type) {
    case 'press':
      return ui.kind === 'idle' && event.allowed
        ? out({ kind: 'holding', id: event.id, startedAt: event.now })
        : out(ui);
    case 'release':
    case 'cancel':
      return out(ui.kind === 'holding' ? idleDemolish : ui);
    case 'incompatible':
      return out(idleDemolish);
    case 'link':
      if (event.open || ui.kind === 'idle') return out(ui);
      if (ui.kind === 'holding') return out(idleDemolish);
      return out(ui.wait.since === null ? ui : { ...ui, wait: stopWait(ui.wait, event.now) });
    case 'tick':
      if (ui.kind === 'holding' && event.now - ui.startedAt >= DEMOLISH_HOLD_MS) {
        const pending: DemolishUi = { kind: 'pending', id: ui.id, wait: { elapsed: 0, since: event.now } };
        return { ui: pending, send: { type: 'demolish', id: ui.id }, outcome: null };
      }
      if (ui.kind === 'pending' && expired(ui.wait, event.now)) return out(idleDemolish, 'retry');
      return out(ui);
    case 'message': {
      if (ui.kind === 'idle') return out(ui);
      const msg = event.msg;
      if (msg.type === 'demolished' && msg.id === ui.id) return out(idleDemolish, msg.mine ? 'done' : 'gone');
      if (ui.kind !== 'pending') return out(ui);
      if (msg.type === 'buildRejected' && msg.id === ui.id) {
        return out(idleDemolish, msg.reason === 'gone' ? 'gone' : 'restore');
      }
      if (msg.type === 'snapshot')
        return out(idleDemolish, msg.placed.some((p) => p.id === ui.id) ? 'restore' : 'done');
      return out(ui);
    }
  }
}

/** The fill of the demolish button: the hold's fraction, full while waiting. */
export function demolishProgress(ui: DemolishUi, now: number): number {
  if (ui.kind === 'idle') return 0;
  if (ui.kind === 'pending') return 1;
  return Math.min(1, Math.max(0, (now - ui.startedAt) / DEMOLISH_HOLD_MS));
}

/** The button's words (C.6): the refund, a full store, or waiting. */
export function demolishLabel(ui: DemolishUi, parts: number): string {
  if (ui.kind === 'pending') return '철거 중…';
  return parts >= PARTS_CAP ? '꾹 눌러 철거 (창고 가득 · 환급 없음)' : '꾹 눌러 철거 (1초 · 부품 +1)';
}

export function demolishOutcomeText(outcome: DemolishOutcome): string | null {
  if (outcome === 'gone') return '누군가 먼저 철거했어요';
  return outcome === 'retry' ? '다시 눌러 주세요' : null;
}

/** The line for a demolish whose answer came after the wait ran out. */
export const LATE_DEMOLISH_TEXT = '철거했어요';

/** The panel closes once the module is torn down (by me or by someone else). */
export function demolishClosesPanel(outcome: DemolishOutcome): boolean {
  return outcome === 'done' || outcome === 'gone';
}

/** `방금 지어짐` / `3시간 전에 지어짐`, in server time. */
export function builtAgoText(placedAt: number, serverNow: number): string {
  const ago = agoText(serverNow - placedAt);
  return ago === '방금' ? '방금 지어짐' : `${ago}에 지어짐`;
}
