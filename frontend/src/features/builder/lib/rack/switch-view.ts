import { toast } from 'sonner';
import { useBuilderStore, type RackSwitch } from '../../store/builder-store';

// Redrawing classic racks to scale, from wherever it is offered: the classic
// rack card, its properties panel, the rack view, the command palette and the
// What's new notice. A redraw is one undo step; the toast says what moved and
// offers Undo.

function announce(result: RackSwitch) {
  if ('error' in result) {
    toast.error(result.error);
    return;
  }
  toast.success(result.message, {
    action: { label: 'Undo', onClick: () => useBuilderStore.getState().undo() },
  });
}

/** Redraws one classic rack to scale. */
export function redrawToScale(rackId: string): void {
  announce(useBuilderStore.getState().migrateRack(rackId));
}

/** Redraws every classic rack of the open build to scale. */
export function redrawAllToScale(): void {
  announce(useBuilderStore.getState().migrateAllRacks());
}
