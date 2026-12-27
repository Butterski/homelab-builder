import { expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useBuilderStore } from '../store/builder-store';
import { useSimpleModeSync } from './use-simple-mode-sync';

it('sets simple mode while the builder is open and resets it when the builder unmounts', () => {
  const { rerender, unmount } = renderHook(({ full }) => useSimpleModeSync(full), { initialProps: { full: false } });
  expect(useBuilderStore.getState().simpleMode).toBe(true);
  rerender({ full: true });
  expect(useBuilderStore.getState().simpleMode).toBe(false);
  rerender({ full: false });
  expect(useBuilderStore.getState().simpleMode).toBe(true);

  // A shared or gallery canvas opened next shows every handle and cable.
  unmount();
  expect(useBuilderStore.getState().simpleMode).toBe(false);
});
