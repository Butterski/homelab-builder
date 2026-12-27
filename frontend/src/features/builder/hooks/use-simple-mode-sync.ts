import { useEffect } from 'react';
import { useBuilderStore } from '../store/builder-store';

/**
 * Puts the account's interface mode into the builder store while the builder
 * is open, so cards never read the auth state. Leaving the builder resets it:
 * shared and gallery canvases always show everything.
 */
export function useSimpleModeSync(fullInterface: boolean) {
  const setSimpleMode = useBuilderStore(state => state.setSimpleMode);
  useEffect(() => {
    setSimpleMode(!fullInterface);
    return () => setSimpleMode(false);
  }, [fullInterface, setSimpleMode]);
}
