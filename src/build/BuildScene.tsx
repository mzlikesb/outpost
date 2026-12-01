import { useGLTF } from '@react-three/drei';
import type { CameraControls as CameraControlsImpl } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  DoubleSide,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Plane,
  Raycaster,
  RingGeometry,
  Vector2,
  Vector3,
} from 'three';
import { useStore } from '../store';
import { overviewReturnPose, polarPose } from '../scene/cameraPath';
import { LAYOUT, OVERVIEW_TARGET } from '../scene/layout';
import { actOnTap, pieceOnScreen } from '../scene/sceneTap';
import { tapTarget } from '../scene/tapPick';
import { TAP_MAX_MOVE_PX } from '../scene/tap';
import {
  BUILDABLE_CELLS,
  CELL,
  PLACED_RADIUS,
  cellCenter,
  snapToCell,
  placeVerdict,
  type BuildableId,
} from './buildLogic';
import { useBuild } from './buildStore';
import { ground } from './groundPick';

const DRACO = '/draco/';
const LONG_PRESS_MS = 450;
/** Top-down camera of variant c: height above the ground and how far from straight down. */
const TOP_DISTANCE = 26;
const TOP_POLAR = 0.12;
/** Where the top-down camera first looks: the buildable cell nearest the south of the base. */
const TOP_START = BUILDABLE_CELLS.reduce((best, c) => {
  const p = cellCenter(c);
  const q = cellCenter(best);
  return Math.hypot(p.x, p.z - 13) < Math.hypot(q.x, q.z - 13) ? c : best;
});

const noRaycast = () => null;
const GRID_GEO = new PlaneGeometry(CELL - 0.35, CELL - 0.35).rotateX(-Math.PI / 2);
const RING_GEO = new RingGeometry(PLACED_RADIUS + 0.15, PLACED_RADIUS + 0.35, 40).rotateX(-Math.PI / 2);
const OK = 0x58e0ff;
const BAD = 0xff5a5a;

/** The scene half of the base expansion comparison (`?build=a|b|c`). Nothing renders without the query. */
export function BuildScene() {
  const variant = useBuild((s) => s.variant);
  if (!variant) return null;
  return (
    <>
      <Bridge />
      <Grid />
      <Placed />
      <Ghost />
      {variant === 'a' && <GroundTap />}
      {variant === 'c' && <TopDown />}
    </>
  );
}

const ray = new Raycaster();
const ndc = new Vector2();
const floor = new Plane(new Vector3(0, 1, 0), 0);
const hit = new Vector3();

/** Publishes the screen-to-ground maths and the camera controls to the overlay. */
function Bridge() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const controls = useThree((s) => s.controls) as CameraControlsImpl | null;
  useEffect(() => {
    ground.controls = controls;
    ground.pick = (cx, cy) => {
      const r = gl.domElement.getBoundingClientRect();
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      return ray.ray.intersectPlane(floor, hit) ? { x: hit.x, z: hit.z } : null;
    };
    return () => {
      ground.pick = null;
      ground.controls = null;
    };
  }, [camera, gl, controls]);
  return null;
}

