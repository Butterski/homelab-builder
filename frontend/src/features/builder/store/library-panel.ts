import { create } from 'zustand';

// Whether the library floating over the canvas is folded to its header. Not
// part of the build, so not in the autosave fingerprint.
//
// `minimized` is the owner's choice (the chevron in its header). The rack view
// folds it too while it leaves the canvas too narrow for the library and the
// properties panel side by side (`makingRoom`); when the view closes or makes
// room again, the owner's choice is what shows.

/** The library (19rem) and the properties panel (20rem), with the canvas's margins between and around them. */
export const LIBRARY_AND_PROPERTIES_PX = 16 + 304 + 16 + 320 + 16;

interface LibraryPanelState {
  minimized: boolean;
  makingRoom: boolean;
  /** The owner folds or unfolds it; unfolding while the rack view had folded it wins over the rack view. */
  setMinimized: (minimized: boolean) => void;
  setMakingRoom: (on: boolean) => void;
}

export const useLibraryPanel = create<LibraryPanelState>(set => ({
  minimized: false,
  makingRoom: false,
  setMinimized: minimized => set({ minimized, makingRoom: false }),
  setMakingRoom: on => set(state => (state.makingRoom === on ? state : { makingRoom: on })),
}));
