import { bottomStack, hintVisible } from '../feedback';
import { selectAnyFault, useStore } from '../store';
import { Hint } from './Hint';
import { STACK_SIDE_PX, hintInStack, stackPad } from './build';
import { useBuild } from './buildStore';
import { Panel } from './Panel';
import { PlacedPanel } from './PlacedPanel';
import { RecordPanel } from './RecordPanel';
import { Toast } from './Toast';
import { useSyncExternalStore } from 'react';

/** The phone breakpoint `CameraRig` and `build.css` use. */
const PHONE: MediaQueryList | null =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(max-width: 600px)')
    : null;
const onPhoneChange = (cb: () => void) => {
  PHONE?.addEventListener('change', cb);
  return () => PHONE?.removeEventListener('change', cb);
};
const isPhone = () => PHONE?.matches ?? false;

/**
 * Bottom of the screen: panel > toast > hint (plan 005 D.12, `feedback.bottomStack`). The first
 * item sits on the edge; the rest stack upward, so a toast or hint never covers the panel.
 */
export function BottomStack() {
  const hasPanel = useStore((s) => s.selected !== null || s.historyOpen || s.selectedPlaced !== null);
  const history = useStore((s) => s.historyOpen);
  const placed = useStore((s) => s.selectedPlaced !== null);
  const buildOpen = useBuild((b) => b.state.open);
  const dragging = useBuild((b) => b.state.drag !== null);
  const toggleShown = !hasPanel && !dragging;
  const toast = useStore((s) => s.feedback.toast);
  const hint = useStore((s) => hintVisible(selectAnyFault(s), s.feedback, s.loaded));
  const phone = useSyncExternalStore(onPhoneChange, isPhone, () => false);
  // While building, the hint would sit over the near row of cells; toasts still show (answers to [짓기]).
  // On a phone a toast takes the hint's place beside [건설] (neon #176).
  const items = bottomStack({
    panel: hasPanel,
    toast: toast !== null,
    hint: hintInStack({ hint, buildOpen, toast: toast !== null, phone }),
  });
  if (items.length === 0) return null;
  const pad = stackPad({ buildOpen, toggleShown });
  return (
    <div
      className="bottom-stack"
      style={{
        paddingBottom: `calc(12px + env(safe-area-inset-bottom) + ${pad.bottom}px)`,
        paddingLeft: STACK_SIDE_PX,
        paddingRight: pad.right || STACK_SIDE_PX,
      }}
    >
      {items.map((item) => {
        if (item === 'panel') {
          if (history) return <RecordPanel key="record" />;
          return placed ? <PlacedPanel key="placed" /> : <Panel key="panel" />;
        }
        if (item === 'toast') return toast && <Toast key="toast" toast={toast} />;
        return <Hint key="hint" />;
      })}
    </div>
  );
}
