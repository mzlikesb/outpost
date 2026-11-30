import { describe, expect, it } from 'vitest';
import { parseAo, parseDprCap } from './compare';

describe('compare switches', () => {
  it('dprcap accepts 2, 1.5, 1.25 and falls back to 2', () => {
    expect(parseDprCap('?dprcap=1.5')).toBe(1.5);
    expect(parseDprCap('?dprcap=1.25')).toBe(1.25);
    expect(parseDprCap('?dprcap=2')).toBe(2);
    expect(parseDprCap('')).toBe(2);
    expect(parseDprCap('?dprcap=3')).toBe(2);
    expect(parseDprCap('?dprcap=abc')).toBe(2);
  });
  it('ao accepts now, low, perf, off and falls back to now', () => {
    for (const v of ['now', 'low', 'perf', 'off'] as const) expect(parseAo(`?ao=${v}`)).toBe(v);
    expect(parseAo('')).toBe('now');
    expect(parseAo('?ao=ultra')).toBe('now');
    expect(parseAo('?perf&ao=off')).toBe('off');
  });
});
