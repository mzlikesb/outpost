import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { chromaDebug, triggerChromaDebug } from './chroma';
import { initialGpuTrust, stepGpuTrust, type GpuTrustState } from './gpuTrust';
import { createGpuTimer, type TimerGl } from './gpuTimer';
import { POST_INFO } from './perf';
import { PERF_GPU, instrumentRenderer, markFrameStart, takeCpuMs } from './perfGpu';
import {
  DPR_CHOICES,
  PASS_KEYS,
  PASS_LABELS,
  PERF_LADDER,
  SHADOW_SIZES,
  effectiveDpr,
  usePerfTools,
} from './perfTools';
import { PERF_SNAPSHOT, describeGpu, describeLadder, formatPerfSummary, postName } from './perfSummary';
import { useReducedMotion } from './useReducedMotion';
import { getTier, useQuality } from './qualityStore';
import './scene.css';

const INTERVAL = 0.5;
const stop = (e: MouseEvent | PointerEvent) => e.stopPropagation();

function Btn(props: { on?: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className="perf-hud-toggle"
      aria-pressed={props.on}
      onPointerDown={stop}
      onClick={(e) => {
        stop(e);
        props.onPress();
      }}
    >
      {props.children}
    </button>
  );
}

function Row(props: { label: string; children: ReactNode }) {
  return (
    <div className="perf-hud-row">
      <span className="perf-hud-label">{props.label}</span>
      {props.children}
    </div>
  );
}

/**
 * `?perf` profiling HUD (#134; the older FPS readout and the forced-low and blackout switches are in
 * it too). Numbers go to the DOM twice a second (no React state): FPS, frame interval and CPU ms, GPU ms per frame
 * and per pass (`EXT_disjoint_timer_query_webgl2`, see `gpuTimer.ts`), draw calls, the quality
 * ladder's state and its last decisions. Buttons switch each post-processing pass, the shadow, the
 * shadow map size and a fixed dpr, and stop the ladder (rules in `perfTools.ts`); "copy" puts a
 * summary on the clipboard for the issue. Folded to one line on phones at first. None of it is
 * shown without `?perf`.
 */
