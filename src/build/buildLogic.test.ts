import { describe, expect, it } from 'vitest';
import { PARTS_CAP } from '../../shared/parts';
import {
  BUILDABLE_CELLS,
  CELL,
  EMPTY_BUILD,
  MAX_PLACED,
  canRemove,
  cellCenter,
  effectiveParts,
  parseBuildVariant,
  place,
  placeVerdict,
  remove,
  snapToCell,
  staticBlock,
} from './buildLogic';

const free = BUILDABLE_CELLS[0]!;

describe('snapToCell', () => {
  it('rounds to the nearest cell and back', () => {
    expect(snapToCell(4.4, -7.6)).toEqual({ cx: 1, cz: -3 });
    expect(snapToCell(-0.3, 0.3)).toEqual({ cx: 0, cz: 0 });
    expect(cellCenter({ cx: 2, cz: -1 })).toEqual({ x: 2 * CELL, z: -CELL });
  });
  it('switches cell at the half-cell line', () => {
    expect(snapToCell(CELL * 0.49, 0).cx).toBe(0);
    expect(snapToCell(CELL * 0.51, 0).cx).toBe(1);
  });
});

describe('buildable area', () => {
  it('has room for a handful of modules', () => {
    expect(BUILDABLE_CELLS.length).toBeGreaterThanOrEqual(MAX_PLACED);
  });
  it('refuses the base centre, a module, a part spot and far ground', () => {
    expect(staticBlock({ cx: 0, cz: 0 })).toBe('outside');
    expect(staticBlock(snapToCell(0, 6))).not.toBeNull(); // part spot group in front of the generator
    expect(staticBlock(snapToCell(-9, -4))).not.toBeNull(); // left part spots
    expect(staticBlock({ cx: 10, cz: 10 })).toBe('outside');
  });
});

describe('placing', () => {
  it('spends one part', () => {
    const next = place(EMPTY_BUILD, 3, 'oxygen', free)!;
    expect(next.placed).toHaveLength(1);
    expect(effectiveParts(3, next.delta)).toBe(2);
  });
  it('is refused with no parts, and the verdict says why', () => {
    expect(placeVerdict(EMPTY_BUILD, 0, free)).toBe('no-parts');
    expect(place(EMPTY_BUILD, 0, 'oxygen', free)).toBeNull();
  });
  it('is refused on an occupied or outside cell', () => {
    const next = place(EMPTY_BUILD, 3, 'oxygen', free)!;
    expect(placeVerdict(next, 3, free)).toBe('occupied');
    expect(placeVerdict(EMPTY_BUILD, 3, { cx: 0, cz: 0 })).toBe('outside');
  });
  it('stops at the last part and at the cap on how many may stand', () => {
    let s = place(EMPTY_BUILD, 1, 'comms', free)!;
    const other = BUILDABLE_CELLS.find((c) => placeVerdict(s, 1, c) !== 'occupied')!;
    expect(placeVerdict(s, 1, other)).toBe('no-parts');
    s = EMPTY_BUILD;
    let n = 0;
    for (const c of BUILDABLE_CELLS) {
      const nx = place(s, 99, 'oxygen', c);
      if (nx) {
        s = nx;
        n++;
      }
    }
    expect(n).toBeLessThanOrEqual(MAX_PLACED);
  });
});

describe('removing', () => {
  it('refunds one part', () => {
    const s = place(EMPTY_BUILD, 3, 'oxygen', free)!;
    const r = remove(s, 3, s.placed[0]!.uid)!;
    expect(r.placed).toHaveLength(0);
    expect(effectiveParts(3, r.delta)).toBe(3);
  });
  it('does not refund past the store cap', () => {
    // server holds 5, one placed (4 left), another refund-capable: tear down -> 5, never 6
    const s = place(EMPTY_BUILD, PARTS_CAP, 'oxygen', free)!;
    const r = remove(s, PARTS_CAP, s.placed[0]!.uid)!;
    expect(effectiveParts(PARTS_CAP, r.delta)).toBe(PARTS_CAP);
    expect(r.delta).toBe(0);
  });
  it('is null for something that is not there', () => {
    expect(remove(EMPTY_BUILD, 3, 42)).toBeNull();
  });
  it('never tears down the generator or any base module', () => {
    expect(canRemove({ kind: 'base', id: 'generator' })).toBe(false);
    expect(canRemove({ kind: 'base', id: 'oxygen' })).toBe(false);
    expect(canRemove({ kind: 'placed' })).toBe(true);
  });
});

describe('effectiveParts', () => {
  it('keeps the count in 0..cap', () => {
    expect(effectiveParts(0, -1)).toBe(0);
    expect(effectiveParts(5, 2)).toBe(5);
  });
});

describe('parseBuildVariant', () => {
  it('reads a, b, c and nothing else', () => {
    expect(parseBuildVariant('?build=a')).toBe('a');
    expect(parseBuildVariant('?build=c&perf')).toBe('c');
    expect(parseBuildVariant('?build=d')).toBeNull();
    expect(parseBuildVariant('')).toBeNull();
  });
});
