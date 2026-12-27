import { beforeEach, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useBuilderStore } from '../store/builder-store';
import { PathBar } from './path-bar';

beforeEach(() => {
  useBuilderStore.getState().clearCurrentBuild();
  act(() => {
    useBuilderStore.getState().addHardware({ id: 'nas', type: 'nas', name: 'NAS', x: 0, y: 0 });
    useBuilderStore.getState().addHardware({ id: 'pc', type: 'pc', name: 'PC', x: 0, y: 0 });
    useBuilderStore.getState().startPath('nas');
  });
});

it('closes on Escape while its select has focus', () => {
  render(<PathBar />);
  const select = screen.getByRole('combobox', { name: 'Path target' });
  select.focus();
  fireEvent.keyDown(select, { key: 'Escape' });

  expect(useBuilderStore.getState().pathTool).toBeNull();
  expect(screen.queryByRole('region', { name: 'Path' })).not.toBeInTheDocument();
});
