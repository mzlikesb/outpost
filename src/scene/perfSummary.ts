import type { GpuReading } from './gpuTimer';
import { PASS_KEYS, PASS_LABELS, type PerfToolsState } from './perfTools';
import type { Decision } from './qualityReason';
import { type QualityState } from './quality';

const POST_NAMES = ['full', 'no-ao', 'no-bloom', 'off'];
export const postName = (post: number): string => POST_NAMES[post] ?? String(post);

/** What the HUD measured at its last refresh. */
export interface PerfSnapshot {
  screen: { w: number; h: number };
  /** `window.devicePixelRatio`. */
  deviceDpr: number;
  /** The dpr the canvas renders at. */
  dpr: number;
  fps: number;
  /** Frame interval (1000 / fps), not CPU time. */
  frameMs: number;
  /** JS time per frame: frame callbacks start to the last `gl.render` end. Null: none read yet. */
  cpuMs: number | null;
  /** Null: no GPU timer on this device. A reading with no frames yet is also null here. */
  gpu: GpuReading | null;
  gpuSupported: boolean;
  /** The GPU timer looks wrong (see `gpuTrust.ts`). */
  gpuWarn: boolean;
  draws: { scene: number; post: number; tris: number };
  programs: number;
  quality: { stage: number; tier: string; post: number };
}

export const PERF_SNAPSHOT: { current: PerfSnapshot | null } = { current: null };

const s1 = (s: number) => (s / 1000).toFixed(1);

/** The ladder's timers in words, for the HUD and the summary. `now` is `performance.now()`. */
export function describeLadder(state: QualityState | null, now: number): string[] {
  if (!state) return ['ladder: not started'];
  const lines = [
    `ladder: stage ${state.stage} post ${postName(state.post)}${state.hidden ? ' (hidden)' : ''}`,
    `target: T ${(Math.round(state.frameMs * 10) / 10).toFixed(1)} ms (${Math.round(1000 / state.frameMs)} Hz)`,
    `locks: ${state.locks.length ? state.locks.map((l) => `stage ${l.stage} @ ${l.pixels === null ? '?' : (l.pixels / 1e6).toFixed(2)} MP`).join(', ') : 'none'}`,
    `floor: ${state.floor ? `stage ${state.floor.stage} @ ${Math.round(state.floor.fps)} fps` : 'none'}`,
    `dropCheck: ${state.dropCheck ? `from ${state.dropCheck.from} @ ${Math.round(state.dropCheck.fps)} fps` : 'none'}`,
    `below ${state.belowSince === null ? '-' : s1(now - state.belowSince) + 's'}` +
      ` / above ${state.aboveSince === null ? '-' : s1(now - state.aboveSince) + 's'}`,
  ];
  return lines;
}

export const GPU_WARN_TEXT = 'GPU 타이머 부정확 — 끄고 켜서 비교';

export function describeGpu(gpu: GpuReading | null, supported: boolean, warn = false): string[] {
  if (!supported) return ['GPU timer: none (frame interval and CPU ms only)'];
  const warnLine = warn ? [GPU_WARN_TEXT] : [];
  if (!gpu) return ['GPU: reading...', ...warnLine];
  return [
    // Marked while the warning is on, so a copied value is not read as true (it may be an old one).
    `GPU ${gpu.frameMs.toFixed(2)} ms/frame${warn ? ' (부정확)' : ''}`,
    ...warnLine,
    ...gpu.segments.filter((g) => g.ms > 0).map((g) => `  ${g.name} ${g.ms.toFixed(2)} ms`),
  ];
}

type Toggles = Pick<PerfToolsState, 'passes' | 'shadow' | 'shadowSize' | 'dprOverride' | 'ladderOff'>;

export function describeToggles(t: Toggles): string {
  const off = PASS_KEYS.filter((k) => !t.passes[k]).map((k) => PASS_LABELS[k]);
  return [
    `passes off: ${off.length ? off.join(', ') : 'none'}`,
    `shadow: ${t.shadow ? `on ${t.shadowSize ?? 'tier default'}` : 'off'}`,
    `dpr: ${t.ladderOff && t.dprOverride !== null ? `fixed ${t.dprOverride}` : 'auto'}`,
    `ladder: ${t.ladderOff ? 'off' : 'on'}`,
  ].join(' | ');
}

/** One markdown block to paste into the issue. */
export function formatPerfSummary(
  snap: PerfSnapshot,
  toggles: Toggles,
  ladder: QualityState | null,
  decisions: readonly Decision[],
  now: number,
): string {
  const lines = [
    `screen ${snap.screen.w}x${snap.screen.h} | device dpr ${snap.deviceDpr} | render dpr ${snap.dpr}`,
    `${snap.fps} fps | frame interval ${snap.frameMs.toFixed(1)} ms | CPU ${snap.cpuMs === null ? '-' : snap.cpuMs.toFixed(1) + ' ms'}`,
    ...describeGpu(snap.gpu, snap.gpuSupported, snap.gpuWarn),
    ...(snap.gpuSupported ? [`GPU timer warning: ${snap.gpuWarn ? 'on' : 'off'}`] : []),
    `draws ${snap.draws.scene} + ${snap.draws.post} post | ${snap.draws.tris} tris | ${snap.programs} programs`,
    `quality: stage ${snap.quality.stage} ${snap.quality.tier} post ${postName(snap.quality.post)}`,
    `toggles: ${describeToggles(toggles)}`,
    ...describeLadder(ladder, now),
    decisions.length ? 'decisions (newest first):' : 'decisions: none',
    ...decisions.map((d) => `  ${(d.t / 1000).toFixed(0)}s ${d.text}`),
  ];
  return '```\n' + lines.join('\n') + '\n```';
}
