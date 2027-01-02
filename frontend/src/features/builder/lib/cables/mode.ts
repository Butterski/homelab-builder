import { useBuilderStore } from '../../store/builder-store';
import type { CableMode } from '../layout/types';

/**
 * How this canvas draws its cables, as the View menu says. A proposal under
 * review marks the cables it changes, so there each is drawn by itself.
 */
export const useCableMode = (): CableMode =>
  useBuilderStore(state => {
    const { cables } = state.edgePreferences;
    return cables !== 'direct' && state.proposalPreview ? 'lanes' : cables;
  });
