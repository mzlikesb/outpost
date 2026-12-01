import { create } from 'zustand';
import { useStore } from '../store';
import {
  BUILDABLE,
  EMPTY_BUILD,
  VERDICT_TEXT,
  place,
  placeVerdict,
  remove,
  parseBuildVariant,
  type BuildState,
  type BuildableId,
  type Cell,
  type PlaceVerdict,
} from './buildLogic';

export type Variant = 'a' | 'b' | 'c';

/** A drag in progress (variant b): a new module off the tray, or a placed one held for the trash. */
export type Drag =
  | { kind: 'new'; type: BuildableId; x: number; y: number; cell: Cell | null }
  | { kind: 'remove'; uid: number; x: number; y: number; overTrash: boolean };

interface BuildStore {
  variant: Variant | null;
  /** Build mode: the grid shows (a, c), the tray shows (b). */
  open: boolean;
  build: BuildState;
  type: BuildableId;
  /** The cell the ghost stands on (a: tapped, c: screen centre). */
  cell: Cell | null;
  selectedUid: number | null;
  drag: Drag | null;
  notice: string | null;
  setOpen: (open: boolean) => void;
  setType: (t: BuildableId) => void;
  setCell: (c: Cell | null) => void;
  /** Variant c: the ghost follows the screen centre; a move of the cell drops a placed module's selection. */
  setCenterCell: (c: Cell) => void;
  selectPlaced: (uid: number | null) => void;
  setDrag: (d: Drag | null) => void;
  /** Builds `type` on `cell` against the server's count, or sets the notice with why not. Returns whether it built. */
  tryPlace: (type: BuildableId, cell: Cell) => boolean;
  tryRemove: (uid: number) => boolean;
  clearNotice: () => void;
}

const serverParts = () => useStore.getState().sync.base?.parts ?? 0;

export const useBuild = create<BuildStore>((set, get) => ({
  variant: typeof window === 'undefined' ? null : parseBuildVariant(window.location.search),
  open: false,
  build: EMPTY_BUILD,
  type: BUILDABLE[0],
  cell: null,
  selectedUid: null,
  drag: null,
  notice: null,
  setOpen: (open) => set({ open, cell: null, selectedUid: null, drag: null, notice: null }),
  setType: (type) => set({ type }),
  setCell: (cell) => set({ cell, selectedUid: null, notice: null }),
  setCenterCell: (c) => {
    const prev = get().cell;
    if (prev && prev.cx === c.cx && prev.cz === c.cz) return;
    set({ cell: c, selectedUid: prev === null ? get().selectedUid : null });
  },
  selectPlaced: (uid) => set({ selectedUid: uid, cell: null, notice: null }),
  setDrag: (drag) => set({ drag }),
  tryPlace: (type, cell) => {
    const next = place(get().build, serverParts(), type, cell);
    if (!next) {
      set({ notice: VERDICT_TEXT[placeVerdict(get().build, serverParts(), cell)] });
      return false;
    }
    set({ build: next, cell: null, notice: null });
    return true;
  },
  tryRemove: (uid) => {
    const next = remove(get().build, serverParts(), uid);
    if (!next) return false;
    set({ build: next, selectedUid: null, notice: null });
    return true;
  },
  clearNotice: () => set({ notice: null }),
}));

/** The ghost's verdict for a cell right now (read by the scene and the sheet). */
export function verdictFor(cell: Cell): PlaceVerdict {
  return placeVerdict(useBuild.getState().build, serverParts(), cell);
}
