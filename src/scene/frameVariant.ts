/**
 * Comparison switch for the portrait first-screen framing (issue #138, decision 2): `?frame=now|a|b|c`.
 * Phone portrait only; `now` (the default) is the current framing. Temporary: removed once one is chosen.
 */
export type FrameVariant = 'now' | 'a' | 'b' | 'c';

export const FRAME_VARIANTS: readonly FrameVariant[] = ['now', 'a', 'b', 'c'];

/** The variant named by a query string, `now` for anything missing or unknown. */
export function parseFrameVariant(search: string): FrameVariant {
  const v = new URLSearchParams(search).get('frame');
  return FRAME_VARIANTS.find((x) => x === v) ?? 'now';
}

export const FRAME_VARIANT: FrameVariant = parseFrameVariant(
  (globalThis as { location?: { search?: string } }).location?.search ?? '',
);

export interface PortraitTweak {
  /** Camera offset height (`OVERVIEW_DIR.y` is 12.5; `now` is 15 on a portrait phone). */
  dirY: number;
  /** Multiplier on the fitted distance (closer when below 1). */
  distance: number;
  /** Multiplier on the fitted lift (the base rests lower on the screen when 1, nearer the middle when 0). */
  lift: number;
}

export const PORTRAIT_TWEAK: Record<FrameVariant, PortraitTweak> = {
  now: { dirY: 15, distance: 1, lift: 1 },
  // Near-horizontal gaze: the horizon rises, modules stand taller.
  a: { dirY: 6, distance: 1, lift: 1 },
  // Same angle, base lifted towards the middle of the screen and the camera a little closer.
  b: { dirY: 15, distance: 0.9, lift: 0.35 },
  // Looking down almost from above: no sky, less overlap between modules.
  c: { dirY: 34, distance: 1, lift: 1 },
};
