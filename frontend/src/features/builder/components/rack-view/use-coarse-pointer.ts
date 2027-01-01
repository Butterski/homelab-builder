import { useSyncExternalStore } from 'react';

// Whether the main pointer is a finger (no hover): the rack view then says "Tap", not "Click".

const QUERY = '(hover: none) and (pointer: coarse)';
const media = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

function subscribe(onChange: () => void) {
  const list = media();
  list?.addEventListener('change', onChange);
  return () => list?.removeEventListener('change', onChange);
}

export const useCoarsePointer = () => useSyncExternalStore(subscribe, () => media()?.matches ?? false, () => false);
