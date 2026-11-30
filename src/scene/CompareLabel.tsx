import { AO_LEVEL, COMPARE_ACTIVE, DPR_CAP } from './compare';
import { useQuality } from './qualityStore';

/** Bottom-left label for screenshot comparison (#134). Only with `?dprcap` or `?ao`. */
export function CompareLabel() {
  const dpr = useQuality((s) => s.dpr);
  if (!COMPARE_ACTIVE) return null;
  return (
    <div
      style={{
        position: 'fixed',
        left: 8,
        bottom: 8,
        padding: '2px 6px',
        font: '11px/1.3 monospace',
        color: '#fff',
        background: 'rgba(0,0,0,0.6)',
        pointerEvents: 'none',
        zIndex: 50,
      }}
    >
      dprcap {DPR_CAP} · ao {AO_LEVEL} · dpr {dpr}
    </div>
  );
}
