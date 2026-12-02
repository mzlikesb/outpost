import { describe, expect, it } from 'vitest';
import { MODULE_IDS } from '../../shared/protocol';
import {
  BLACKOUT_FADE,
  PLACED_RELIGHT_MS,
  RELIGHT_FADE_MS,
  RELIGHT_STEP_MS,
  darkness,
  placedLit,
  relightDelayMs,
  stepDaylight,
} from './blackout';

describe('relightDelayMs', () => {
  it('lights the modules in order, 0.15 s apart, generator first', () => {
    expect(RELIGHT_STEP_MS).toBe(150);
    expect(MODULE_IDS.map(relightDelayMs)).toEqual([0, 150, 300, 450, 600]);
  });
});

/**
 * One blackout progress for the lights, the fog and the sky (plan 008 A.3): `Lighting` steps it,
 * the fog colour and the sky brightness read `darkness` of the same value.
 */
describe('stepDaylight / darkness', () => {
  it('dims fast towards the blackout level and comes back slower', () => {
    let down = 1;
    let up: number = BLACKOUT_FADE.level;
    for (let i = 0; i < 6; i++) {
      down = stepDaylight(down, true, 1 / 60);
      up = stepDaylight(up, false, 1 / 60);
    }
    expect(1 - down).toBeGreaterThan(up - BLACKOUT_FADE.level);
    for (let i = 0; i < 600; i++) down = stepDaylight(down, true, 1 / 60);
    expect(down).toBeCloseTo(BLACKOUT_FADE.level, 3);
  });

  it('never overshoots on a long frame', () => {
    expect(stepDaylight(1, true, 10)).toBeCloseTo(BLACKOUT_FADE.level);
    expect(stepDaylight(BLACKOUT_FADE.level, false, 10)).toBeCloseTo(1);
  });

  it('maps the light level to 0 (daylight) .. 1 (full blackout)', () => {
    expect(darkness(1)).toBe(0);
    expect(darkness(BLACKOUT_FADE.level)).toBeCloseTo(1);
    expect(darkness((1 + BLACKOUT_FADE.level) / 2)).toBeCloseTo(0.5);
  });
});

/**
 * Placed modules follow the base on one shared material per kind (plan 012 D.5): dark in a blackout,
 * and when it ends they all light at once, the moment the base modules' one-by-one relight is over.
 */
describe('placedLit', () => {
  const last = relightDelayMs(MODULE_IDS[MODULE_IDS.length - 1]!);

  it('starts when the last base module has finished lighting up', () => {
    expect(RELIGHT_FADE_MS).toBe(350);
    expect(PLACED_RELIGHT_MS).toBe(last + RELIGHT_FADE_MS);
    expect(MODULE_IDS.every((id) => relightDelayMs(id) + RELIGHT_FADE_MS <= PLACED_RELIGHT_MS)).toBe(true);
  });

  it('is 0 during a blackout, whatever the clock', () => {
    expect(placedLit(true, null)).toBe(0);
    expect(placedLit(true, 0)).toBe(0);
    expect(placedLit(true, 99_999)).toBe(0);
  });

  it('is 1 with no relight running (daylight, or a blackout already over at mount)', () => {
    expect(placedLit(false, null)).toBe(1);
  });

  it('stays dark until the base sequence ends, then fades in over RELIGHT_FADE_MS', () => {
    expect(placedLit(false, 0)).toBe(0);
    expect(placedLit(false, PLACED_RELIGHT_MS - 1)).toBe(0);
    expect(placedLit(false, PLACED_RELIGHT_MS)).toBe(0);
    expect(placedLit(false, PLACED_RELIGHT_MS + RELIGHT_FADE_MS / 2)).toBeCloseTo(0.5);
    expect(placedLit(false, PLACED_RELIGHT_MS + RELIGHT_FADE_MS)).toBe(1);
    expect(placedLit(false, PLACED_RELIGHT_MS + RELIGHT_FADE_MS + 1)).toBe(1);
  });

  it('never leaves 0..1 (a clock that went backwards)', () => {
    expect(placedLit(false, -500)).toBe(0);
  });
});
