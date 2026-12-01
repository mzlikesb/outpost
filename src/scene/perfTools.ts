import { create } from 'zustand';
import type { Decision } from './qualityReason';
import { pushDecision } from './qualityReason';
import type { QualityState } from './quality';

/**
 * `?perf` profiling toggles (#134). Session memory only: nothing is saved, a reload starts from the
 * defaults. The defaults equal what the scene does without `?perf` (every pass on, shadow on at the
 * tier's size, dpr from the ladder), so the scene reads this store always and still renders the same.
 *
 * Rules where a toggle meets the quality ladder:
 *  - The pass switches and the shadow switches are independent of the ladder: they only add to what
 *    the ladder already switched off (N8AO shows only when the ladder's post step AND the switch say on).
 *  - A manual dpr applies only while the ladder is off (`effectiveDpr`); choosing one turns the
 *    ladder off, turning the ladder back on drops the manual dpr. "auto" keeps the dpr the ladder
 *    had when it was stopped.
 */
export const PASS_KEYS = ['n8ao', 'bloom', 'chroma', 'vignette', 'noise', 'tone', 'smaa'] as const;
export type PassKey = (typeof PASS_KEYS)[number];
export const PASS_LABELS: Record<PassKey, string> = {
  n8ao: 'N8AO',
  bloom: 'Bloom',
  chroma: 'Chroma',
  vignette: 'Vignette',
  noise: 'Noise',
  tone: 'ToneMap',
  smaa: 'SMAA',
};
export const SHADOW_SIZES = [2048, 1024, 512] as const;
export const DPR_CHOICES = [1, 1.5, 2] as const;

export interface PerfToolsState {
  passes: Record<PassKey, boolean>;
  shadow: boolean;
  /** Null: the tier's own size. */
  shadowSize: number | null;
  /** Null: auto (whatever the ladder says). Applies only while `ladderOff`. */
  dprOverride: number | null;
  ladderOff: boolean;
  setPass: (key: PassKey, on: boolean) => void;
  setShadow: (on: boolean) => void;
  setShadowSize: (size: number | null) => void;
  setDpr: (dpr: number | null) => void;
  setLadderOff: (off: boolean) => void;
  /** Newest first, at most 5. */
  decisions: Decision[];
  logDecision: (d: Decision) => void;
}

const allOn = (): Record<PassKey, boolean> => ({
  n8ao: true,
  bloom: true,
  chroma: true,
  vignette: true,
  noise: true,
  tone: true,
  smaa: true,
});

export const usePerfTools = create<PerfToolsState>((set) => ({
  passes: allOn(),
  shadow: true,
  shadowSize: null,
  dprOverride: null,
  ladderOff: false,
  decisions: [],
  setPass: (key, on) => set((s) => ({ passes: { ...s.passes, [key]: on } })),
  setShadow: (shadow) => set({ shadow }),
  setShadowSize: (shadowSize) => set({ shadowSize }),
  setDpr: (dpr) => set(dpr === null ? { dprOverride: null } : { dprOverride: dpr, ladderOff: true }),
  setLadderOff: (off) => set(off ? { ladderOff: true } : { ladderOff: false, dprOverride: null }),
  logDecision: (d) => set((s) => ({ decisions: pushDecision(s.decisions, d) })),
}));

/** The dpr the canvas gets: the manual one only while the ladder is off. */
export function effectiveDpr(ladderOff: boolean, override: number | null, ladderDpr: number): number {
  return ladderOff && override !== null ? override : ladderDpr;
}

/** The ladder's latest state for the HUD (written by the quality loop, `?perf` only). */
export const PERF_LADDER: { state: QualityState | null } = { state: null };
