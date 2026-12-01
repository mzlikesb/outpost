import { useFrame } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  AdditiveBlending,
  BackSide,
  Color,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  OctahedronGeometry,
  PlaneGeometry,
} from 'three';
import { selectReady, useStore } from '../store';
import { haloTexture } from './haloTexture';
import { darkness, daylight } from './blackout';
import { fxColor } from './fx/fxGain';
import { PALETTE } from './palette';
import {
  HALO_PEAK,
  HALO_SIZE,
  haloNearScale,
  MAX_PRESENCE_LIGHTS,
  presenceBlink,
  presenceHover,
  presenceLightAt,
  presenceLightCount,
  stepLightScale,
  type LightPosition,
} from './presenceLightPath';

/** A small octahedron, a drone rather than a lamp (#108: a sphere read as one more status light). */
const GEOMETRY = new OctahedronGeometry(0.34, 0);
/** Slow turn about the vertical (rad/s), so the facets catch the eye. */
const SPIN = 0.9;
/** Warm white; under the composer a little brighter, still under the Bloom threshold (plan 008 B.4). */
const BASE = fxColor(new Color(PALETTE.presenceLight), 'drone');
/** Share of the brightness lost at the depth of a blackout: dimmer, still visible (the base is dark, the visitors are not). */
const BLACKOUT_DIM = 0.6;

/**
 * A dark rim round each drone: the pale body sank into the pale ground and the pebbles in daylight
 * (#144). The same octahedron a little larger, back faces only, so it shows as an outline on any
 * ground. One more draw call for all of them; no instance colour, no allocation per frame.
 */
const RIM_SCALE = 1.35;
const RIM_COLOR = 0x241b16;

const HALO_GEOMETRY = new PlaneGeometry(1, 1);

const dummy = new Object3D();
const pos: LightPosition = { x: 0, y: 0, z: 0 };
const tint = new Color();

/** Draws only the first `live` instances and marks the buffers dirty. */
function flush(x: InstancedMesh, live: number): void {
  x.count = live;
  x.instanceMatrix.needsUpdate = true;
  if (x.instanceColor) x.instanceColor.needsUpdate = true;
}

/**
 * One drone per other visitor, drifting over the base (#106): a warm-white octahedron that turns
 * and blinks slowly and never blooms, so it does not read as a module's green status light (#108).
 * One `InstancedMesh` of the cap (8), all drawn every frame; a light that is not there has scale 0, and the scales ease so lights
 * appear and fade instead of popping. The count comes from the store's `presence` (this player
 * excluded); where each one floats is `presenceLightAt`, the same on every screen. Never takes taps,
 * and nothing is allocated per frame.
 */
export function PresenceLights() {
  const mesh = useRef<InstancedMesh>(null);
  const scales = useRef(new Float32Array(MAX_PRESENCE_LIGHTS));
  // White material: each drone's blink and the blackout dim go in its instance colour.
  const material = useMemo(() => new MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), []);
  useEffect(() => () => material.dispose(), [material]);
  const rim = useRef<InstancedMesh>(null);
  const rimMaterial = useMemo(
    () => new MeshBasicMaterial({ color: RIM_COLOR, side: BackSide, toneMapped: false, fog: false }),
    [],
  );
  useEffect(() => () => rimMaterial.dispose(), [rimMaterial]);
  // A soft glow round each drone (additive, under the Bloom threshold): a light in the air, not a
  // matte pebble on the ground (#108). One more draw call for all of them.
  const halo = useRef<InstancedMesh>(null);
  const haloMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        map: haloTexture(),
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
        fog: false,
      }),
    [],
  );
  useEffect(
    () => () => {
      haloMaterial.map?.dispose();
      haloMaterial.dispose();
    },
    [haloMaterial],
  );
  // The instance colour buffers exist before the first draw, so the shaders compile once.
  useLayoutEffect(() => {
    for (const m of [mesh.current, halo.current]) {
      if (!m) continue;
      for (let i = 0; i < MAX_PRESENCE_LIGHTS; i++) m.setColorAt(i, BASE.plain);
    }
  }, []);

  useFrame(({ clock, camera }, delta) => {
    const m = mesh.current;
    const h = halo.current;
    const r = rim.current;
    if (!m || !h || !r) return;
    const state = useStore.getState();
    // No drones before the modules are on screen (neon on #114).
    const count = selectReady(state) ? presenceLightCount(state.sync.presence) : 0;
    const dim = 1 - BLACKOUT_DIM * darkness(daylight.level);
    const base = BASE.get();
    const s = scales.current;
    let live = 0;
    for (let i = 0; i < MAX_PRESENCE_LIGHTS; i++) {
      s[i] = stepLightScale(s[i]!, i < count, delta);
      if (s[i]! > 0) live = i + 1;
      presenceLightAt(i, clock.elapsedTime, pos);
      const blink = dim * presenceBlink(i, clock.elapsedTime);
      dummy.position.set(pos.x, pos.y + presenceHover(i, clock.elapsedTime), pos.z);
      dummy.scale.setScalar(s[i]!);
      dummy.rotation.set(0, clock.elapsedTime * SPIN + i, 0);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      dummy.scale.setScalar(s[i]! * RIM_SCALE);
      dummy.updateMatrix();
      r.setMatrixAt(i, dummy.matrix);
      dummy.scale.setScalar(s[i]!);
      m.setColorAt(i, tint.copy(base).multiplyScalar(blink));
      // The halo faces the camera; its plane runs through the drone, so the drone hides its centre.
      dummy.quaternion.copy(camera.quaternion);
      const near = haloNearScale(camera.position.distanceTo(dummy.position));
      dummy.scale.setScalar(s[i]! * HALO_SIZE * near);
      dummy.updateMatrix();
      h.setMatrixAt(i, dummy.matrix);
      h.setColorAt(i, tint.copy(base).multiplyScalar(blink * HALO_PEAK));
    }
    // Two calls, not `for (const x of [m, h])`: no array literal per frame.
    flush(m, live);
    r.count = live;
    r.instanceMatrix.needsUpdate = true;
    flush(h, live);
  });

  return (
    <>
      <instancedMesh
        ref={mesh}
        args={[GEOMETRY, material, MAX_PRESENCE_LIGHTS]}
        frustumCulled={false}
        raycast={() => null}
      />
      <instancedMesh
        ref={rim}
        args={[GEOMETRY, rimMaterial, MAX_PRESENCE_LIGHTS]}
        frustumCulled={false}
        raycast={() => null}
      />
      <instancedMesh
        ref={halo}
        args={[HALO_GEOMETRY, haloMaterial, MAX_PRESENCE_LIGHTS]}
        frustumCulled={false}
        raycast={() => null}
      />
    </>
  );
}
