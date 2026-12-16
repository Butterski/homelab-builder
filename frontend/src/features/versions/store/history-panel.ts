import { create } from 'zustand';

/**
 * Whether the version history is open. The builder header and the command
 * palette open it; the dialog itself is mounted by the builder.
 */
export const useHistoryPanel = create<{ open: boolean; setOpen: (open: boolean) => void }>()(set => ({
  open: false,
  setOpen: open => set({ open }),
}));
