import { useEffect, useState } from 'react';
import { PLACED_RADIUS, cellCenter } from '../../shared/build';
import { DROP_MS, newFx } from '../buildFx';
import { useStore } from '../store';
import { RingPing } from './fx/Rings';
import { Sparks } from './fx/Sparks';

interface Play {
  x: number;
  z: number;
  dust: number;
  ping: number;
}

const START: Play = { x: 0, z: 0, dust: 0, ping: 0 };

/**
 * Dust and a ground ripple where a module lands or is demolished (plan 012 D.1, D.2): one `Sparks` and
 * one `RingPing`, moved to the newest event's cell (+2 draw calls only while they play). The ripple is
 * for someone else's module; mine only kicks up dust. Events already in the list at mount never play.
 */
export function BuildFx() {
  const [play, setPlay] = useState(START);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const dust = () => setPlay((p) => ({ ...p, dust: p.dust + 1 }));
    const off = useStore.subscribe((s, prev) => {
      const f = newFx(prev.buildFx, s.buildFx).at(-1);
      if (!f) return;
      const c = cellCenter(f.module);
      setPlay((p) => ({ x: c.x, z: c.z, dust: p.dust, ping: f.mine ? p.ping : p.ping + 1 }));
      clearTimeout(timer);
      // A landing kicks up dust when it touches down.
      if (f.type === 'land') timer = setTimeout(dust, DROP_MS);
      else dust();
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);
  return (
    <group position={[play.x, 0, play.z]}>
      <Sparks radius={PLACED_RADIUS} height={0.6} token={play.dust} />
      <RingPing radius={PLACED_RADIUS} token={play.ping} />
    </group>
  );
}
