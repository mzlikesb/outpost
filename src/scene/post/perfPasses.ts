import { EffectPass, RenderPass, type EffectComposer, type Pass } from 'postprocessing';
import type { WebGLRenderTarget, WebGLRenderer } from 'three';
import type { GpuTimer } from '../gpuTimer';

const patched = new WeakSet<object>();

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
 * (a rebuilt composer brings new passes); a pass already wrapped costs one `WeakSet` lookup.
 */
export function instrumentComposer(composer: EffectComposer, timer: GpuTimer): void {
  const passes = composer.passes;
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (!p || patched.has(p)) continue;
    patched.add(p);
    const idx = timer.nameIndex(passName(p));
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
}
