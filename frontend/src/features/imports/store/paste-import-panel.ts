import { create } from 'zustand';

/**
 * Whether the import dialog is open. The project menu and the command palette
 * open it; the dialog itself is mounted by the builder.
 */
export const usePasteImportPanel = create<{ open: boolean; setOpen: (open: boolean) => void }>()(set => ({
  open: false,
  setOpen: open => set({ open }),
}));
