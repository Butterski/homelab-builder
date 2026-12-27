import type { ReactNode } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useBuilderStore, type ProposalPreviewState } from '../store/builder-store';
import { useBlastRadius } from './use-blast-radius';
import { usePathHopIds } from './use-path-hops';

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

beforeEach(() => {
  useBuilderStore.getState().clearCurrentBuild();
  act(() => {
    useBuilderStore.setState({
      hardwareNodes: [
        { id: 'router', type: 'router', name: 'Router', x: 0, y: 0 },
        { id: 'pc', type: 'pc', name: 'PC', x: 0, y: 0 },
      ],
      edges: [{ id: 'e', source: 'router', target: 'pc', data: { connection_type: 'ethernet' } }],
    });
    useBuilderStore.getState().startPath('pc');
    useBuilderStore.getState().setPathTarget('router');
  });
});

it('draws no path or failure marks while a proposal or a version comparison is reviewed', () => {
  const { result } = renderHook(() => ({ hops: usePathHopIds(), blast: useBlastRadius() }), { wrapper });
  const review = (on: boolean) =>
    act(() => useBuilderStore.setState({ proposalPreview: on ? ({} as ProposalPreviewState) : null }));
  expect([...result.current.hops].sort()).toEqual(['pc', 'router']);

  // The review shows another graph: the marks of the plan would land on the wrong cards.
  review(true);
  expect(result.current.hops.size).toBe(0);
  review(false);
  expect(result.current.hops.size).toBe(2);

  act(() => useBuilderStore.getState().startBlastRadius('router'));
  expect(result.current.blast?.cutOff.has('pc')).toBe(true);
  review(true);
  expect(result.current.blast).toBeNull();
  review(false);
  expect(result.current.blast?.failedId).toBe('router');
});
