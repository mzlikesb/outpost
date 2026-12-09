import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { PERF_ENABLED } from './perf';
import { PERF_LADDER, usePerfTools } from './perfTools';
import { FpsMeter, RefreshTally, SAMPLE_MS, renderPixels } from './quality';
import { createQualityLoop } from './qualityLoop';
import { getTier, useQuality, watchDevicePixelRatio } from './qualityStore';

/** The display the window is on: a change (monitor move, dpr) re-judges the refresh rate. */
function displayKey(): string {
  const sc = window.screen as Screen & { availLeft?: number; availTop?: number };
  return [sc.width, sc.height, sc.availWidth, sc.availHeight, sc.availLeft, sc.availTop, window.devicePixelRatio].join(
    ',',
  );
}

/**
 * Measures the frame rate and moves the quality stage (plan 007 C.10-11). Frames go into a
 * preallocated ring buffer; every 0.5 s, outside the frame loop, the 2 s mean goes to `stepQuality`
 * (`createQualityLoop`). Also keeps the dpr ladder in step with the device's pixel ratio.
 */
export function QualityController() {
  const [meter] = useState(() => new FpsMeter());
  /** Frame intervals of the warmup; the loop closes it once to set T. */
  const [tally] = useState(() => new RefreshTally());
  const get = useThree((st) => st.get);
  /** The first frame after the load finished; the warmup counts from here. */
  const startedAt = useRef<number | null>(null);

  useFrame((_, delta) => {
    if (startedAt.current !== null) {
      meter.push(delta);
      tally.push(delta);
    } else if (useStore.getState().loaded) startedAt.current = performance.now();
  });

  useEffect(() => {
    const loop = createQualityLoop({
      meter,
      tally,
      displayKey,
      pixels: () => {
        const { width, height } = get().size;
        return renderPixels(width, height, window.devicePixelRatio, getTier());
      },
      startedAt: () => startedAt.current,
      isHidden: () => document.hidden,
      now: () => performance.now(),
      // `?perf` only: without it the loop gets neither and behaves as before.
      ...(PERF_ENABLED && {
        paused: () => usePerfTools.getState().ladderOff,
        observe: {
          onState: (s) => {
            PERF_LADDER.state = s;
          },
          onDecision: (d) => usePerfTools.getState().logDecision(d),
        },
      }),
    });
    const id = window.setInterval(loop.tick, SAMPLE_MS);
    document.addEventListener('visibilitychange', loop.onVisibility);
    const stopDpr = watchDevicePixelRatio(window, (dpr) => useQuality.getState().setDeviceDpr(dpr));
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', loop.onVisibility);
      stopDpr();
    };
  }, [meter, tally, get]);

  return null;
}
