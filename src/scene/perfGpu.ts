import type { Camera, Light, Scene, WebGLRenderer } from 'three';
import type { GpuTimer } from './gpuTimer';

/** The `?perf` GPU timer, null without `?perf` or without the extension. */
export const PERF_GPU: { timer: GpuTimer | null } = { timer: null };

/**
 * CPU time per frame: from the start of the frame's callbacks to the end of its last `gl.render`
 * call (JS work including draw submission; not the GPU, and not the wait for the next vsync).
 */
const cpu = { start: 0, end: 0, sum: 0, n: 0 };

/** Called first in every frame (`PerfHud`). Books the previous frame, then starts this one. */
export function markFrameStart(now: number): void {
  if (cpu.start > 0 && cpu.end > cpu.start) {
    cpu.sum += cpu.end - cpu.start;
    cpu.n += 1;
  }
  cpu.start = now;
}

/** Mean CPU ms per frame since the last call; null with no frame booked. */
export function takeCpuMs(): number | null {
  if (cpu.n === 0) return null;
  const ms = cpu.sum / cpu.n;
  cpu.sum = 0;
  cpu.n = 0;
  return ms;
}

/**
 * Brackets the renderer's own work: `gl.render` as "scene" when nothing else is open (no composer),
 * and the shadow map pass as "shadow" (it pauses the scene segment it runs inside). Returns the undo.
 */
export function instrumentRenderer(gl: WebGLRenderer, timer: GpuTimer | null): () => void {
  const scene = timer?.nameIndex('scene', true) ?? 0;
  const shadow = timer?.nameIndex('shadow', true) ?? 0;
  const origRender = gl.render;
  gl.render = (s: Scene, c: Camera) => {
    if (!timer || timer.depth > 0) {
      origRender.call(gl, s, c);
      cpu.end = performance.now();
      return;
    }
    timer.begin(scene);
    try {
      origRender.call(gl, s, c);
    } finally {
      timer.end();
      cpu.end = performance.now();
    }
  };
  const sm = gl.shadowMap;
  const origShadow = sm.render;
  if (timer) {
    sm.render = (lights: Light[], s: Scene, c: Camera) => {
      timer.begin(shadow);
      try {
        origShadow.call(sm, lights, s, c);
      } finally {
        timer.end();
      }
    };
  }
  return () => {
    gl.render = origRender;
    sm.render = origShadow;
  };
}
