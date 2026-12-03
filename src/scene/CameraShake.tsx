import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import type { CameraControls as CameraControlsImpl } from '@react-three/drei';
import { useStore } from '../store';
import { newFx } from '../buildFx';
import { BUILD_SHAKE_GAIN, SHAKE_REF_DISTANCE, ShakeDriver, shouldShake } from './shake';

/** CameraControls updates at -1 (drei `CameraControls`); the undo must run before it. */
const UNDO_PRIORITY = -2;
/** After CameraControls, before the render. Never positive: R3F's own render (or the composer) stays in charge. */
const APPLY_PRIORITY = 0;

/**
 * A short camera shake when a repair I made or helped with lands (plan 008 C.1, R4, R7). Someone
 * else's repair alone does not shake. The parent leaves this out under `prefers-reduced-motion`;
 * unmounting takes the current offset back off the camera at once.
 */
export function CameraShake() {
  const camera = useThree((s) => s.camera);
  // `CameraRig` mounts CameraControls with `makeDefault`.
  const controls = useThree((s) => s.controls) as CameraControlsImpl | null;
  const driver = useMemo(() => new ShakeDriver(), []);

  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (shouldShake(prev.feedback.effect, s.feedback.effect)) driver.start(performance.now());
        // My module landing: a softer kick than a repair's.
        else if (newFx(prev.buildFx, s.buildFx).some((f) => f.type === 'land' && f.mine))
          driver.start(performance.now(), BUILD_SHAKE_GAIN);
      }),
    [driver],
  );

  useEffect(() => () => driver.reset(camera.position), [driver, camera]);

  useFrame(() => driver.undo(camera.position), UNDO_PRIORITY);
  useFrame(
    () => driver.apply(camera.position, performance.now(), controls?.distance ?? SHAKE_REF_DISTANCE),
    APPLY_PRIORITY,
  );
  return null;
}