export function PerfHud() {
  const el = useRef<HTMLDivElement>(null);
  const frames = useRef(0);
  const elapsed = useRef(0);
  const forceLow = useQuality((s) => s.forceLow);
  const reduced = useReducedMotion();
  const [slow, setSlow] = useState(chromaDebug.slow);
  const [open, setOpen] = useState(() => getTier() !== 'mobile');
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('');
  const gl = useThree((s) => s.gl);
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const tools = usePerfTools();
  const trust = useRef<GpuTrustState | null>(null);

  // The GPU timer and the renderer's segments (scene, shadow map); the composer's passes are
  // wrapped by `PostStack` (it lives in the lazy chunk).
  useEffect(() => {
    const timer = createGpuTimer(gl.getContext() as unknown as TimerGl);
    PERF_GPU.timer = timer;
    // The 3 s "reading..." clock starts with the timer. It starts over when the tab comes back
    // (the refresh gap rule in `gpuTrust.ts` covers it too).
    trust.current = initialGpuTrust(performance.now());
    const onVisible = () => {
      if (document.visibilityState === 'visible') trust.current = initialGpuTrust(performance.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    // Without a GPU timer the render is still wrapped, for the CPU time.
    const restore = instrumentRenderer(gl, timer);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      restore();
      PERF_GPU.timer = null;
    };
  }, [gl]);

  // Before every render: a new frame for the timer, and collect what the GPU has finished.
  useFrame(() => {
    markFrameStart(performance.now());
    const t = PERF_GPU.timer;
    if (!t) return;
    t.newFrame();
    t.poll();
  }, -1000);

  // Per frame: two numbers, nothing else. The reading, formatting and DOM write run on a timer below.
  useFrame((_, delta) => {
    frames.current += 1;
    elapsed.current += delta;
  });

  useEffect(() => {
    const refresh = () => {
      if (frames.current === 0) return;
      const node = el.current;
      if (node) {
        // Under the composer the scene's own draws (read right after the render pass, R6) and the
        // post-processing passes' are apart; the budget (100) is for the scene.
        const post = POST_INFO.on ? POST_INFO.total - POST_INFO.scene : 0;
        const scene = POST_INFO.on ? POST_INFO.scene : gl.info.render.calls;
        const tris = POST_INFO.on ? POST_INFO.sceneTriangles : gl.info.render.triangles;
        const draws = POST_INFO.on ? `${scene} draws\n+${post} post\n${tris} tris` : `${scene} draws\n${tris} tris`;
        const programs = gl.info.programs?.length ?? 0;
        const q = useQuality.getState();
        const t = usePerfTools.getState();
        const fps = Math.round(frames.current / elapsed.current);
        const frameMs = (elapsed.current / frames.current) * 1000;
        const dpr = effectiveDpr(t.ladderOff, t.dprOverride, q.dpr);
        const timer = PERF_GPU.timer;
        const gpu = timer?.take() ?? null;
        const now = performance.now();
        trust.current = stepGpuTrust(trust.current ?? initialGpuTrust(now), {
          now,
          supported: timer !== null,
          gpuMs: gpu ? gpu.frameMs : null,
          frameMs,
        });
        const gpuWarn = trust.current.warn;
        const cpuMs = takeCpuMs();
        const lines = [
          `${fps} fps  interval ${frameMs.toFixed(1)} ms  CPU ${cpuMs === null ? '-' : cpuMs.toFixed(1)} ms`,
          ...describeGpu(gpu, timer !== null, gpuWarn),
          draws,
          `${programs} programs`,
          `stage ${q.stage} ${q.tier}  post ${postName(q.post)}  dpr ${dpr}`,
          ...describeLadder(PERF_LADDER.state, performance.now()),
          'decisions:',
          ...t.decisions.map((d) => ` ${(d.t / 1000).toFixed(0)}s ${d.text}`),
        ];
        node.textContent = openRef.current ? lines.join('\n') : lines.slice(0, gpuWarn ? 3 : 2).join('\n');
        // For scripts/snapshot.mjs's draw call gate (machine-readable, folded or not; nothing on screen).
        node.dataset.sceneDraws = String(scene);
        // Keep the last reading when the GPU had none this time (a few frames late, then fresh).
        const last = PERF_SNAPSHOT.current;
        PERF_SNAPSHOT.current = {
          screen: { w: window.innerWidth, h: window.innerHeight },
          deviceDpr: window.devicePixelRatio,
          dpr,
          fps,
          frameMs,
          cpuMs,
          gpu: gpu ?? last?.gpu ?? null,
          gpuSupported: timer !== null,
          gpuWarn,
          draws: { scene, post, tris },
          programs,
          quality: { stage: q.stage, tier: q.tier, post: q.post },
        };
      }
      frames.current = 0;
      elapsed.current = 0;
    };
    const id = window.setInterval(refresh, INTERVAL * 1000);
    return () => window.clearInterval(id);
  }, [gl]);

  const copy = () => {
    const snap = PERF_SNAPSHOT.current;
    if (!snap) return setCopied('fail');
    const t = usePerfTools.getState();
    const text = formatPerfSummary(snap, t, PERF_LADDER.state, t.decisions, performance.now());
    navigator.clipboard.writeText(text).then(
      () => setCopied('ok'),
      () => setCopied('fail'),
    );
  };

  return (
    <Html fullscreen style={{ pointerEvents: 'none' }}>
      <div className="perf-hud" data-open={open}>
        <div ref={el} className="perf-hud-text" />
        <div className="perf-hud-row">
          <Btn onPress={() => setOpen(!open)}>{open ? '접기' : '펼치기'}</Btn>
          <Btn onPress={copy}>{copied === 'ok' ? '복사됨' : copied === 'fail' ? '복사 실패' : '요약 복사'}</Btn>
        </div>
        {open && (
          <>
            <Row label="pass">
              {PASS_KEYS.map((k) => (
                <Btn key={k} on={!tools.passes[k]} onPress={() => tools.setPass(k, !tools.passes[k])}>
                  {PASS_LABELS[k]} {tools.passes[k] ? 'on' : 'off'}
                </Btn>
              ))}
            </Row>
            <Row label="shadow">
              <Btn on={!tools.shadow} onPress={() => tools.setShadow(!tools.shadow)}>
                {tools.shadow ? 'on' : 'off'}
              </Btn>
              {SHADOW_SIZES.map((n) => (
                <Btn key={n} on={tools.shadowSize === n} onPress={() => tools.setShadowSize(n)}>
                  {n}
                </Btn>
              ))}
            </Row>
            <Row label="dpr">
              <Btn on={tools.dprOverride === null} onPress={() => tools.setDpr(null)}>
                auto
              </Btn>
              {DPR_CHOICES.map((d) => (
                <Btn key={d} on={tools.ladderOff && tools.dprOverride === d} onPress={() => tools.setDpr(d)}>
                  {d}
                </Btn>
              ))}
            </Row>
            <Row label="ladder">
              <Btn on={tools.ladderOff} onPress={() => tools.setLadderOff(!tools.ladderOff)}>
                {tools.ladderOff ? 'stopped' : 'running'}
              </Btn>
              <Btn on={forceLow} onPress={() => useQuality.getState().setForceLow(!forceLow)}>
                {forceLow ? 'forced low: on' : 'forced low: off'}
              </Btn>
            </Row>
            <Row label="fx">
              {/* The blackout colour hit on this screen only (#108): no store change, nothing sent. */}
              <Btn onPress={() => triggerChromaDebug(performance.now())}>
                {reduced ? '정전 효과 (동작 줄이기: 꺼짐)' : '정전 효과'}
              </Btn>
              <Btn
                on={slow}
                onPress={() => {
                  chromaDebug.slow = !slow;
                  setSlow(!slow);
                }}
              >
                {slow ? '느리게: 켬' : '느리게: 끔'}
              </Btn>
            </Row>
          </>
        )}
      </div>
    </Html>
  );
}
