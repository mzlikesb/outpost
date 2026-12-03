import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { clearPanelsForBuild } from './buildPanels';
import { CELL, freeCells, placeVerdict, snapToCell, type BuildKind } from '../../shared/build';
import { moduleName } from '../modules';
import { buildBridge } from '../scene/buildBridge';
import { actOnTap, pieceOnScreen } from '../scene/sceneTap';
import { tapTarget } from '../scene/tapPick';
import { selectBlackout, selectCanBuild, selectPlaced, useStore } from '../store';
import {
  MISS_MS,
  TILE_COST,
  missReason,
  slotLine,
  buildToggleShown,
  cleanupFor,
  dragLineCell,
  trayMeta,
  trayNotice,
  verdictText,
  type BuildWatch,
} from './build';
import { NUDGE_GLOW_MS } from '../buildNudge';
import { useBuild } from './buildStore';
import {
  BAND_HEIGHT_PX,
  CHIP_GAP,
  CHIP_H,
  CHIP_W,
  aimPoint,
  buildInsets,
  chipRects,
  dragStarted,
  flickDrag,
  inCancelBand,
  regrabHit,
  regrabPoint,
  releaseOutcome,
  swallowClick,
  type Pt,
} from './buildGesture';
import { useSafeBottom } from './safeArea';
import './build.css';

/** When the last drag ended (`performance.now()`), for `swallowClick`. */
let clickArmedAt: number | null = null;

const KINDS: readonly BuildKind[] = ['oxygen', 'comms'];
/** How long a cancelled tile's spring-back plays (`build.css`). */
const SPRING_MS = 250;

/** What the server would say about `cell` right now, from the live store. */
function liveVerdict(kind: BuildKind, cell: { cx: number; cz: number }) {
  const s = useStore.getState();
  return placeVerdict(selectPlaced(s), s.sync.base?.parts ?? 0, selectBlackout(s), cell, kind);
}

function pickCell(p: Pt) {
  const g = buildBridge.pick(p.x, p.y);
  return g ? snapToCell(g.x, g.z) : null;
}

/** True for `NUDGE_GLOW_MS` after the build nudge showed (`buildNudgeAt`, `performance.now()`). */
function useNudgeGlow(nudgeAt: number | null): boolean {
  // The nudge whose glow is over (by its time), so no setState runs during render or straight in an effect.
  const [over, setOver] = useState<number | null>(null);
  useEffect(() => {
    if (nudgeAt === null) return;
    const id = setTimeout(() => setOver(nudgeAt), Math.max(0, nudgeAt + NUDGE_GLOW_MS - performance.now()));
    return () => clearTimeout(id);
  }, [nudgeAt]);
  return nudgeAt !== null && over !== nudgeAt;
}

const readViewport = () => ({ w: document.documentElement.clientWidth, h: document.documentElement.clientHeight });

