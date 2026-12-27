import { afterEach, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ updatePreferences: vi.fn(), toastError: vi.fn() }));
vi.mock('@/features/auth/hooks/use-auth', () => ({
  useAuth: () => ({ user: { preferences: {} }, updatePreferences: mocks.updatePreferences }),
}));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));

import { useSetInterfaceMode } from './interface-mode';

afterEach(() => vi.clearAllMocks());

it('shows the reason when the switch fails', async () => {
  mocks.updatePreferences.mockRejectedValueOnce(new Error('interface_mode must be simple or full'));
  const { result } = renderHook(() => useSetInterfaceMode());
  await result.current('full');
  expect(mocks.toastError).toHaveBeenCalledWith('interface_mode must be simple or full');
});

it('says nothing when the switch succeeds', async () => {
  mocks.updatePreferences.mockResolvedValueOnce({});
  const { result } = renderHook(() => useSetInterfaceMode());
  await result.current('simple');
  expect(mocks.updatePreferences).toHaveBeenCalledWith({ interface_mode: 'simple' });
  expect(mocks.toastError).not.toHaveBeenCalled();
});
