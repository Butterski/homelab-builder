import { create } from 'zustand';

/**
 * Whether the address plan panel is open. The builder header and the command
 * palette open it; the panel itself is mounted by the builder.
 */
export const useAddressPlanPanel = create<{ open: boolean; setOpen: (open: boolean) => void }>()(
  set => ({
    open: false,
    setOpen: open => set({ open }),
  }),
);
