import { EffectPass, RenderPass, type EffectComposer, type Pass } from 'postprocessing';
import type { WebGLRenderTarget, WebGLRenderer } from 'three';
import type { GpuTimer } from '../gpuTimer';

/** Pass -> its segment index, for the passes wrapped so far. */
const patched = new Map<Pass, number>();

/** Effects merged into one `EffectPass` cannot be timed apart; the name lists them. */
function passName(p: Pass): string {
  if (p instanceof RenderPass) return 'scene';
  if (p instanceof EffectPass)
    return (
      'fx ' +
      (p as unknown as { effects: { name: string }[] }).effects.map((e) => e.name.replace(/Effect$/, '')).join('+')
    );
  // N8AO's pass keeps the base class name; it is the only other pass in the stack.
  return p.name && p.name !== 'Pass' ? p.name : 'n8ao';
}

/**
 * `?perf`: wraps every pass of the composer once so its GPU time is a segment. Called each frame
 * (a rebuilt composer brings new passes); a pass already wrapped costs one `Map` lookup.
 */
export function instrumentComposer(composer: EffectComposer, timer: GpuTimer): void {
  const passes = composer.passes;
  let added = false;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (!p || patched.has(p)) continue;
    added = true;
    const idx = timer.nameIndex(passName(p));
    patched.set(p, idx);
    const orig = p.render;
    p.render = (r: WebGLRenderer, inB: WebGLRenderTarget, outB: WebGLRenderTarget, dt?: number, stencil?: boolean) => {
      timer.begin(idx);
      try {
        orig.call(p, r, inB, outB, dt, stencil);
      } finally {
        timer.end();
      }
    };
  }
  if (added) releaseStale(passes, timer);
}

/** The composer was rebuilt: names only its old passes used go back to the pool. */
function releaseStale(passes: readonly Pass[], timer: GpuTimer): void {
  const live = new Set<number>();
  for (const p of passes) {
    const idx = patched.get(p);
    if (idx !== undefined) live.add(idx);
  }
  for (const [p, idx] of patched) {
    if (passes.includes(p)) continue;
    patched.delete(p);
    if (!live.has(idx)) timer.releaseName(idx);
  }
}
