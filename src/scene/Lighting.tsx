import { Environment } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { Suspense, useEffect, useRef, useState } from 'react';
import type { AmbientLight, DirectionalLight } from 'three';
import { daylight } from './blackout';
import { EmergencyLight } from './EmergencyLight';
import { SceneErrorBoundary } from './ErrorBoundary';
import { usePerfTools } from './perfTools';
import { SHADOW_MAP_SIZE } from './quality';
import { getTier } from './qualityStore';

const AMBIENT = 0.25;
const DIRECTIONAL = 2.2;
/** Used when the HDRI fails: the environment light is gone, so the direct lights carry the scene. */
const AMBIENT_NO_ENV = 0.9;
const DIRECTIONAL_NO_ENV = 3.2;

/**
 * Directional (the only shadow) + weak ambient + the HDRI for indirect light only (not the background).
 * If the HDRI cannot load, its boundary raises the direct lights instead of failing the scene.
 */
export function Lighting() {
  // Fixed by the device tier for the session: changing it would rebuild the shadow map. Only the
  // `?perf` tools change it (and the shadow switch); their defaults are this.
  const perfSize = usePerfTools((s) => s.shadowSize);
  const shadowOn = usePerfTools((s) => s.shadow);
  const shadowSize = perfSize ?? SHADOW_MAP_SIZE[getTier()];
  const [envFailed, setEnvFailed] = useState(false);
  const ambient = useRef<AmbientLight>(null);
  const sun = useRef<DirectionalLight>(null);
  const ambientBase = envFailed ? AMBIENT_NO_ENV : AMBIENT;
  const sunBase = envFailed ? DIRECTIONAL_NO_ENV : DIRECTIONAL;

  // A new size needs a new shadow map: three keeps the old target until it is dropped.
  useEffect(() => {
    const shadow = sun.current?.shadow;
    if (!shadow?.map || shadow.map.width === shadowSize) return;
    shadow.map.dispose();
    shadow.map = null;
  }, [shadowSize]);

  // The blackout fade (`daylight`) is stepped by `SceneTone`, mounted before this, so the sky and
  // the fog dim with the lights in the same frame (008 A.3).
  useFrame(({ scene }) => {
    const level = daylight.level;
    if (ambient.current) ambient.current.intensity = ambientBase * level;
    if (sun.current) sun.current.intensity = sunBase * level;
    // The HDRI lights the ground and rocks more than the direct lights do; without this the blackout
    // barely darkens them. Written every frame, so `Environment` re-applying 1 on a render is undone.
    scene.environmentIntensity = level;
  });

  return (
    <>
      <EmergencyLight />
      <ambientLight ref={ambient} intensity={ambientBase} />
      <directionalLight
        ref={sun}
        position={[10, 16, 8]}
        intensity={sunBase}
        castShadow={shadowOn}
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-camera-left={-16}
        shadow-camera-right={16}
        shadow-camera-top={16}
        shadow-camera-bottom={-16}
        shadow-camera-near={1}
        shadow-camera-far={50}
        shadow-bias={-0.0005}
      />
      <SceneErrorBoundary fallback={null} onError={() => setEnvFailed(true)}>
        <Suspense fallback={null}>
          <Environment files="/hdri/sky-512.hdr" />
        </Suspense>
      </SceneErrorBoundary>
    </>
  );
}
