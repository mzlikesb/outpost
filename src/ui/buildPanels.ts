/** The store actions [건설] uses to clear every panel before the tray opens. */
export interface PanelActions {
  select: (id: null) => void;
  pickPlaced: (id: null) => void;
  openHistory: (open: boolean) => void;
}

/**
 * Entering (or leaving) build mode closes the base-module panel, the placed-module panel and the
 * record panel (plan 012 C.2). On a wide screen [건설] stays visible with a panel open, so any of the
 * three can be open when it is pressed.
 */
export function clearPanelsForBuild(s: PanelActions): void {
  s.select(null);
  s.pickPlaced(null);
  s.openHistory(false);
}
