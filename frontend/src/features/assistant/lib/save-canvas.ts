import { toast } from 'sonner';
import { useBuilderStore } from '@/features/builder/store/builder-store';

/**
 * Runs before a message goes out: the assistant reads the saved build, so
 * unsaved edits on the canvas are saved first. A failed save does not stop
 * the message; the user is told what the assistant sees instead.
 */
export async function saveCanvasForAssistant(): Promise<void> {
  const builder = useBuilderStore.getState();
  if (!builder.hasUnsavedChanges()) return;
  try {
    await builder.reassignAllIPs();
  } catch {
    toast.warning('Your latest edits could not be saved, so the assistant sees the last saved version.');
  }
}
