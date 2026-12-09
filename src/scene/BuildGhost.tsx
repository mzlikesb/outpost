import { useGLTF } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  Vector3,
  type BufferGeometry,
  type Camera,
  type InstancedMesh,
} from 'three';
import {
  BUILDABLE_CELLS,
  BUILDABLE_KINDS,
  CELL,
  PLACED_RADIUS,
  freeCells,
  placeVerdict,
  type BuildKind,
  type Cell,
} from '../../shared/build';
import { selectBlackout, selectPlaced, useStore } from '../store';
import { buildInsets, chipLayout, type Pt, type Rect } from '../ui/buildGesture';
import { gridShown, shownGhost } from '../ui/build';
import { useShallow } from 'zustand/react/shallow';
import { useBuild } from '../ui/buildStore';
import { useSafeBottom } from '../ui/safeArea';
import { bindBridge, buildBridge } from './buildBridge';
import { GHOST_ANCHOR_Y, GHOST_TOP_Y } from './buildPose';
import { SceneErrorBoundary } from './ErrorBoundary';
import { LAYOUT } from './layout';
import { PLINTH_HEIGHT } from './placed';

const DRACO = '/draco/';
const OK_COLOR = '#58e0ff';
const RED_COLOR = '#ff5a5a';
const GRID_Y = 0.04;
/** The ghost while a `place` waits for the server: fainter, and lifted a little. */
const WAIT_OPACITY = 0.3;
const WAIT_LIFT = 0.3;
const noRaycast = () => null;

// One of each, shared by every cell and every ghost: the build view draws 3 meshes.
const GRID_GEOMETRY = new PlaneGeometry(CELL - 0.4, CELL - 0.4).rotateX(-Math.PI / 2);
const GRID_MATERIAL = new MeshBasicMaterial({
  color: OK_COLOR,
  transparent: true,
  opacity: 0.22,
  depthWrite: false,
  fog: false,
});
const RING_GEOMETRY = new RingGeometry(PLACED_RADIUS - 0.2, PLACED_RADIUS, 40).rotateX(-Math.PI / 2);
/** Translucent; the colour is the verdict's (`ok` cyan, else red). */
const GHOST_MATERIAL = new MeshBasicMaterial({
  color: OK_COLOR,
  transparent: true,
  opacity: 0.5,
  depthWrite: false,
  fog: false,
});

/**
 * The build view's scene part (plan 012 C.3, C.4): the grid of free cells during a drag, the ghost
 * (a translucent copy of the model, red when the server would turn it away), and the screen
 * positions the overlay needs. Takes no taps.
 */
export function BuildGhost() {
  return (
    <>
      <Bridge />
      <Grid />
      <GhostLayer />
    </>
  );
}

function Bridge() {
  const camera = useThree((s) => s.camera);
  const el = useThree((s) => s.gl.domElement);
  useEffect(() => bindBridge(camera, el), [camera, el]);
  return null;
}

const tmp = new Object3D();

