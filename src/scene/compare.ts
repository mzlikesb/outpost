/**
 * Comparison switches for #134 (a draft PR that is never merged). Defaults are today's behaviour.
 * `?dprcap=2|1.5|1.25` caps the desktop top dpr; `?ao=now|low|perf|off` picks the N8AO quality.
 */

export const DPR_CAPS = [2, 1.5, 1.25] as const;
export type AoLevel = 'now' | 'low' | 'perf' | 'off';
export const AO_LEVELS: readonly AoLevel[] = ['now', 'low', 'perf', 'off'];

/** N8AO preset per level (library presets: medium 16/8, low 16/4, performance 8/4 ao/denoise samples). */
export const AO_QUALITY: Record<Exclude<AoLevel, 'off'>, 'medium' | 'low' | 'performance'> = {
  now: 'medium',
  low: 'low',
  perf: 'performance',
};

/** A desktop dpr cap from the query; 2 (the current top) for anything else. */
export function parseDprCap(search: string): number {
  const v = new URLSearchParams(search).get('dprcap');
  const n = v === null ? NaN : Number(v);
  return (DPR_CAPS as readonly number[]).includes(n) ? n : 2;
}

export function parseAo(search: string): AoLevel {
  const v = new URLSearchParams(search).get('ao');
  return (AO_LEVELS as readonly string[]).includes(v ?? '') ? (v as AoLevel) : 'now';
}

const search = (globalThis as { window?: { location: { search: string } } }).window?.location.search ?? '';
export const DPR_CAP = parseDprCap(search);
export const AO_LEVEL = parseAo(search);
/** True when either switch is in the query: the corner label shows. */
export const COMPARE_ACTIVE = new URLSearchParams(search).has('dprcap') || new URLSearchParams(search).has('ao');
