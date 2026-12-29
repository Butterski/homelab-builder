import { toast } from 'sonner';
import { useBuilderStore, type RackSwitch } from '../../store/builder-store';

// Switching classic racks to the new rack view, from wherever it is offered:
// the classic rack card, its properties panel, the rack view, the command
// palette and the What's new notice. The switch is one undo step; the toast
// says what moved and offers Undo, the only way back.

function announce(result: RackSwitch) {
  if ('error' in result) {
    toast.error(result.error);
    return;
  }
  toast.success(result.message, {
    action: { label: 'Undo', onClick: () => useBuilderStore.getState().undo() },
  });
}

/** Switches one classic rack to the new view. */
export function switchToNewView(rackId: string): void {
  announce(useBuilderStore.getState().migrateRack(rackId));
}

/** Switches every classic rack of the open build to the new view. */
export function switchAllToNewView(): void {
  announce(useBuilderStore.getState().migrateAllRacks());
}
