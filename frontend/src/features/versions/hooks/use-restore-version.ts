import { useState } from 'react';
import { toast } from 'sonner';
import { BuildConflictError, useBuilderStore } from '@/features/builder/store/builder-store';
import { errorMessage } from '@/lib/utils';

/** What the owner confirms before a version replaces the canvas. */
export const RESTORE_TEXT = 'The canvas becomes this version. Ctrl+Z brings back what you have now.';

/**
 * Restores a version of the open build and says how it went in a toast.
 * `restoring` is true while the restore runs, so a second click cannot queue
 * another one behind it.
 */
export function useRestoreVersion() {
  const [restoring, setRestoring] = useState(false);

  const restore = async (versionId: string, label: string): Promise<boolean> => {
    setRestoring(true);
    try {
      await useBuilderStore.getState().restoreVersion(versionId);
      toast.success(`Restored “${label}”`);
      return true;
    } catch (error) {
      // A conflict already loaded the server's build; its message says how to get ours back.
      toast.error(
        error instanceof BuildConflictError
          ? error.message
          : errorMessage(error, 'The version could not be restored.'),
      );
      return false;
    } finally {
      setRestoring(false);
    }
  };

  return { restoring, restore };
}
