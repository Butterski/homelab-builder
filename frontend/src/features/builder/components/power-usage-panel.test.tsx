import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PowerUsagePanel } from './power-usage-panel';

const updatePreferences = vi.fn(async () => undefined);
vi.mock('../../auth/hooks/use-auth', () => ({
  useAuth: () => ({ user: { id: 'u', email: 'a@b.c', name: 'A', preferences: {} }, updatePreferences }),
}));

it('saves a changed electricity rate to the account on blur', () => {
  render(<PowerUsagePanel />);
  const rate = screen.getByLabelText('Rate per kWh');
  fireEvent.change(rate, { target: { value: '0.3' } });
  expect(updatePreferences).not.toHaveBeenCalled();
  fireEvent.blur(rate);
  expect(updatePreferences).toHaveBeenCalledWith({ energy: { rate: 0.3, currency: 'USD' } });
});

it('saves a yen rate above 10', () => {
  updatePreferences.mockClear();
  render(<PowerUsagePanel />);
  const rate = screen.getAllByLabelText('Rate per kWh').at(-1)!;
  fireEvent.change(rate, { target: { value: '31' } });
  fireEvent.blur(rate);
  expect(updatePreferences).toHaveBeenCalledWith({ energy: { rate: 31, currency: 'USD' } });
});
