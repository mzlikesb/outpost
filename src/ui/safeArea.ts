import { useEffect, useState } from 'react';

/**
 * The bottom safe area (home indicator) in CSS px. `env()` cannot be read from script, so a hidden
 * probe takes it as padding. The camera fit and the overlay both read this, so they agree.
 */
export function useSafeBottom(): number {
  const [safe, setSafe] = useState(0);
  useEffect(() => {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)';
    document.body.appendChild(probe);
    const measure = () => setSafe(parseFloat(getComputedStyle(probe).paddingBottom) || 0);
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      probe.remove();
    };
  }, []);
  return safe;
}
