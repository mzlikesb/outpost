import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { Suspense, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  Color,
  BoxGeometry,
  CylinderGeometry,
  MeshBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type InstancedMesh,
} from 'three';
import { BUILDABLE_KINDS, type BuildKind, type PlacedModule } from '../../shared/build';
import { selectBlackout, selectPlaced, useStore } from '../store';
import { BLACKOUT_BODY, RELIGHT_FLASH, placedLit } from './blackout';
import { SceneErrorBoundary } from './ErrorBoundary';
import { fillInstances } from './instances';
import { initMaterial } from './initMaterial';
import { PALETTE } from './palette';
import { onSceneTap } from './sceneTap';
import { PLINTH_CAPACITY, placedTapBoxes, placedTransform, plinthInstances } from './placed';

const DRACO = '/draco/';
const RELIGHT_COLOR = new Color(PALETTE.relight);
const FALLBACK_COLOR = new Color('#6f8296');
const noRaycast = () => null;

/** One shared hex plinth for every placed module: a unit hex scaled per instance (`plinthInstances`). */
const PLINTH_GEOMETRY = new CylinderGeometry(1, 1, 1, 6);
const PLINTH_MATERIAL = new MeshStandardMaterial({ color: '#5d6672', metalness: 0.55, roughness: 0.6 });
/** The stand-in when a model does not load, shared like `Module.tsx`'s. */
const FALLBACK_GEOMETRY = new CylinderGeometry(0.5, 0.6, 1, 16);

/** Two invisible tap boxes per kind (`placedTapBoxes`: body, margin), world units, shared by every module of it. */
const TAP_MATERIAL = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const TAP_BOXES = Object.fromEntries(
  BUILDABLE_KINDS.map((kind) => [
    kind,
    placedTapBoxes(kind).map((b) => ({
      part: b.part,
      geometry: new BoxGeometry(b.halfX * 2, b.height, b.halfZ * 2).translate(0, b.height / 2, 0),
    })),
  ]),
) as Record<BuildKind, { part: 'body' | 'margin'; geometry: BoxGeometry }[]>;

/** A kind's one material and the colour it dims from. */
interface KindLook {
  material: MeshStandardMaterial;
  base: Color;
}
type Looks = Record<BuildKind, KindLook | null>;

/**
 * The modules people have built (plan 012 D.4, D.5): the same models as the base, one shared material
 * per kind, one hex plinth `InstancedMesh`. Only the invisible tap box of each module takes taps (C.7). One `useFrame` dims and relights
 * the two materials, so every placed module follows the blackout together and lights at the moment the
 * base modules' one-by-one relight is over.
 */
export function PlacedModules() {
  const list = useStore(selectPlaced);
  const blackout = useStore(selectBlackout);
  const looks = useRef<Looks>({ oxygen: null, comms: null });
  const register = useMemo(
    () => (kind: BuildKind, look: KindLook) => {
      looks.current[kind] = look;
    },
    [],
  );

  // Relight clock: null idle, otherwise the scene time the blackout ended. The effect sets `edge`, the
  // next frame turns it into a timestamp. A blackout already over at mount plays nothing.
  const dark = useRef(blackout);
  const edge = useRef(false);
  const relightFrom = useRef<number | null>(null);
  useEffect(() => {
    if (dark.current && !blackout) edge.current = true;
    if (blackout) relightFrom.current = null;
    dark.current = blackout;
  }, [blackout]);

  useFrame((state) => {
    if (edge.current) {
      edge.current = false;
      relightFrom.current = state.clock.elapsedTime;
    }
    const from = relightFrom.current;
    const lit = placedLit(dark.current, from === null ? null : (state.clock.elapsedTime - from) * 1000);
    if (from !== null && !dark.current && lit >= 1) relightFrom.current = null;
    const body = BLACKOUT_BODY + (1 - BLACKOUT_BODY) * lit;
    const flash = lit > 0 && lit < 1 ? RELIGHT_FLASH * Math.sin(Math.PI * lit) : 0;
    for (const kind of BUILDABLE_KINDS) {
      const look = looks.current[kind];
      if (!look) continue;
      look.material.color.copy(look.base).multiplyScalar(body);
      look.material.emissive.copy(RELIGHT_COLOR);
      look.material.emissiveIntensity = flash;
    }
  });

  return (
    <>
      <Plinths list={list} />
      {BUILDABLE_KINDS.map((kind) => (
        <PlacedKind key={kind} kind={kind} list={list} register={register} />
      ))}
    </>
  );
}

