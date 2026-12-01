import { describe, expect, it } from 'vitest';
import { PART_SPOTS } from './parts';
import {
  BUILDABLE_CELLS,
  BUILDABLE_KINDS,
  BUILD_INNER,
  BUILD_OUTER,
  CELL,
  CONFLICT_DISTANCE,
  MAX_PLACED,
  PART_CLEARANCE,
  PART_TAP_HALF,
  PLACED_TAP_HALF,
  cellCenter,
  conflicts,
  freeCells,
  isBuildKind,
  isBuildableCell,
  isPlacedId,
  isReqId,
  parsePlacedModule,
  placeVerdict,
  sanitizePlaced,
  snapToCell,
  type Cell,
  type PlacedModule,
} from './build';

const key = (c: Cell) => `${c.cx},${c.cz}`;
const at = (i: number) => BUILDABLE_CELLS[i]!;

function mod(cell: Cell, overrides: Partial<PlacedModule> = {}): PlacedModule {
  return {
    id: `m-${cell.cx}_${cell.cz}`,
    kind: 'oxygen',
    cx: cell.cx,
    cz: cell.cz,
    placedAt: 1000,
    reqId: 'r1',
    ...overrides,
  };
}

/** Conflict graph of the table as bit masks (16 cells → one int each). */
function adjacency(): number[] {
  return BUILDABLE_CELLS.map((a, i) =>
    BUILDABLE_CELLS.reduce((m, b, j) => (i !== j && conflicts(a, b) ? m | (1 << j) : m), 0),
  );
}

/** Sizes of every maximal non-overlapping set (no cell can be added). Exhaustive: 2^16 subsets. */
function maximalSetSizes(): number[] {
  const n = BUILDABLE_CELLS.length;
  expect(n).toBeLessThanOrEqual(20); // exhaustive search stays cheap
  const adj = adjacency();
  const all = (1 << n) - 1;
  const sizes: number[] = [];
  for (let s = 0; s <= all; s++) {
    let cover = s;
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      if (((s >> i) & 1) === 0) continue;
      if (adj[i]! & s) ok = false;
      cover |= adj[i]!;
    }
    if (ok && cover === all) sizes.push(s.toString(2).replace(/0/g, '').length);
  }
  return sizes;
}

describe('cells', () => {
  it('snaps to the nearest cell and back', () => {
    expect(snapToCell(4.4, -7.6)).toEqual({ cx: 1, cz: -3 });
    expect(cellCenter({ cx: 2, cz: -1 })).toEqual({ x: 2 * CELL, z: -CELL });
  });

  it('switches cell at the half-cell line, and never gives -0', () => {
    expect(snapToCell(CELL * 0.49, 0).cx).toBe(0);
    expect(snapToCell(CELL * 0.51, 0).cx).toBe(1);
    const c = snapToCell(-0.3, -0.3);
    expect(Object.is(c.cx, 0)).toBe(true);
    expect(Object.is(c.cz, 0)).toBe(true);
  });

  it('the table has 16 distinct cells, all in the ring', () => {
    expect(BUILDABLE_CELLS).toHaveLength(16);
    expect(new Set(BUILDABLE_CELLS.map(key)).size).toBe(16);
    for (const c of BUILDABLE_CELLS) {
      const p = cellCenter(c);
      const r = Math.hypot(p.x, p.z);
      expect(r).toBeGreaterThanOrEqual(BUILD_INNER);
      expect(r).toBeLessThanOrEqual(BUILD_OUTER);
    }
  });

  it('isBuildableCell: table cells only, integers only', () => {
    for (const c of BUILDABLE_CELLS) expect(isBuildableCell(c)).toBe(true);
    expect(isBuildableCell({ cx: 0, cz: 0 })).toBe(false);
    expect(isBuildableCell({ cx: 10, cz: 10 })).toBe(false);
    expect(isBuildableCell({ cx: 0.5 - 0.5 + 0.1, cz: 4 })).toBe(false);
    expect(isBuildableCell({ cx: Number.NaN, cz: 4 })).toBe(false);
  });
});

describe('conflicts (plan 012 A.3)', () => {
  it('side neighbours and the same cell overlap; diagonals do not', () => {
    expect(CONFLICT_DISTANCE).toBeCloseTo(3.1);
    expect(conflicts({ cx: 0, cz: 4 }, { cx: 0, cz: 4 })).toBe(true);
    expect(conflicts({ cx: 0, cz: 4 }, { cx: 1, cz: 4 })).toBe(true);
    expect(conflicts({ cx: -4, cz: 1 }, { cx: -4, cz: 2 })).toBe(true);
    expect(conflicts({ cx: 2, cz: 4 }, { cx: 3, cz: 3 })).toBe(false);
    expect(conflicts({ cx: 0, cz: 4 }, { cx: 2, cz: 4 })).toBe(false);
  });

  it('is symmetric', () => {
    for (const a of BUILDABLE_CELLS) for (const b of BUILDABLE_CELLS) expect(conflicts(a, b)).toBe(conflicts(b, a));
  });
});