function useViewport() {
  const [vp, setVp] = useState(readViewport);
  useEffect(() => {
    const on = () => setVp(readViewport);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vp;
}

/**
 * The build UI (plan 012 C.1-C.4): the [건설] button, the tray, the drag with its cancel band, and the
 * resting ghost's [짓기]/[취소]. [짓기] sends the one `place` (`store.sendPlace`); the answer comes back through the store.
 */
export function BuildUi() {
  const { open, drag, ghost, hint, miss } = useBuild((s) => s.state);
  const dispatch = useBuild((s) => s.dispatch);
  const canBuild = useStore(selectCanBuild);
  const loaded = useStore((s) => s.loaded);
  const hasBase = useStore((s) => s.sync.base !== null);
  const panel = useStore((s) => s.selected !== null || s.historyOpen || s.selectedPlaced !== null);
  const waiting = useStore((s) => s.placeWait !== null);
  const [spring, setSpring] = useState<BuildKind | null>(null);
  const parts = useStore((s) => s.sync.base?.parts ?? 0);
  const placed = useStore(selectPlaced);
  const blackout = useStore(selectBlackout);
  const nudgeAt = useStore((s) => s.buildNudgeAt);
  const glow = useNudgeGlow(nudgeAt);
  const safe = useSafeBottom();
  const vp = useViewport();
  const insets = useMemo(() => buildInsets(vp.w, vp.h, safe), [vp.w, vp.h, safe]);
  const insetsRef = useRef(insets);
  useEffect(() => {
    insetsRef.current = insets;
  }, [insets]);
  const line = useRef<SVGLineElement>(null);
  const band = useRef<HTMLDivElement>(null);

  // A panel opening, building turning impossible or the tab hiding ends what is in the air.
  useEffect(() => {
    const watch = (): BuildWatch => {
      const s = useStore.getState();
      return {
        panel: s.selected !== null || s.historyOpen || s.selectedPlaced !== null,
        canBuild: selectCanBuild(s),
        visible: document.visibilityState === 'visible',
      };
    };
    let prev = watch();
    const check = () => {
      const next = watch();
      const event = cleanupFor(prev, next);
      prev = next;
      if (event) useBuild.getState().dispatch({ type: event });
    };
    const unsub = useStore.subscribe(check);
    document.addEventListener('visibilitychange', check);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  // A missed drop's line goes after `MISS_MS`; the hint stays until a drag starts.
  useEffect(() => {
    if (!miss) return;
    const t = setTimeout(() => dispatch({ type: 'missDone' }), MISS_MS);
    return () => clearTimeout(t);
  }, [miss, dispatch]);

  // The click after a drag ends is not a tap on the scene (QA #172).
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (!swallowClick(clickArmedAt, performance.now())) return;
      clickArmedAt = null;
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('click', click, true);
    return () => window.removeEventListener('click', click, true);
  }, []);

  const resting = open && ghost !== null && drag === null && !waiting;

  // Re-drag (C.4): a press near the resting ghost moves it; the camera and the scene never see it.
  useEffect(() => {
    if (!resting) return;
    const down = (e: PointerEvent) => {
      if (e.target !== buildBridge.canvas || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const start = { x: e.clientX, y: e.clientY };
      const chips = buildBridge.chips ? chipRects(buildBridge.chipBox) : [];
      if (!regrabHit(start, buildBridge.anchor, chips)) return;
      e.stopPropagation();
      e.preventDefault();
      const foot = { x: buildBridge.foot.x, y: buildBridge.foot.y };
      const id = e.pointerId;
      let started = false;
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        ev.stopPropagation();
        const at = { x: ev.clientX, y: ev.clientY };
        // A press on the ghost is a tap until it moves (QA 012-3a): the piece under it is still pickable.
        if (!started) {
          if (!dragStarted(start, at)) return;
          started = true;
          useBuild.getState().dispatch({ type: 'regrab' });
        }
        if (!useBuild.getState().state.drag) return end();
        useBuild.getState().dispatch({ type: 'aim', cell: pickCell(regrabPoint(foot, start, at)) });
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        ev.stopPropagation();
        end();
        if (!started) {
          // The click that follows would reach R3F with the hits of an older press (#172): eat it too.
          clickArmedAt = performance.now();
          const el = buildBridge.canvas;
          if (el && ev.type === 'pointerup') {
            actOnTap(
              tapTarget([], pieceOnScreen(ev.clientX, ev.clientY, el, performance.now())),
              ev.clientX,
              ev.clientY,
            );
          }
          return;
        }
        clickArmedAt = performance.now();
        useBuild.getState().dispatch({ type: 'release', outcome: 'drop' });
      };
      const end = () => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', up, true);
      };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', up, true);
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [resting]);

  const notice = trayNotice({ parts, placedCount: placed.length, freeCount: freeCells(placed).length, blackout });

  const toggle = () => {
    clearPanelsForBuild(useStore.getState());
    dispatch({ type: 'toggle' });
  };

  // Straight from the move handler: the line and the band's glow follow the finger without a render.
  const showDrag = (finger: Pt | null, cell: { cx: number; cz: number } | null) => {
    band.current?.classList.toggle('is-hot', !!finger && inCancelBand(finger, insetsRef.current.bandTop));
    const el = line.current;
    if (!el) return;
    const foot = finger && cell ? buildBridge.project(cell.cx * CELL, 0, cell.cz * CELL) : null;
    if (!finger || !foot) {
      el.style.display = 'none';
      return;
    }
    el.setAttribute('x1', String(finger.x));
    el.setAttribute('y1', String(finger.y));
    el.setAttribute('x2', String(foot.x));
    el.setAttribute('y2', String(foot.y));
    el.style.display = '';
  };

  const onTileDown = (e: ReactPointerEvent<HTMLElement>, kind: BuildKind) => {
    if (notice || useBuild.getState().state.drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const id = e.pointerId;
    const type = e.pointerType;
    const start = { x: e.clientX, y: e.clientY };
    let started = false;
    try {
      e.currentTarget.setPointerCapture(id);
    } catch {
      // Capture is a nicety; the window listeners carry the drag.
    }
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      showDrag(null, null);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const store = useBuild.getState();
      // The tab hid mid-drag: the state is already clear.
      if (started && !store.state.drag) return end();
      const finger = { x: ev.clientX, y: ev.clientY };
      if (!started) {
        if (!dragStarted(start, finger)) return;
        started = true;
        store.dispatch({ type: 'dragStart', kind });
      }
      const cell = pickCell(aimPoint(finger, type));
      store.dispatch({ type: 'aim', cell });
      // The reducer's cell, not the raw pick: off the table the line hides with the ghost.
      showDrag(finger, dragLineCell(useBuild.getState().state));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      end();
      const store = useBuild.getState();
      const finger = { x: ev.clientX, y: ev.clientY };
      // A quick flick with no move in between is a drag all the same (#176 playtest).
      const flick = ev.type === 'pointerup' && flickDrag(started, start, finger);
      if (flick) store.dispatch({ type: 'dragStart', kind });
      if (!started && !flick) return store.dispatch({ type: 'shortTap' });
      clickArmedAt = performance.now();
      // Judge at the release point: the last move may be a while back.
      if (ev.type === 'pointerup') store.dispatch({ type: 'aim', cell: pickCell(aimPoint(finger, type)) });
      const d = useBuild.getState().state.drag;
      if (!d) return;
      const r = buildBridge.canvas?.getBoundingClientRect();
      const inCanvas = !!r && finger.x >= r.left && finger.x <= r.right && finger.y >= r.top && finger.y <= r.bottom;
      const verdict = d.cell ? liveVerdict(d.kind, d.cell) : null;
      const outcome =
        ev.type === 'pointercancel'
          ? 'cancel'
          : releaseOutcome({ finger, inCanvas, bandTop: insetsRef.current.bandTop, verdict });
      // Why it did not land, over the tray (#176 playtest: "nothing happened").
      const why =
        outcome === 'cancel'
          ? missReason({
              finger,
              inCanvas,
              bandTop: insetsRef.current.bandTop,
              cancelled: ev.type === 'pointercancel',
              cell: d.cell,
              verdict,
            })
          : null;
      store.dispatch({ type: 'release', outcome, miss: why });
      // A cancelled drag: the tile springs back into the tray.
      if (outcome === 'cancel') {
        setSpring(kind);
        setTimeout(() => setSpring(null), SPRING_MS);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const newDrag = drag?.mode === 'new';
  const restingVerdict = resting && ghost ? verdictText(liveVerdict(ghost.kind, ghost.cell)) : null;
  const dragVerdict = drag?.cell ? verdictText(liveVerdict(drag.kind, drag.cell)) : null;
  const slot = slotLine({ notice, miss, hint, resting: restingVerdict });

  return (
    <>
      {buildToggleShown({ loaded, hasBase, dragging: drag !== null }) && (
        <button
          type="button"
          // A panel covers the bottom row on a phone only; on a wide screen [건설] stays and closes it (#174 playtest).
          className={`build-toggle${open ? ' is-on' : ''}${panel ? ' has-panel' : ''}${glow && !open ? ' is-nudge' : ''}`}
          aria-pressed={open}
          disabled={!canBuild}
          onClick={toggle}
        >
          {open ? '닫기' : '건설'}
        </button>
      )}
      {open && (
        <div className={`build-tray${newDrag ? ' is-dragging' : ''}`}>
          <span className="build-meta">{trayMeta(placed.length)}</span>
          {KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              className={spring === kind ? 'build-tile is-spring' : 'build-tile'}
              disabled={notice !== null || waiting}
              onPointerDown={(e) => onTileDown(e, kind)}
              onContextMenu={(e) => e.preventDefault()}
            >
              <KindIcon kind={kind} />
              <span>{moduleName(kind)}</span>
              <span className="build-cost">{TILE_COST}</span>
            </button>
          ))}
        </div>
      )}
      {open && !newDrag && slot && (
        <div className="build-slot">
          {slot.fetch ? (
            <button
              type="button"
              className="build-pill"
              onClick={() => {
                dispatch({ type: 'close' });
                useStore.getState().fetchParts(Date.now());
              }}
            >
              {slot.text}
            </button>
          ) : (
            <span className="build-pill">{slot.text}</span>
          )}
        </div>
      )}
      {newDrag && (
        <>
          {dragVerdict && <div className="build-reason">{dragVerdict}</div>}
          <div className="build-band" ref={band} style={{ bottom: safe, height: BAND_HEIGHT_PX }}>
            여기로 되돌리면 취소
          </div>
        </>
      )}
      {newDrag && (
        <svg className="build-line" aria-hidden="true">
          <line ref={line} style={{ display: 'none' }} />
        </svg>
      )}
      {resting && ghost && (
        <div
          className="build-chips"
          ref={(el) => {
            buildBridge.chips = el;
          }}
          style={{ gap: CHIP_GAP }}
        >
          <button
            type="button"
            className="build-chip is-primary"
            style={{ width: CHIP_W, height: CHIP_H }}
            disabled={liveVerdict(ghost.kind, ghost.cell) !== 'ok'}
            onClick={() => useStore.getState().sendPlace(ghost.kind, ghost.cell, performance.now())}
          >
            짓기
          </button>
          <button
            type="button"
            className="build-chip"
            style={{ width: CHIP_W, height: CHIP_H }}
            onClick={() => dispatch({ type: 'discard' })}
          >
            취소
          </button>
        </div>
      )}
    </>
  );
}

/** Single-colour silhouettes drawn in code: a squat capsule tank, a mast with a dish. */
function KindIcon({ kind }: { kind: BuildKind }) {
  return (
    <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true" fill="currentColor">
      {kind === 'oxygen' ? (
        <>
          <rect x="4" y="11" width="24" height="15" rx="7.5" />
          <rect x="13" y="6" width="6" height="6" rx="1.5" />
        </>
      ) : (
        <>
          <rect x="15" y="16" width="2.4" height="12" />
          <rect x="10" y="27" width="12" height="2.4" rx="1" />
          <path d="M5 8a11 11 0 0 0 22 0z" />
          <circle cx="16" cy="4.5" r="2" />
        </>
      )}
    </svg>
  );
}