function Grid() {
  const mesh = useRef<InstancedMesh>(null);
  const placed = useStore(selectPlaced);
  const shown = useBuild((s) => gridShown(s.state));
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const free = freeCells(placed);
    BUILDABLE_CELLS.forEach((c, i) => {
      tmp.position.set(c.cx * CELL, GRID_Y, c.cz * CELL);
      tmp.scale.setScalar(free.some((f) => f.cx === c.cx && f.cz === c.cz) ? 1 : 0);
      tmp.updateMatrix();
      m.setMatrixAt(i, tmp.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }, [placed]);
  return (
    <instancedMesh
      ref={mesh}
      args={[GRID_GEOMETRY, GRID_MATERIAL, BUILDABLE_CELLS.length]}
      visible={shown}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
}

// Reused every frame by the chips' follow.
const v = new Vector3();
const topPt: Pt = { x: 0, y: 0 };
const last = { el: null as HTMLElement | null, left: NaN, top: NaN };

/** How often (ms) the fault labels' boxes are measured, off the frame loop (#177, #190). */
const LABEL_MEASURE_MS = 100;
/** The measured boxes, read by the frame loop as they are: it looks up and measures nothing itself. */
const labelRects: Rect[] = [];
const labelPool: Rect[] = [];

/** Looks up the fault labels (`⚠` badge and dots) now on screen and caches their boxes. Not for `useFrame`: it allocates. */
function measureLabels(): void {
  let n = 0;
  for (const el of document.querySelectorAll<HTMLElement>('.fx-badge, .fx-dot')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    const slot = labelPool[n] ?? (labelPool[n] = { left: 0, top: 0, right: 0, bottom: 0 });
    slot.left = r.left;
    slot.top = r.top;
    slot.right = r.right;
    slot.bottom = r.bottom;
    n++;
  }
  labelRects.length = n;
  for (let i = 0; i < n; i++) labelRects[i] = labelPool[i]!;
}

/** Client px of a world point, into `out` (no allocation: called every frame). */
function toScreen(
  camera: Camera,
  size: { width: number; height: number; left: number; top: number },
  x: number,
  y: number,
  z: number,
  out: Pt,
) {
  v.set(x, y, z).project(camera);
  // The canvas may not start at the page's corner: the overlay works in client px.
  out.x = size.left + ((v.x + 1) / 2) * size.width;
  out.y = size.top + ((1 - v.y) / 2) * size.height;
}

function GhostLayer() {
  // `shownGhost` builds a new object for a dragged ghost: compare by value, or every store read re-renders forever.
  const ghost = useBuild(useShallow((s) => shownGhost(s.state)));
  const open = useBuild((s) => s.state.open);
  const placed = useStore(selectPlaced);
  const parts = useStore((s) => s.sync.base?.parts ?? 0);
  const blackout = useStore(selectBlackout);
  const waiting = useStore((s) => s.placeWait !== null);
  const safe = useSafeBottom();
  const size = useThree((s) => s.size);
  const insets = useMemo(() => buildInsets(size.width, size.height, safe), [size.width, size.height, safe]);

  const ok = ghost ? placeVerdict(placed, parts, blackout, ghost.cell, ghost.kind) === 'ok' : true;
  // The colour changes with the verdict, never per frame.
  useLayoutEffect(() => {
    GHOST_MATERIAL.color.set(ok ? OK_COLOR : RED_COLOR);
    GHOST_MATERIAL.opacity = waiting ? WAIT_OPACITY : 0.5;
  }, [ok, waiting]);
  useEffect(() => {
    if (open) for (const k of BUILDABLE_KINDS) useGLTF.preload(`/models/${k}.glb`, DRACO);
  }, [open]);

  // The labels' boxes are measured on a timer while a ghost rests; the frame loop only reads the cache.
  const resting = open && ghost !== null;
  useEffect(() => {
    if (!resting) {
      labelRects.length = 0;
      return;
    }
    measureLabels();
    const id = setInterval(measureLabels, LABEL_MEASURE_MS);
    return () => clearInterval(id);
  }, [resting]);

  // While a ghost rests, its screen points follow the camera so the chips and the re-drag stay on it.
  useFrame((state) => {
    const s = useBuild.getState().state;
    const g = s.open && !s.drag ? s.ghost : null;
    if (!g) return;
    const x = g.cell.cx * CELL;
    const z = g.cell.cz * CELL;
    toScreen(state.camera, size, x, GHOST_TOP_Y, z, topPt);
    toScreen(state.camera, size, x, GHOST_ANCHOR_Y, z, buildBridge.anchor);
    toScreen(state.camera, size, x, 0, z, buildBridge.foot);
    const el = buildBridge.chips;
    if (!el) return;
    const box = chipLayout(topPt, buildBridge.foot, insets, buildBridge.chipBox, labelRects);
    if (el === last.el && Math.abs(box.left - last.left) < 0.5 && Math.abs(box.top - last.top) < 0.5) return;
    last.el = el;
    last.left = box.left;
    last.top = box.top;
    el.style.transform = `translate(${box.left}px, ${box.top}px)`;
  });

  if (!ghost) return null;
  return (
    <SceneErrorBoundary fallback={<Footprint cell={ghost.cell} />}>
      <Suspense fallback={<Footprint cell={ghost.cell} />}>
        <GhostModel key={ghost.kind} kind={ghost.kind} cell={ghost.cell} lift={waiting ? WAIT_LIFT : 0} />
      </Suspense>
    </SceneErrorBoundary>
  );
}

function Footprint({ cell }: { cell: Cell }) {
  return (
    <mesh
      position={[cell.cx * CELL, 0.06, cell.cz * CELL]}
      geometry={RING_GEOMETRY}
      material={GHOST_MATERIAL}
      raycast={noRaycast}
    />
  );
}

function GhostModel({ kind, cell, lift }: { kind: BuildKind; cell: Cell; lift: number }) {
  const { scene } = useGLTF(`/models/${kind}.glb`, DRACO);
  const model = useMemo(() => {
    let found: Mesh | null = null;
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      if (!found && o instanceof Mesh) found = o;
    });
    const mesh = found as Mesh | null;
    if (!mesh) return null;
    const position = new Vector3();
    const quaternion = new Quaternion();
    const scale = new Vector3();
    mesh.matrixWorld.decompose(position, quaternion, scale);
    return {
      geometry: mesh.geometry as BufferGeometry,
      position: position.toArray(),
      quaternion: quaternion.toArray(),
      scale: scale.toArray(),
    };
  }, [scene]);
  return (
    <>
      <Footprint cell={cell} />
      {model && (
        <group position={[cell.cx * CELL, PLINTH_HEIGHT + lift, cell.cz * CELL]} scale={LAYOUT[kind].scale}>
          <group
            position={model.position as [number, number, number]}
            quaternion={model.quaternion as [number, number, number, number]}
            scale={model.scale as [number, number, number]}
          >
            <mesh geometry={model.geometry} material={GHOST_MATERIAL} dispose={null} raycast={noRaycast} />
          </group>
        </group>
      )}
    </>
  );
}
