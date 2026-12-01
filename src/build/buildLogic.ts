/**
 * Base expansion comparison (issue #150): pure rules for placing and tearing down modules on a
 * snapped grid. Placement lives in browser memory only; the server knows nothing of it. The three
 * `?build=a|b|c` variants share these rules, so the production implementation can reuse them.
 */
import { PART_SPOTS, PARTS_CAP } from '../../shared/parts';
import { MODULE_IDS } from '../../shared/protocol';
import { LAYOUT, MODEL_BOUNDS } from '../scene/layout';
import { PANELS } from '../scene/panels';
import { PROP_KEEP_OUT } from '../scene/scatter';

/** Edge of one grid cell (world units): the panel field's spacing. */
export const CELL = 3;
/** Cells whose centre lies in this ring around the generator may be built on. */
export const BUILD_INNER = 11;
export const BUILD_OUTER = 14.5;
/** Footprint radius of a placed module and the free gap kept to anything else. */
export const PLACED_RADIUS = 1.4;
const GAP = 0.3;
/** Most modules a player can add (draw-call budget). */
export const MAX_PLACED = 10;

/** Module types the player can build: existing small models, no new assets. */
export const BUILDABLE = ['oxygen', 'comms'] as const;
export type BuildableId = (typeof BUILDABLE)[number];

export interface Cell {
  cx: number;
  cz: number;
}

export interface Placed extends Cell {
  uid: number;
  type: BuildableId;
}

export interface BuildState {
  placed: readonly Placed[];
  /** Local change of the store count on top of the server's (placing -1, tearing down +1, within 0..cap). */
  delta: number;
  nextUid: number;
}

export const EMPTY_BUILD: BuildState = { placed: [], delta: 0, nextUid: 1 };

/** The cell a ground point (x, z) falls in. */
export function snapToCell(x: number, z: number): Cell {
  return { cx: Math.round(x / CELL) + 0, cz: Math.round(z / CELL) + 0 /* +0 turns -0 into 0 */ };
}

export function cellCenter(c: Cell): { x: number; z: number } {
  return { x: c.cx * CELL, z: c.cz * CELL };
}

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** The base's own modules as circles: footprint of the model at its scale. */
const MODULE_CIRCLES = MODULE_IDS.map((id) => ({
  x: LAYOUT[id].x,
  z: LAYOUT[id].z,
  r: Math.max(MODEL_BOUNDS[id].halfX, MODEL_BOUNDS[id].halfZ) * LAYOUT[id].scale,
}));

/** Static reason a cell cannot be built on, whatever else stands (null when free). */
export function staticBlock(c: Cell): 'outside' | 'blocked' | null {
  const p = cellCenter(c);
  const r = Math.hypot(p.x, p.z);
  if (r < BUILD_INNER || r > BUILD_OUTER) return 'outside';
  for (const m of MODULE_CIRCLES) if (dist(p, m) < m.r + PLACED_RADIUS + GAP) return 'blocked';
  for (const q of PANELS) if (dist(p, q) < q.r + PLACED_RADIUS + GAP) return 'blocked';
  for (const s of PART_SPOTS) if (dist(p, { x: s[0], z: s[1] }) < PLACED_RADIUS + 0.4) return 'blocked';
  for (const k of PROP_KEEP_OUT) if (dist(p, k) < k.r + PLACED_RADIUS) return 'blocked';
  return null;
}

/** Every cell that is ever buildable (grid shown while building). */
export const BUILDABLE_CELLS: readonly Cell[] = (() => {
  const out: Cell[] = [];
  const n = Math.ceil(BUILD_OUTER / CELL);
  for (let cx = -n; cx <= n; cx++) for (let cz = -n; cz <= n; cz++) if (!staticBlock({ cx, cz })) out.push({ cx, cz });
  return out;
})();

/** The server's count with the local change on it, kept in 0..cap. */
export function effectiveParts(server: number, delta: number): number {
  return Math.min(PARTS_CAP, Math.max(0, server + delta));
}

export type PlaceVerdict = 'ok' | 'no-parts' | 'outside' | 'blocked' | 'occupied' | 'full';

/** Whether `type` may be built on `c`. Order: the place first, then the count, so a red ghost says where it is wrong. */
export function placeVerdict(state: BuildState, serverParts: number, c: Cell): PlaceVerdict {
  const s = staticBlock(c);
  if (s) return s;
  const p = cellCenter(c);
  for (const o of state.placed) if (dist(p, cellCenter(o)) < PLACED_RADIUS * 2 + GAP - 0.01) return 'occupied';
  if (state.placed.length >= MAX_PLACED) return 'full';
  if (effectiveParts(serverParts, state.delta) < 1) return 'no-parts';
  return 'ok';
}

/** Builds `type` on `c` (one part spent), or null when the verdict is not ok. */
export function place(state: BuildState, serverParts: number, type: BuildableId, c: Cell): BuildState | null {
  if (placeVerdict(state, serverParts, c) !== 'ok') return null;
  return {
    placed: [...state.placed, { uid: state.nextUid, type, cx: c.cx, cz: c.cz }],
    delta: state.delta - 1,
    nextUid: state.nextUid + 1,
  };
}

/**
 * Only modules the player built come down. The base's own ones are the server's, and the generator
 * above all must stay: a power cut has to remain repairable (decision on #150).
 */
export function canRemove(target: { kind: 'placed' } | { kind: 'base'; id: string }): boolean {
  return target.kind === 'placed';
}

/** Tears down a placed module and refunds one part, within the cap. Null when it is not there. */
export function remove(state: BuildState, serverParts: number, uid: number): BuildState | null {
  if (!state.placed.some((p) => p.uid === uid)) return null;
  const headroom = PARTS_CAP - effectiveParts(serverParts, state.delta);
  return {
    ...state,
    placed: state.placed.filter((p) => p.uid !== uid),
    delta: state.delta + Math.min(1, Math.max(0, headroom)),
  };
}

/** `?build=a|b|c` of a query string, or null. */
export function parseBuildVariant(search: string): 'a' | 'b' | 'c' | null {
  const v = new URLSearchParams(search).get('build');
  return v === 'a' || v === 'b' || v === 'c' ? v : null;
}

export const VERDICT_TEXT: Record<PlaceVerdict, string> = {
  ok: '',
  'no-parts': '부품이 없어요 — 조각을 주워요',
  outside: '여기엔 지을 수 없어요',
  blocked: '다른 것이 있어요',
  occupied: '이미 지은 곳이에요',
  full: '더는 지을 수 없어요',
};