describe('MAX_PLACED: no dead end below the cap (plan 012 A.5)', () => {
  it('the smallest maximal non-overlapping set is at least MAX_PLACED (exhaustive)', () => {
    const sizes = maximalSetSizes();
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(MAX_PLACED);
    // Recorded so a table change shows up here: 16 cells, worst dead end 9, best packing 11.
    expect(Math.min(...sizes)).toBe(9);
    expect(Math.max(...sizes)).toBe(11);
  });

  it('even overlapping entries cannot block every cell with fewer than MAX_PLACED (exhaustive)', () => {
    const n = BUILDABLE_CELLS.length;
    const adj = adjacency();
    const all = (1 << n) - 1;
    let smallest = n;
    for (let s = 0; s <= all; s++) {
      let cover = s;
      for (let i = 0; i < n; i++) if ((s >> i) & 1) cover |= adj[i]!;
      if (cover === all) smallest = Math.min(smallest, s.toString(2).replace(/0/g, '').length);
    }
    expect(smallest).toBeGreaterThanOrEqual(MAX_PLACED);
  });

  it('every reachable layout below the cap has a free cell (walk every build order)', () => {
    // Depth-first over every set of non-overlapping cells below MAX_PLACED: each must leave a free cell.
    const seen = new Set<number>();
    const adj = adjacency();
    const stack = [0];
    while (stack.length > 0) {
      const s = stack.pop()!;
      if (seen.has(s)) continue;
      seen.add(s);
      const placed = BUILDABLE_CELLS.filter((_, i) => (s >> i) & 1);
      const free = freeCells(placed);
      if (placed.length < MAX_PLACED) expect(free.length).toBeGreaterThan(0);
      if (placed.length >= MAX_PLACED) continue;
      for (const c of free) {
        const i = BUILDABLE_CELLS.indexOf(c);
        expect(adj[i]! & s).toBe(0);
        stack.push(s | (1 << i));
      }
    }
    expect(seen.size).toBeGreaterThan(1000);
  });
});

