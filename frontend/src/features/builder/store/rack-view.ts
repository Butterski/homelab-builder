import { create } from 'zustand';

// Which rack the rack view beside the canvas shows; null while it is closed.
// The rack card, the properties panel, the command palette and Ctrl/Cmd+Shift+R
// open it; the builder closes it when it unmounts (useCloseDialogsOnLeave), and
// the builder store when the rack is deleted or another build opens.

interface RackViewState {
  rackId: string | null;
  open: (rackId: string) => void;
  close: () => void;
  /** Closes the view when it shows this rack, else opens it on this rack. */
  toggle: (rackId: string) => void;
}

export const useRackView = create<RackViewState>(set => ({
  rackId: null,
  open: rackId => set(state => (state.rackId === rackId ? state : { rackId })),
  close: () => set(state => (state.rackId === null ? state : { rackId: null })),
  toggle: rackId => set(state => ({ rackId: state.rackId === rackId ? null : rackId })),
}));
