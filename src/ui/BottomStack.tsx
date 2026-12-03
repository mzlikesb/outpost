import { bottomStack, hintVisible } from '../feedback';
import { selectAnyFault, useStore } from '../store';
import { Hint } from './Hint';
import { stackPad } from './build';
import { useBuild } from './buildStore';
import { Panel } from './Panel';
import { PlacedPanel } from './PlacedPanel';
import { RecordPanel } from './RecordPanel';
import { Toast } from './Toast';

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
  // While building, the hint would sit over the near row of cells; toasts still show (answers to [짓기]).
  const items = bottomStack({ panel: hasPanel, toast: toast !== null, hint: hint && !buildOpen });
  if (items.length === 0) return null;
  const pad = stackPad({ buildOpen, toggleShown });
  return (
    <div
      className="bottom-stack"
      style={{
        paddingBottom: `calc(12px + env(safe-area-inset-bottom) + ${pad.bottom}px)`,
        paddingRight: pad.right || undefined,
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