/** The free cells as flat tiles: one InstancedMesh, so one draw call. Shown while building. */
function Grid() {
  const mesh = useRef<InstancedMesh>(null);
  const variant = useBuild((s) => s.variant);
  const open = useBuild((s) => s.open);
  const dragging = useBuild((s) => s.drag?.kind === 'new');
  const placed = useBuild((s) => s.build.placed);
  // c draws the grid heavier: it is the whole picture from above.
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        color: OK,
        transparent: true,
        opacity: variant === 'c' ? 0.38 : 0.2,
        depthWrite: false,
        fog: false,
      }),
    [variant],
  );
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new Object3D();
    BUILDABLE_CELLS.forEach((c, i) => {
      const p = cellCenter(c);
      const taken = placed.some((q) => q.cx === c.cx && q.cz === c.cz);
      o.position.set(p.x, 0.04, p.z);
      o.scale.setScalar(taken ? 0 : 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [placed]);
  const show = variant === 'b' ? dragging : open;
  return (
    <instancedMesh
      ref={mesh}
      args={[GRID_GEO, material, BUILDABLE_CELLS.length]}
      visible={show}
      raycast={noRaycast}
      frustumCulled={false}
    />
  );
}

function useModel(type: BuildableId) {
  const { scene } = useGLTF(`/models/${type}.glb`, DRACO);
  return useMemo(() => {
    const clone = scene.clone(true);
    clone.traverse((o) => {
      if (o instanceof Mesh) o.raycast = noRaycast;
    });
    return clone;
  }, [scene]);
}

function PlacedModel({ type }: { type: BuildableId }) {
  const model = useModel(type);
  return <primitive object={model} />;
}

/** The modules the player built. Taps: a and c select, b starts a long press toward the trash. */
function Placed() {
  const placed = useBuild((s) => s.build.placed);
  const selected = useBuild((s) => s.selectedUid);
  return (
    <>
      {placed.map((p) => {
        const c = cellCenter(p);
        const l = LAYOUT[p.type];
        return (
          <group key={p.uid} position={[c.x, 0, c.z]}>
            <group scale={l.scale}>
              <PlacedModel type={p.type} />
            </group>
            <TapZone uid={p.uid} type={p.type} />
            {selected === p.uid && (
              <mesh geometry={RING_GEO} position-y={0.06} material={SELECT_MAT} raycast={noRaycast} />
            )}
          </group>
        );
      })}
    </>
  );
}
const SELECT_MAT = new MeshBasicMaterial({ color: OK, side: DoubleSide, fog: false });
const TAP_MAT = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });

function TapZone({ uid, type }: { uid: number; type: BuildableId }) {
  const l = LAYOUT[type];
  const down = useRef({ x: 0, y: 0 });
  const timer = useRef(0);
  const cancel = useRef<() => void>(() => {});
  const onDown = (e: ThreeEvent<PointerEvent>) => {
    const s = useBuild.getState();
    down.current = { x: e.clientX, y: e.clientY };
    if (s.variant !== 'b' || !s.open) return;
    cancel.current();
    const stop = () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    const move = (m: PointerEvent) => {
      if (Math.hypot(m.clientX - down.current.x, m.clientY - down.current.y) > TAP_MAX_MOVE_PX) stop();
    };
    cancel.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    timer.current = window.setTimeout(() => {
      stop();
      // The camera lets go of the finger; the overlay takes over the drag (`BuildUi`).
      if (ground.controls) ground.controls.enabled = false;
      navigator.vibrate?.(12);
      useBuild.getState().setDrag({ kind: 'remove', uid, x: down.current.x, y: down.current.y, overTrash: false });
    }, LONG_PRESS_MS);
  };
  useEffect(() => () => cancel.current(), []);
  return (
    <mesh
      visible={false}
      material={TAP_MAT}
      position={[0, (l.tapHeight * l.scale) / 2, 0]}
      onPointerDown={onDown}
      onClick={(e) => {
        const s = useBuild.getState();
        if (!s.open || s.variant === 'b') return;
        if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > TAP_MAX_MOVE_PX) return;
        e.stopPropagation();
        s.selectPlaced(uid);
      }}
    >
      <boxGeometry args={[l.tapHalf[0] * 2 * l.scale, l.tapHeight * l.scale, l.tapHalf[2] * 2 * l.scale]} />
    </mesh>
  );
}

/** The see-through module before it is placed; cyan where it may go, red where it may not. */
function Ghost() {
  const variant = useBuild((s) => s.variant);
  const open = useBuild((s) => s.open);
  const type = useBuild((s) => s.type);
  const cell = useBuild((s) => (s.drag?.kind === 'new' ? s.drag.cell : s.cell));
  const dragType = useBuild((s) => (s.drag?.kind === 'new' ? s.drag.type : null));
  const selected = useBuild((s) => s.selectedUid);
  const build = useBuild((s) => s.build);
  const parts = useStore((s) => s.sync.base?.parts ?? 0);
  const shown = dragType ?? type;
  const visible = open && cell !== null && selected === null && (variant !== 'b' || dragType !== null);
  const ok = cell !== null && placeVerdict(build, parts, cell) === 'ok';
  const model = useModel(shown);
  const material = useMemo(
    () => new MeshBasicMaterial({ color: OK, transparent: true, opacity: 0.5, depthWrite: false, fog: false }),
    [],
  );
  material.color.setHex(ok ? OK : BAD);
  useLayoutEffect(() => {
    model.traverse((o) => {
      if (o instanceof Mesh) o.material = material;
    });
  }, [model, material]);
  const c = cell ? cellCenter(cell) : { x: 0, z: 0 };
  return (
    <group position={[c.x, 0, c.z]} visible={visible}>
      <group scale={LAYOUT[shown].scale}>
        <primitive object={model} />
      </group>
      <mesh geometry={RING_GEO} position-y={0.06} material={material} raycast={noRaycast} />
    </group>
  );
}

