import { CameraControls } from '@react-three/drei';
import type { CameraControls as CameraControlsImpl } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Box3, PerspectiveCamera, Vector3 } from 'three';
import { cellCenter } from '../../shared/build';
import { useStore } from '../store';
import { useBuild } from '../ui/buildStore';
import { useSafeBottom } from '../ui/safeArea';
import { buildLocks, buildPose } from './buildPose';
import {
  focusPoseAt,
  nearestAzimuth,
  outwardAzimuth,
  MAX_POLAR,
  maxCameraDistance,
  overviewPose,
  overviewReturnPose,
  polarPose,
} from './cameraPath';
import { overviewFov } from './framing';
import { BOUNDS, LAYOUT, OVERVIEW_TARGET } from './layout';

const PHONE = '(max-width: 600px)';

/**
 * One CameraControls: orbit/zoom/pan by hand, smooth focus on the selected module, back to the whole
 * base when nothing is selected. The overview distance and field of view follow the screen shape, so
 * a portrait phone shows all five modules.
 */
export function CameraRig() {
  const controls = useRef<CameraControlsImpl>(null);
  const first = useRef(true);
  const lastSelected = useRef<string | null>(null);
  const lastBuild = useRef(false);
  const savedInput = useRef<{ mouse: object; touches: object } | null>(null);
  const selected = useStore((s) => s.selected);
  const placedSel = useStore((s) =>
    s.selectedPlaced === null ? null : (s.sync.base?.placed.find((p) => p.id === s.selectedPlaced) ?? null),
  );
  // What the camera frames: a base module, or a placed one at its cell centre (C.6, same as selecting a module).
  const placedId = placedSel?.id;
  const placedKind = placedSel?.kind;
  const placedCx = placedSel?.cx;
  const placedCz = placedSel?.cz;
  const focus = useMemo(() => {
    if (selected !== null) return LAYOUT[selected];
    if (placedKind === undefined || placedCx === undefined || placedCz === undefined) return null;
    return { ...cellCenter({ cx: placedCx, cz: placedCz }), focusDistance: LAYOUT[placedKind].focusDistance };
  }, [selected, placedKind, placedCx, placedCz]);
  const focusKey = selected ?? placedId ?? null;
  const buildOpen = useBuild((s) => s.state.open);
  // No camera while a ghost is dragged: a second finger must not turn it (C.3).
  const dragging = useBuild((s) => s.state.drag !== null);
  const safe = useSafeBottom();
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const { fov, maxDistance } = useMemo(() => {
    const f = overviewFov(width / Math.max(1, height));
    return { fov: f, maxDistance: maxCameraDistance(f, width, height) };
  }, [width, height]);

  // The build view (plan 012 C.2): fixed tilt, distance and lift, turning round is all that is left.
  const build = useMemo(
    () => (buildOpen && width > 0 && height > 0 ? buildPose(fov, width, height, safe) : null),
    [buildOpen, fov, width, height, safe],
  );

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    c.setBoundary(new Box3(new Vector3(-BOUNDS, 0, -BOUNDS), new Vector3(BOUNDS, 4, BOUNDS)));
  }, []);

  useEffect(() => {
    const c = controls.current;
    if (!c || width === 0 || height === 0) return;
    const phone = window.matchMedia(PHONE).matches;
    // Animate only when the selection changed; a resize or the first frame jumps.
    const buildChanged = lastBuild.current !== (build !== null);
    const changed = first.current || lastSelected.current !== focusKey || buildChanged;
    const animate = !first.current && (lastSelected.current !== focusKey || buildChanged);
    first.current = false;
    lastSelected.current = focusKey;
    lastBuild.current = build !== null;

    const cam = c.camera;
    if (cam instanceof PerspectiveCamera && cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    // A selection change turns the camera the short way from where it is now: the target, azimuth,
    // polar angle and distance all ease together over one smoothTime. A jump (first frame, resize)
    // snaps to the fixed pose instead.
    if (animate) void c.normalizeRotations();
    const az = c.azimuthAngle;
    // Only rotate is left in the build view; the controls' own buttons come back when it closes.
    if (build && !savedInput.current) {
      savedInput.current = { mouse: { ...c.mouseButtons }, touches: { ...c.touches } };
      const l = buildLocks(build);
      Object.assign(c.mouseButtons, l.mouseButtons);
      Object.assign(c.touches, l.touches);
    } else if (!build && savedInput.current) {
      Object.assign(c.mouseButtons, savedInput.current.mouse);
      Object.assign(c.touches, savedInput.current.touches);
      savedInput.current = null;
    }
    if (build) {
      const t = OVERVIEW_TARGET;
      void c.setFocalOffset(0, -build.lift * build.distance, 0, animate);
      void c.setTarget(t.x, t.y, t.z, animate);
      void c.rotateTo(az, build.polar, animate);
      void c.dollyTo(build.distance, animate);
      return;
    }
    if (focus === null) {
      const t = OVERVIEW_TARGET;
      // Releasing a selection (or the first frame) goes back to the first screen's direction; a resize
      // while looking around keeps the azimuth the player orbited to. The fit distance depends on it.
      const pose = changed
        ? overviewReturnPose(az, fov, width, height)
        : { ...overviewPose(az, fov, width, height), azimuth: az };
      const { dir, distance: dist, lift, azimuth: toAz } = pose;
      const { polar } = polarPose(Math.hypot(dir.x, dir.z), dir.y);
      // A portrait screen lifts the camera so the base rests just above the bottom UI (008 A.2).
      void c.setFocalOffset(0, -lift * dist, 0, animate);
      if (animate) {
        void c.setTarget(t.x, t.y, t.z, true);
        void c.rotateTo(toAz, polar, true);
        void c.dollyTo(dist, true);
        return;
      }
      const len = Math.hypot(dir.x, dir.y, dir.z);
      void c.setLookAt(
        t.x + (dir.x / len) * dist,
        t.y + (dir.y / len) * dist,
        t.z + (dir.z / len) * dist,
        t.x,
        t.y,
        t.z,
        false,
      );
      return;
    }
    const l = focus;
    const f = focusPoseAt(focus, phone);
    void c.setFocalOffset(0, f.offset, 0, animate);
    if (animate) {
      const pref = outwardAzimuth(l.x, l.z, az);
      void c.setTarget(f.target.x, f.target.y, f.target.z, true);
      void c.rotateTo(nearestAzimuth(az, pref), f.polar, true);
      void c.dollyTo(f.distance, true);
      return;
    }
    const len = Math.hypot(l.x, l.z);
    const dx = len > 0.01 ? l.x / len : 0;
    const dz = len > 0.01 ? l.z / len : 1;
    void c.setLookAt(
      l.x + dx * f.horizontal,
      f.height,
      l.z + dz * f.horizontal,
      f.target.x,
      f.target.y,
      f.target.z,
      false,
    );
  }, [focus, focusKey, width, height, fov, build]);

  const lock = build ? buildLocks(build) : null;
  return (
    <CameraControls
      ref={controls}
      makeDefault
      enabled={!dragging}
      minPolarAngle={lock?.minPolarAngle ?? 0}
      maxPolarAngle={lock?.maxPolarAngle ?? MAX_POLAR}
      minDistance={lock?.minDistance ?? 3}
      maxDistance={lock?.maxDistance ?? maxDistance}
      smoothTime={0.35}
    />
  );
}
