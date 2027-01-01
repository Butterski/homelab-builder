import { create } from 'zustand';

// The rack the pointer is over, on the rack card itself or on a device mounted
// in it: that rack's card shows its "Rack view" button while it is. Leaving
// keeps the rack for a moment, so the pointer can cross from a device or the
// rack to the button above it.

/** How long a rack stays hovered after the pointer leaves it. */
const LEAVE_GRACE_MS = 250;

interface RackHoverState {
  rackId: string | null;
  enter: (rackId: string) => void;
  leave: (rackId: string) => void;
}

let leaveTimer: number | undefined;

export const useRackHover = create<RackHoverState>((set, get) => ({
  rackId: null,
  enter: rackId => {
    window.clearTimeout(leaveTimer);
    if (get().rackId !== rackId) set({ rackId });
  },
  leave: rackId => {
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => {
      if (get().rackId === rackId) set({ rackId: null });
    }, LEAVE_GRACE_MS);
  },
}));
