import { useEffect, useRef, useState } from 'react';
import { builtAgoText, demolishLabel, demolishProgress, type DemolishEvent } from '../buildRequest';
import { moduleName } from '../modules';
import { selectDemolishFor, selectServerNow, useStore } from '../store';
import { canDemolish } from '../sync';
import { subscribeClock } from './clock';

/**
 * The panel of a module someone built (plan 012 C.6): its name, how long ago it was built and the
 * hold-to-demolish button. Base modules never open this panel, so they have no demolish button.
 */
export function PlacedPanel() {
  const id = useStore((s) => s.selectedPlaced);
  const placed = useStore((s) => s.sync.base?.placed.find((p) => p.id === s.selectedPlaced) ?? null);
  const enabled = useStore((s) => s.selectedPlaced !== null && canDemolish(s.sync, s.connection, s.selectedPlaced));
  const ui = useStore((s) => selectDemolishFor(s, s.selectedPlaced));
  const kind = ui.kind;
  const parts = useStore((s) => s.sync.base?.parts ?? 0);
  const fill = useRef<HTMLSpanElement>(null);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => subscribeClock(setClock), []);
  const serverNow = useStore((s) => selectServerNow(s, clock));

  // While the hold or the wait is on, tick every frame and paint the fill on the element (no React state per frame).
  const busy = kind !== 'idle';
  useEffect(() => {
    if (!busy) return;
    const el = fill.current;
    let raf = 0;
    const loop = () => {
      const now = performance.now();
      useStore.getState().dispatchDemolish({ type: 'tick', now });
      const st = useStore.getState();
      if (el) el.style.transform = `scaleX(${demolishProgress(selectDemolishFor(st, st.selectedPlaced), now)})`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      if (el) el.style.transform = 'scaleX(0)';
    };
  }, [busy]);

  // The hold ends when the tab loses focus or is hidden.
  useEffect(() => {
    const cancel = () => useStore.getState().dispatchDemolish({ type: 'cancel', now: performance.now() });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') cancel();
    };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useStore.getState().pickPlaced(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (id === null || placed === null) return null;
  const dispatch = (event: DemolishEvent) => useStore.getState().dispatchDemolish(event);

  return (
    <aside className="panel" onContextMenu={(e) => e.preventDefault()}>
      <div className="panel-head">
        <h2>{moduleName(placed.kind)}</h2>
        <p className="status ok">{builtAgoText(placed.placedAt, serverNow)}</p>
        <button
          type="button"
          className="panel-close"
          aria-label="닫기"
          onClick={() => useStore.getState().pickPlaced(null)}
        >
          ✕
        </button>
      </div>
      <div className="panel-action">
        <button
          type="button"
          className="repair demolish"
          disabled={!enabled || kind === 'pending'}
          onPointerDown={(e) => {
            if (!enabled || e.button > 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            dispatch({ type: 'press', id, now: performance.now(), allowed: enabled });
          }}
          onPointerUp={() => dispatch({ type: 'release', now: performance.now() })}
          onPointerCancel={() => dispatch({ type: 'cancel', now: performance.now() })}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
            if (!inside) dispatch({ type: 'cancel', now: performance.now() });
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span ref={fill} className="fill" />
          <span className="label">{demolishLabel(ui, parts)}</span>
        </button>
      </div>
    </aside>
  );
}
