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

it('finds the far end by part of its name and keeps the hops folded until asked', () => {
  act(() => {
    useBuilderStore.setState({
      edges: [{ id: 'e1', source: 'nas', target: 'pc', data: { speed: '1 GbE' } }],
    });
  });
  render(<PathBar />);
  const picker = screen.getByRole('combobox', { name: 'Path target' });
  fireEvent.change(picker, { target: { value: 'pc' } });
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['PC']);
  fireEvent.keyDown(picker, { key: 'Enter' });

  expect(useBuilderStore.getState().pathTool?.toId).toBe('pc');
  expect(screen.getByText('1 hop. Slowest link: 1 GbE.')).toBeInTheDocument();
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show the hops' }));
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['NAS', 'PC, over 1 GbE (slowest)']);
});

it('closes on Escape while its select has focus', () => {
  render(<PathBar />);
  const select = screen.getByRole('combobox', { name: 'Path target' });
  select.focus();
  fireEvent.keyDown(select, { key: 'Escape' });

  expect(useBuilderStore.getState().pathTool).toBeNull();
  expect(screen.queryByRole('region', { name: 'Path' })).not.toBeInTheDocument();
});