function Plinths({ list }: { list: readonly PlacedModule[] }) {
  const mesh = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const items = plinthInstances(list);
    // The count first: `fillInstances` computes the bounds from the active instances.
    m.count = items.length;
    fillInstances(m, items);
  }, [list]);
  return (
    <instancedMesh
      ref={mesh}
      args={[PLINTH_GEOMETRY, PLINTH_MATERIAL, PLINTH_CAPACITY]}
      visible={list.length > 0}
      receiveShadow
      raycast={noRaycast}
    />
  );
}

interface KindProps {
  kind: BuildKind;
  list: readonly PlacedModule[];
  register: (kind: BuildKind, look: KindLook) => void;
}

/** One kind's modules. Its own Suspense and error boundary: a slow or broken GLB touches nothing else. */
function PlacedKind(props: KindProps) {
  const mine = useMemo(() => props.list.filter((m) => m.kind === props.kind), [props.list, props.kind]);
  return (
    <SceneErrorBoundary fallback={<FallbackKind {...props} mine={mine} />}>
      <Suspense fallback={null}>
        <GltfKind {...props} mine={mine} />
      </Suspense>
    </SceneErrorBoundary>
  );
}

interface DrawProps extends KindProps {
  mine: readonly PlacedModule[];
}

function GltfKind({ kind, mine, register }: DrawProps) {
  const { scene } = useGLTF(`/models/${kind}.glb`, DRACO);
  const model = useMemo(() => {
    let found: Mesh | null = null;
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      if (!found && o instanceof Mesh) found = o;
    });
    const mesh = found as Mesh | null;
    if (!mesh) return null;
    // The mesh's own transform inside the GLB, so it sits exactly as the base module's does.
    const position = new Vector3();
    const quaternion = new Quaternion();
    const scale = new Vector3();
    mesh.matrixWorld.decompose(position, quaternion, scale);
    const material = (mesh.material as MeshStandardMaterial).clone();
    initMaterial(material);
    return {
      geometry: mesh.geometry as BufferGeometry,
      material,
      base: material.color.clone(),
      position: position.toArray(),
      quaternion: quaternion.toArray(),
      scale: scale.toArray(),
    };
  }, [scene]);
  useLayoutEffect(() => {
    if (model) register(kind, { material: model.material, base: model.base });
  }, [model, kind, register]);
  if (!model) return null;
  return (
    <>
      {mine.map((m) => (
        <PlacedGroup key={m.id} m={m}>
          <group
            position={model.position as [number, number, number]}
            quaternion={model.quaternion as [number, number, number, number]}
            scale={model.scale as [number, number, number]}
          >
            <mesh
              geometry={model.geometry}
              material={model.material}
              dispose={null}
              receiveShadow
              raycast={noRaycast}
            />
          </group>
        </PlacedGroup>
      ))}
    </>
  );
}

/** A plain cylinder when the model does not load. */
function FallbackKind({ kind, mine, register }: DrawProps) {
  const look = useMemo(() => {
    const material = new MeshStandardMaterial({ color: FALLBACK_COLOR });
    initMaterial(material);
    return { material, base: material.color.clone() };
  }, []);
  useLayoutEffect(() => register(kind, look), [look, kind, register]);
  return (
    <>
      {mine.map((m) => (
        <PlacedGroup key={m.id} m={m}>
          <mesh
            position={[0, 0.5, 0]}
            geometry={FALLBACK_GEOMETRY}
            material={look.material}
            dispose={null}
            receiveShadow
            raycast={noRaycast}
          />
        </PlacedGroup>
      ))}
    </>
  );
}

function PlacedGroup({ m, children }: { m: PlacedModule; children: ReactNode }) {
  const t = placedTransform(m);
  return (
    <>
      <group position={[t.x, t.y, t.z]} scale={t.scale} rotation-y={t.rotationY}>
        {children}
      </group>
      {TAP_BOXES[m.kind].map((box) => (
        <mesh
          key={box.part}
          visible={false}
          position={[t.x, 0, t.z]}
          geometry={box.geometry}
          material={TAP_MATERIAL}
          userData={{ placedId: m.id, part: box.part }}
          onClick={onSceneTap}
        />
      ))}
    </>
  );
}
