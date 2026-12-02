import { create } from 'zustand';
import { initialBuild, reduceBuild, type BuildEvent, type BuildState } from './build';

interface BuildStore {
  state: BuildState;
  dispatch: (event: BuildEvent) => void;
}

/** The build tray and drag state (`build.ts`), shared by the overlay and the scene. */
export const useBuild = create<BuildStore>((set, get) => ({
  state: initialBuild,
  dispatch: (event) => {
    const next = reduceBuild(get().state, event);
    if (next !== get().state) set({ state: next });
  },
}));
