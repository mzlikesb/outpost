import { useEffect } from 'react';
import { moduleName } from '../modules';
import { useStore } from '../store';
import { BUILDABLE, MAX_PLACED, effectiveParts, snapToCell, VERDICT_TEXT, placeVerdict } from './buildLogic';
import { useBuild } from './buildStore';
import { ground } from './groundPick';
import './build.css';

const LABEL = { a: '건설 안 A · 빈 칸 탭', b: '건설 안 B · 끌어놓기', c: '건설 안 C · 건설 모드' } as const;
const SHORT: Record<(typeof BUILDABLE)[number], string> = { oxygen: '산소', comms: '통신' };

/** The HTML half of the base expansion comparison (`?build=a|b|c`): label, build button, sheet or tray. */
export function BuildUi() {
  const variant = useBuild((s) => s.variant);
  const open = useBuild((s) => s.open);
  const notice = useBuild((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => useBuild.getState().clearNotice(), 2600);
    return () => window.clearTimeout(t);
  }, [notice]);
  if (!variant) return null;
  return (
    <>
      <div className="build-label">{LABEL[variant]}</div>
      <button
        type="button"
        className={`build-toggle${open ? ' build-toggle-on' : ''}`}
        onClick={() => {
          useStore.getState().select(null);
          useBuild.getState().setOpen(!open);
        }}
      >
        {open ? '건설 닫기' : '건설'}
      </button>
      {open && variant === 'b' ? <Tray /> : null}
      {open && variant !== 'b' ? <Sheet variant={variant} /> : null}
      {variant === 'b' && <DragLayer />}
    </>
  );
}

function TypePicker() {
  const type = useBuild((s) => s.type);
  return (
    <div className="build-types" role="group" aria-label="모듈 고르기">
      {BUILDABLE.map((t) => (
        <button
          key={t}
          type="button"
          className={`build-type${type === t ? ' build-type-on' : ''}`}
          onClick={() => useBuild.getState().setType(t)}
        >
          {moduleName(t)}
        </button>
      ))}
    </div>
  );
}

/** Variants a and c: a bottom sheet. A selected placed module offers 철거; otherwise 짓기 on the ghost's cell. */
function Sheet({ variant }: { variant: 'a' | 'c' }) {
  const cell = useBuild((s) => s.cell);
  const type = useBuild((s) => s.type);
  const selected = useBuild((s) => s.selectedUid);
  const build = useBuild((s) => s.build);
  const notice = useBuild((s) => s.notice);
  const parts = useStore((s) => s.sync.base?.parts ?? 0);
  const left = effectiveParts(parts, build.delta);
  const verdict = cell ? placeVerdict(build, parts, cell) : null;
  const sel = build.placed.find((p) => p.uid === selected);
  return (
    <div className="build-sheet" role="region" aria-label="건설">
      {sel ? (
        <>
          <div className="build-row">
            <span className="build-title">{moduleName(sel.type)}</span>
            <span className="build-sub">철거하면 부품 +1</span>
          </div>
          <button
            type="button"
            className="build-go build-go-remove"
            onClick={() => useBuild.getState().tryRemove(sel.uid)}
          >
            철거
          </button>
        </>
      ) : (
        <>
          <TypePicker />
          <div className="build-sub build-info">
            {notice ??
              (cell
                ? verdict === 'ok'
                  ? `부품 ${left}개 · 짓기 −1 · ${build.placed.length}/${MAX_PLACED}`
                  : VERDICT_TEXT[verdict!]
                : variant === 'a'
                  ? '빈 칸을 눌러 자리를 골라요'
                  : '화면을 끌어 자리를 옮겨요')}
          </div>
          <button
            type="button"
            className="build-go"
            disabled={!cell}
            aria-disabled={verdict !== 'ok'}
            data-blocked={verdict !== null && verdict !== 'ok'}
            onClick={() => cell && useBuild.getState().tryPlace(type, cell)}
          >
            {variant === 'a' ? '짓기' : '여기에 짓기'}
          </button>
        </>
      )}
    </div>
  );
}

/** Variant b: a tray of tiles to drag onto the ground, and the trash a long-pressed module is dragged to. */
function Tray() {
  const drag = useBuild((s) => s.drag);
  const build = useBuild((s) => s.build);
  const notice = useBuild((s) => s.notice);
  const parts = useStore((s) => s.sync.base?.parts ?? 0);
  return (
    <div className="build-tray" role="region" aria-label="건설 트레이">
      <div className="build-sub build-info">
        {notice ?? `부품 ${effectiveParts(parts, build.delta)}개 · 끌어서 놓아요 · 길게 눌러 끌면 철거`}
      </div>
      <div className="build-tiles">
        {BUILDABLE.map((t) => (
          <button
            key={t}
            type="button"
            className="build-tile"
            onPointerDown={(e) => {
              e.preventDefault();
              useBuild.getState().setDrag({ kind: 'new', type: t, x: e.clientX, y: e.clientY, cell: null });
              useBuild.getState().setType(t);
            }}
          >
            <span className="build-tile-name">{SHORT[t]}</span>
            <span className="build-tile-cost">−1</span>
          </button>
        ))}
        <div
          className={`build-tile build-trash${drag?.kind === 'remove' ? ' build-trash-live' : ''}${drag?.kind === 'remove' && drag.overTrash ? ' build-trash-over' : ''}`}
          data-trash="1"
        >
          <span className="build-tile-name">철거</span>
          <span className="build-tile-cost">+1</span>
        </div>
      </div>
    </div>
  );
}

/** Follows the finger while a drag runs, and does the placing or tearing down when it lets go. */
function DragLayer() {
  const drag = useBuild((s) => s.drag);
  const active = drag !== null;
  useEffect(() => {
    if (!active) return;
    const move = (e: PointerEvent) => {
      const d = useBuild.getState().drag;
      if (!d) return;
      if (d.kind === 'new') {
        const p = ground.pick?.(e.clientX, e.clientY);
        useBuild.getState().setDrag({ ...d, x: e.clientX, y: e.clientY, cell: p ? snapToCell(p.x, p.z) : null });
      } else {
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-trash]') != null;
        useBuild.getState().setDrag({ ...d, x: e.clientX, y: e.clientY, overTrash: over });
      }
    };
    const up = () => {
      const s = useBuild.getState();
      const d = s.drag;
      if (d?.kind === 'new' && d.cell) s.tryPlace(d.type, d.cell);
      else if (d?.kind === 'remove' && d.overTrash) s.tryRemove(d.uid);
      s.setDrag(null);
      if (ground.controls) ground.controls.enabled = true;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [active]);
  if (!drag) return null;
  // Lifted above the finger so the ghost under it stays visible.
  return (
    <div className="build-float" style={{ left: drag.x, top: drag.y - 56 }}>
      {drag.kind === 'new' ? moduleName(drag.type) : '철거'}
    </div>
  );
}