describe('part spots stay clear of placed tap boxes (plan 012 R8)', () => {
  it('on every cell, either kind: the ground gap between the two tap boxes is at least PART_CLEARANCE', () => {
    const bad: string[] = [];
    for (const c of BUILDABLE_CELLS) {
      const p = cellCenter(c);
      for (const kind of BUILDABLE_KINDS) {
        const h = PLACED_TAP_HALF[kind];
        for (const [sx, sz] of PART_SPOTS) {
          // Axis-aligned boxes: the gap is the larger of the two per-axis gaps.
          const gap = Math.max(Math.abs(p.x - sx) - h.x - PART_TAP_HALF, Math.abs(p.z - sz) - h.z - PART_TAP_HALF);
          if (gap < PART_CLEARANCE) bad.push(`${key(c)} ${kind} vs spot ${sx},${sz}: ${gap.toFixed(2)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('freeCells', () => {
  it('all cells when nothing stands; drops a placed cell and its side neighbours', () => {
    expect(freeCells([])).toEqual([...BUILDABLE_CELLS]);
    const free = freeCells([{ cx: 0, cz: 4 }]).map(key);
    expect(free).not.toContain('0,4');
    expect(free).not.toContain('-1,4');
    expect(free).not.toContain('1,4');
    expect(free).toContain('2,4');
    expect(free).toHaveLength(13);
  });
});

describe('placeVerdict (plan 012 A.6)', () => {
  const cell = { cx: 0, cz: 4 };

  it('ok on a free table cell with a part, no blackout, below the cap', () => {
    expect(placeVerdict([], 1, false, cell, 'oxygen')).toBe('ok');
    expect(placeVerdict([], 5, false, cell, 'comms')).toBe('ok');
  });

  it('invalid: a cell off the table, a non-integer cell or an unknown kind', () => {
    expect(placeVerdict([], 5, false, { cx: 0, cz: 0 }, 'oxygen')).toBe('invalid');
    expect(placeVerdict([], 5, false, { cx: 0.5, cz: 4 }, 'oxygen')).toBe('invalid');
    expect(placeVerdict([], 5, false, cell, 'generator')).toBe('invalid');
    expect(placeVerdict([], 5, false, cell, 'habitat')).toBe('invalid');
    expect(placeVerdict([], 5, false, cell, undefined)).toBe('invalid');
  });

  it('occupied: the same cell or a side neighbour', () => {
    expect(placeVerdict([cell], 5, false, cell, 'oxygen')).toBe('occupied');
    expect(placeVerdict([{ cx: 1, cz: 4 }], 5, false, cell, 'oxygen')).toBe('occupied');
    expect(placeVerdict([{ cx: 2, cz: 4 }], 5, false, cell, 'oxygen')).toBe('ok');
  });

  it('full at the cap: 8 stand → ok, 9 stand → full (boundary)', () => {
    // A maximal packing of 11 exists; take its first 8 and 9 cells and a cell free of both.
    const packing: Cell[] = [];
    for (const c of BUILDABLE_CELLS) if (!packing.some((p) => conflicts(p, c))) packing.push(c);
    const eight = packing.slice(0, MAX_PLACED - 1);
    const nine = packing.slice(0, MAX_PLACED);
    const target = freeCells(nine)[0];
    expect(target).toBeDefined();
    expect(placeVerdict(eight, 5, false, target!, 'oxygen')).toBe('ok');
    expect(placeVerdict(nine, 5, false, target!, 'oxygen')).toBe('full');
  });

  it('no free cell is left once every table cell is taken; a table target then reads occupied', () => {
    // Fewer than MAX_PLACED entries cannot cover the table (the exhaustive test above), so the
    // `full` defence for "no free cell" is only reachable through the count; this pins the rest.
    const crowded = BUILDABLE_CELLS.slice();
    expect(freeCells(crowded)).toEqual([]);
    expect(placeVerdict(crowded, 5, false, cell, 'oxygen')).toBe('occupied');
  });

  it('blackout after where and how many; noParts last', () => {
    expect(placeVerdict([], 5, true, cell, 'oxygen')).toBe('blackout');
    expect(placeVerdict([], 0, true, cell, 'oxygen')).toBe('blackout');
    expect(placeVerdict([], 0, false, cell, 'oxygen')).toBe('noParts');
    expect(placeVerdict([], 1, false, cell, 'oxygen')).toBe('ok');
  });

  it('order: invalid before occupied before full before blackout before noParts', () => {
    expect(placeVerdict([cell], 0, true, { cx: 0, cz: 0 }, 'oxygen')).toBe('invalid');
    expect(placeVerdict([cell], 0, true, cell, 'nope')).toBe('invalid');
    expect(placeVerdict([cell], 0, true, cell, 'oxygen')).toBe('occupied');
    const packing: Cell[] = [];
    for (const c of BUILDABLE_CELLS) if (!packing.some((p) => conflicts(p, c))) packing.push(c);
    const nine = packing.slice(0, MAX_PLACED);
    const target = freeCells(nine)[0]!;
    expect(placeVerdict(nine, 0, true, target, 'oxygen')).toBe('full');
  });
});

describe('ids', () => {
  it('isReqId: 1-16 of [A-Za-z0-9]', () => {
    expect(isReqId('a')).toBe(true);
    expect(isReqId('Ab3xYz09Ab3xYz09')).toBe(true); // 16
    expect(isReqId('Ab3xYz09Ab3xYz09A')).toBe(false); // 17
    expect(isReqId('')).toBe(false);
    expect(isReqId('ab-c')).toBe(false);
    expect(isReqId('ab c')).toBe(false);
    expect(isReqId('한')).toBe(false);
    expect(isReqId(12)).toBe(false);
    expect(isReqId(null)).toBe(false);
  });

  it('isPlacedId: 1-64 of [A-Za-z0-9-], a UUID fits', () => {
    expect(isPlacedId('3f2b8c1e-7d4a-4b9e-9c1f-2a6d8e0b5c7f')).toBe(true);
    expect(isPlacedId('id-1')).toBe(true);
    expect(isPlacedId('a'.repeat(64))).toBe(true);
    expect(isPlacedId('a'.repeat(65))).toBe(false);
    expect(isPlacedId('')).toBe(false);
    expect(isPlacedId('a_b')).toBe(false);
    expect(isPlacedId(7)).toBe(false);
  });

  it('isBuildKind: oxygen and comms only', () => {
    expect(BUILDABLE_KINDS).toEqual(['oxygen', 'comms']);
    expect(isBuildKind('oxygen')).toBe(true);
    expect(isBuildKind('comms')).toBe(true);
    expect(isBuildKind('generator')).toBe(false);
    expect(isBuildKind('greenhouse')).toBe(false);
    expect(isBuildKind(undefined)).toBe(false);
  });
});

describe('parsePlacedModule / sanitizePlaced (plan 012 B.1)', () => {
  const a = mod({ cx: 0, cz: 4 }, { id: 'a' });
  const b = mod({ cx: 2, cz: 4 }, { id: 'b', kind: 'comms', reqId: 'r2' });

  it('parses a good entry and drops extra fields', () => {
    expect(parsePlacedModule({ ...a, extra: 1 })).toEqual(a);
  });

  it('rejects each malformed field', () => {
    expect(parsePlacedModule(null)).toBeNull();
    expect(parsePlacedModule([])).toBeNull();
    expect(parsePlacedModule({ ...a, id: '' })).toBeNull();
    expect(parsePlacedModule({ ...a, id: 'a b' })).toBeNull();
    expect(parsePlacedModule({ ...a, kind: 'generator' })).toBeNull();
    expect(parsePlacedModule({ ...a, cx: 0.5 })).toBeNull();
    expect(parsePlacedModule({ ...a, cx: '0' })).toBeNull();
    expect(parsePlacedModule({ ...a, cx: 0, cz: 0 })).toBeNull(); // off the table
    expect(parsePlacedModule({ ...a, placedAt: -1 })).toBeNull();
    expect(parsePlacedModule({ ...a, placedAt: Number.POSITIVE_INFINITY })).toBeNull();
    expect(parsePlacedModule({ ...a, placedAt: '1000' })).toBeNull();
    expect(parsePlacedModule({ ...a, reqId: '' })).toBeNull();
    expect(parsePlacedModule({ ...a, reqId: 'x'.repeat(17) })).toBeNull();
    const { reqId: _r, ...noReq } = a;
    expect(parsePlacedModule(noReq)).toBeNull();
    expect(parsePlacedModule({ ...a, placedAt: 0 })).toEqual({ ...a, placedAt: 0 });
  });

  it('not an array reads as []', () => {
    expect(sanitizePlaced(undefined)).toEqual([]);
    expect(sanitizePlaced(null)).toEqual([]);
    expect(sanitizePlaced({ 0: a })).toEqual([]);
    expect(sanitizePlaced('[]')).toEqual([]);
  });

  it('keeps good entries in order and drops malformed ones', () => {
    expect(sanitizePlaced([a, { ...b, kind: 'x' }, b, 5, null])).toEqual([a, b]);
  });

  it('drops a repeated id (the first stays)', () => {
    const dup = mod({ cx: -4, cz: 0 }, { id: 'a' });
    expect(sanitizePlaced([a, dup, b])).toEqual([a, b]);
  });

  it('drops an entry that overlaps one kept before it (the earlier one stays)', () => {
    const late = mod({ cx: 1, cz: 4 }, { id: 'late' });
    const same = mod({ cx: 0, cz: 4 }, { id: 'same' });
    expect(sanitizePlaced([a, late, same, b])).toEqual([a, b]);
  });

  it('keeps at most MAX_PLACED: 9 kept, the 10th and 11th dropped', () => {
    const packing: Cell[] = [];
    for (const c of BUILDABLE_CELLS) if (!packing.some((p) => conflicts(p, c))) packing.push(c);
    expect(packing.length).toBeGreaterThanOrEqual(MAX_PLACED + 1);
    const list = packing.map((c, i) => mod(c, { id: `p${i}` }));
    expect(sanitizePlaced(list.slice(0, MAX_PLACED - 1))).toHaveLength(MAX_PLACED - 1);
    expect(sanitizePlaced(list.slice(0, MAX_PLACED))).toHaveLength(MAX_PLACED);
    expect(sanitizePlaced(list)).toEqual(list.slice(0, MAX_PLACED));
  });

  it('a dropped entry does not block a later one (it never counts as kept)', () => {
    const bad = { ...mod({ cx: 1, cz: 4 }, { id: 'bad' }), placedAt: -5 };
    const neighbour = mod({ cx: 0, cz: 4 }, { id: 'n' });
    expect(sanitizePlaced([bad, neighbour])).toEqual([neighbour]);
  });

  it('returns fresh objects', () => {
    const out = sanitizePlaced([a]);
    expect(out[0]).toEqual(a);
    expect(out[0]).not.toBe(a);
  });

  it('every table cell parses for both kinds', () => {
    for (let i = 0; i < BUILDABLE_CELLS.length; i++)
      for (const kind of BUILDABLE_KINDS) expect(parsePlacedModule(mod(at(i), { kind }))).not.toBeNull();
  });
});
