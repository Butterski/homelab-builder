import { create } from 'zustand';
import type { FaceMode, ZoomSetting } from '../components/rack-view/rack-view-model';

// Which rack the rack view beside the canvas shows; null while it is closed.
// The rack card, the properties panel, the command palette and R open it; the
// builder closes it when it unmounts (useCloseDialogsOnLeave), and the builder
// store when the rack is deleted or another build opens.
//
// The zoom and faces the owner chose for a rack are kept for the session, so
// opening the same rack again shows it as it was left. Not saved.

export interface RackViewChoice {
  zoom: ZoomSetting;
  faces: FaceMode;
}

interface RackViewState {
  rackId: string | null;
  open: (rackId: string) => void;
  close: () => void;
  /** Closes the view when it shows this rack, else opens it on this rack. */
  toggle: (rackId: string) => void;
  /** What the owner chose last for each rack this session. */
  choices: Record<string, RackViewChoice>;
  remember: (rackId: string, choice: Partial<RackViewChoice>) => void;
}

export const DEFAULT_RACK_VIEW_CHOICE: RackViewChoice = { zoom: { fit: 'overview' }, faces: 'auto' };

export const useRackView = create<RackViewState>(set => ({
  rackId: null,
  open: rackId => set(state => (state.rackId === rackId ? state : { rackId })),
  close: () => set(state => (state.rackId === null ? state : { rackId: null })),
  toggle: rackId => set(state => ({ rackId: state.rackId === rackId ? null : rackId })),
  choices: {},
  remember: (rackId, choice) =>
    set(state => ({
      choices: { ...state.choices, [rackId]: { ...(state.choices[rackId] ?? DEFAULT_RACK_VIEW_CHOICE), ...choice } },
    })),
}));
