import type { Camera, Light, Scene, WebGLRenderer } from 'three';
import type { GpuTimer } from './gpuTimer';

/** The `?perf` GPU timer, null without `?perf` or without the extension. */
export const PERF_GPU: { timer: GpuTimer | null } = { timer: null };

/**
 * Brackets the renderer's own work: `gl.render` as "scene" when nothing else is open (no composer),
 * and the shadow map pass as "shadow" (it pauses the scene segment it runs inside). Returns the undo.
 */
export function instrumentRenderer(gl: WebGLRenderer, timer: GpuTimer): () => void {
  const scene = timer.nameIndex('scene');
  const shadow = timer.nameIndex('shadow');
  const origRender = gl.render;
  gl.render = (s: Scene, c: Camera) => {
    if (timer.depth > 0) {
      origRender.call(gl, s, c);
      return;
    }
    timer.begin(scene);
    try {
      origRender.call(gl, s, c);
    } finally {
      timer.end();
    }
  };
  const sm = gl.shadowMap;
  const origShadow = sm.render;
  sm.render = (lights: Light[], s: Scene, c: Camera) => {
    timer.begin(shadow);
    try {
      origShadow.call(sm, lights, s, c);
    } finally {
      timer.end();
    }
  };
  return () => {
    gl.render = origRender;
    sm.render = origShadow;
  };
}
