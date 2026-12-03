import { useEffect } from 'react';
import { loadBase } from './net/api';
import { SEEN_TICK_MS, readLastSeen } from './seen';
import { useStore } from './store';
import { startSocket } from './net/socket';
import { BaseCanvas } from './scene/BaseCanvas';
import { BottomStack } from './ui/BottomStack';
import { BuildUi } from './ui/BuildUi';
import { Hud } from './ui/Hud';
import { PartsFlight } from './ui/PartsFlight';
import { Loading } from './ui/Loading';
import { ScreenFlash } from './ui/ScreenFlash';

/**
 * Composition only. Order is paint order: canvas, then overlays on top.
 */
export function App() {
  useEffect(() => {
    void loadBase();
    // `lastSeenAt` and the `새로` marks (012 D.3): the stored time, then visibility, pagehide and the minute tick.
    const store = useStore.getState();
    let storage: Storage | null = null;
    try {
      storage = globalThis.localStorage ?? null;
    } catch {
      // Storage can throw on access (private modes): start with no stored time.
    }
    store.initSeen(readLastSeen(storage), document.visibilityState === 'visible');
    const onVisibility = () => store.setVisible(document.visibilityState === 'visible', performance.now());
    const onPageHide = () => store.pageHide();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    const tick = setInterval(() => store.seenTick(performance.now()), SEEN_TICK_MS);
    const stopSocket = startSocket();
    return () => {
      stopSocket();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      clearInterval(tick);
    };
  }, []);

  return (
    <>
      <BaseCanvas />
      <Loading />
      <Hud />
      <PartsFlight />
      <BottomStack />
      <BuildUi />
      <ScreenFlash />
    </>
  );
}