/** Variant a: tapping empty ground puts the ghost on that cell. */
function GroundTap() {
  const open = useBuild((s) => s.open);
  const down = useRef({ x: 0, y: 0 });
  if (!open) return null;
  return (
    <mesh
      rotation-x={-Math.PI / 2}
      visible={false}
      onPointerDown={(e) => {
        down.current = { x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > TAP_MAX_MOVE_PX) return;
        const el = e.nativeEvent.target instanceof Element ? e.nativeEvent.target : null;
        // The parts piece keeps its tap (the canvas's missed-tap path never sees this click).
        const piece = el ? pieceOnScreen(e.clientX, e.clientY, el, performance.now()) : null;
        const target = tapTarget([], piece);
        if (target === 'piece' || target === 'gone') {
          actOnTap(target, e.clientX, e.clientY);
          return;
        }
        useStore.getState().select(null);
        useBuild.getState().setCell(snapToCell(e.point.x, e.point.z));
      }}
    >
      <planeGeometry args={[120, 120]} />
      <meshBasicMaterial colorWrite={false} depthWrite={false} />
    </mesh>
  );
}

/** One finger or the left button pans the ground (c) instead of orbiting. 128 = TOUCH_TRUCK, 64 = TOUCH_ROTATE, 2 = TRUCK, 1 = ROTATE. */
function setDragAction(c: CameraControlsImpl, pan: boolean) {
  c.touches.one = pan ? 128 : 64;
  c.mouseButtons.left = pan ? 2 : 1;
}

/**
 * Variant c: the camera looks down on the base, a drag pans it, and the ghost stays on the cell at
 * the screen centre (the camera's target). Leaving build mode returns to the overview.
 */
function TopDown() {
  const open = useBuild((s) => s.open);
  const controls = useThree((s) => s.controls) as CameraControlsImpl | null;
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const fov = useThree((s) => ('fov' in s.camera ? (s.camera.fov as number) : 50));
  const was = useRef(false);
  const t = useRef(new Vector3());
  const last = useRef({ cx: 1e9, cz: 1e9 });
  useEffect(() => {
    const c = controls;
    if (!c) return;
    if (open) {
      was.current = true;
      // One finger / left button drags the ground under the camera instead of orbiting.
      setDragAction(c, true);
      const p = cellCenter(TOP_START);
      void c.setFocalOffset(0, 0, 0, true);
      void c.setTarget(p.x, 0, p.z, true);
      void c.rotateTo(c.azimuthAngle, TOP_POLAR, true);
      void c.dollyTo(TOP_DISTANCE, true);
      last.current = { cx: 1e9, cz: 1e9 };
      useBuild.getState().setCenterCell(TOP_START);
    } else if (was.current) {
      was.current = false;
      setDragAction(c, false);
      const pose = overviewReturnPose(c.azimuthAngle, fov, width, height);
      const { polar } = polarPose(Math.hypot(pose.dir.x, pose.dir.z), pose.dir.y);
      void c.setFocalOffset(0, -pose.lift * pose.distance, 0, true);
      void c.setTarget(OVERVIEW_TARGET.x, OVERVIEW_TARGET.y, OVERVIEW_TARGET.z, true);
      void c.rotateTo(pose.azimuth, polar, true);
      void c.dollyTo(pose.distance, true);
    }
  }, [open, controls, fov, width, height]);
  useFrame(() => {
    if (!open || !controls) return;
    controls.getTarget(t.current);
    // No object per frame: the cell object is only made when the cell changed.
    const cx = Math.round(t.current.x / CELL) + 0;
    const cz = Math.round(t.current.z / CELL) + 0;
    if (cx !== last.current.cx || cz !== last.current.cz) {
      last.current = { cx, cz };
      useBuild.getState().setCenterCell(last.current);
    }
  });
  return null;
}
