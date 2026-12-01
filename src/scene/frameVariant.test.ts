import { describe, expect, it } from 'vitest';
import { parseFrameVariant } from './frameVariant';

describe('parseFrameVariant', () => {
  it('reads a known variant', () => {
    expect(parseFrameVariant('?frame=a')).toBe('a');
    expect(parseFrameVariant('?perf&frame=c')).toBe('c');
    expect(parseFrameVariant('?frame=now')).toBe('now');
  });
  it('falls back to now', () => {
    expect(parseFrameVariant('')).toBe('now');
    expect(parseFrameVariant('?frame=z')).toBe('now');
    expect(parseFrameVariant('?frame=')).toBe('now');
  });
});
