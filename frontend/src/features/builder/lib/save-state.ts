import { ApiError } from '../../../lib/api';
import { BuildConflictError, type SaveState } from '../store/builder-store';

/**
 * What to tell the user when a save they asked for failed: the server's reason
 * when it gave one the user can act on (a conflict, a refused build), else
 * `fallback`.
 */
export function saveErrorMessage(err: unknown, fallback: string): string {
  return err instanceof BuildConflictError || (err instanceof ApiError && err.status === 422)
    ? err.message
    : fallback;
}

/** The save state in words, for labels and tooltips. */
export function saveStateLabel(state: SaveState, reachable = true): string {
  switch (state) {
    case 'saving':
      return 'Saving…';
    case 'unsaved':
      return 'Unsaved changes';
    case 'error':
      return 'Save failed';
    default:
      return reachable ? 'Saved' : "Can't reach the server";
  }
}
