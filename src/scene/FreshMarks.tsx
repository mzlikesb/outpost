import { Html } from '@react-three/drei';
import { useEffect, useState } from 'react';
import { LAYOUT, MODEL_BOUNDS } from './layout';
import { PLINTH_HEIGHT, placedTransform } from './placed';
import { freshShown, freshTickDelay } from '../seen';
import { selectPlaced, selectReady, useStore } from '../store';
import { LABEL_WRAPPER_STYLE } from './fx/labelRules';
import './fx/fx.css';

/** World units between a model's top and the foot of the mark. */
const MARK_LIFT = 0.5;

/**
 * A small `새로` over each module built while this tab was away (plan 012 D.3), for `FRESH_MS`. No draw
 * call. Hidden until the scene and base are in. A timer re-renders when the soonest mark ends.
 */
export function FreshMarks() {
  const fresh = useStore((s) => s.seen);
  const list = useStore(selectPlaced);
  const ready = useStore(selectReady);
  // The time the marks are judged at: moved when the soonest one ends.
  const [now, setNow] = useState(0);
  // Re-armed on every change and every end, for the soonest mark still showing (ended ones stay in `fresh`).
  useEffect(() => {
    const wait = freshTickDelay(fresh, now, performance.now());
    if (wait === null) return;
    const id = setTimeout(() => setNow(performance.now()), wait + 20);
    return () => clearTimeout(id);
  }, [fresh, now]);
  if (!ready) return null;
  return (
    <>
      {freshShown(fresh, list, now).map((m) => {
        const t = placedTransform(m);
        const top = PLINTH_HEIGHT + MODEL_BOUNDS[m.kind].height * LAYOUT[m.kind].scale;
        return (
          <Html key={m.id} position={[t.x, top + MARK_LIFT, t.z]} style={LABEL_WRAPPER_STYLE} zIndexRange={[0, 0]}>
            <div className="fx-new">새로</div>
          </Html>
        );
      })}
    </>
  );
}
