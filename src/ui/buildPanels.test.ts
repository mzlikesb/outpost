import { describe, expect, it, vi } from 'vitest';
import { clearPanelsForBuild } from './buildPanels';

describe('clearPanelsForBuild (plan 012 C.2)', () => {
  it('closes the base-module, placed-module and record panels', () => {
    const s = { select: vi.fn(), pickPlaced: vi.fn(), openHistory: vi.fn() };
    clearPanelsForBuild(s);
    expect(s.select).toHaveBeenCalledWith(null);
    expect(s.pickPlaced).toHaveBeenCalledWith(null);
    expect(s.openHistory).toHaveBeenCalledWith(false);
  });
});
