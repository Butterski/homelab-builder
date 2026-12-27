import { create } from 'zustand';

/** Marks the inputs of the table's cell editors: Escape there cancels the edit, not the dialog. */
export const CELL_EDITOR_ATTRIBUTE = 'data-cell-editor';

/**
 * Whether the table view is open. The builder header and the command palette
 * open it; the panel itself is mounted by the builder.
 */
export const useTableViewPanel = create<{ open: boolean; setOpen: (open: boolean) => void }>()(set => ({
  open: false,
  setOpen: open => set({ open }),
}));
