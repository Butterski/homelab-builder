import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('../store/builder-store', () => ({
  useBuilderStore: { getState: vi.fn() },
}));

import { toast } from 'sonner';
import { useBuilderStore } from '../store/builder-store';
import type { LayoutMetrics } from './layout';
import type { LayoutGraph } from './layout/types';
import { describeCables } from './cables/describe';
import { lastPolishStyle, polishCanvas } from './polish';

const metrics = (extra: Partial<LayoutMetrics> = {}): LayoutMetrics => ({
  overlaps: 0,
  treeCrossings: 0,
  otherCrossings: 0,
  treeCableHits: 0,
  otherCableHits: 0,
  wrappedCables: 0,
  bounds: { x: 0, y: 0, width: 1650.4, height: 500 },
  cableLength: 0,
  ...extra,
});

const NOTHING: LayoutGraph = { nodes: [], edges: [] };

function storeWith(state: Record<string, unknown>) {
  vi.mocked(useBuilderStore.getState).mockReturnValue({ edgePreferences: { cables: 'lanes' }, ...state } as never);
}

describe('polishCanvas', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('arranges in the style asked for, remembers it and offers Undo', async () => {
    const undo = vi.fn();
    const polishLayout = vi.fn().mockReturnValue({
      positions: [{ id: 'a', x: 0, y: 0 }],
      metrics: metrics(),
      arranged: NOTHING,
      usedEstimates: false,
      moved: 3,
    });
    storeWith({ proposalPreview: null, polishLayout, undo });
    expect(lastPolishStyle()).toBe('hierarchy');

    await polishCanvas('compact');

    expect(polishLayout).toHaveBeenCalledWith('compact');
    expect(lastPolishStyle()).toBe('compact');
    expect(toast.success).toHaveBeenCalledWith(
      'Layout polished: Compact',
      expect.objectContaining({ description: 'No crossings' }),
    );
    const options = vi.mocked(toast.success).mock.calls[0][1] as unknown as {
      action: { onClick: () => void };
    };
    options.action.onClick();
    expect(undo).toHaveBeenCalledTimes(1);

    // Without a style the button uses the one from last time.
    await polishCanvas();
    expect(polishLayout).toHaveBeenLastCalledWith('compact');
  });

  it('says so when nothing had to move, without an Undo that would undo something else', async () => {
    storeWith({
      proposalPreview: null,
      polishLayout: () => ({ positions: [{ id: 'a', x: 0, y: 0 }], metrics: metrics(), arranged: NOTHING, usedEstimates: false, moved: 0 }),
    });
    await polishCanvas('hierarchy');
    expect(toast.success).toHaveBeenCalledWith('Already tidy (Hierarchy)', { description: 'No crossings' });
  });

  it('explains why nothing happens on an empty canvas, during a review, or without a project', async () => {
    storeWith({
      proposalPreview: null,
      polishLayout: () => ({ positions: [], metrics: metrics(), arranged: NOTHING, usedEstimates: false, moved: 0 }),
    });
    await polishCanvas('hierarchy');
    expect(toast.info).toHaveBeenLastCalledWith('Add hardware before polishing the layout.');

    const polishLayout = vi.fn();
    storeWith({ proposalPreview: { proposal: {} }, polishLayout });
    await polishCanvas('hierarchy');
    expect(polishLayout).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenLastCalledWith('Finish reviewing the proposal before polishing the layout.');

    storeWith({ proposalPreview: null, polishLayout: () => null });
    await polishCanvas('hierarchy');
    expect(toast.error).toHaveBeenCalledWith('Open a project before polishing its layout.');
  });

  it('speaks of the cables as they are drawn', () => {
    const measured = metrics({ treeCrossings: 1, otherCrossings: 2, otherCableHits: 1 });
    expect(describeCables(NOTHING, measured, 'direct')).toBe('3 crossings, 1 cable over a card');
    // Lanes cross elsewhere than direct cables, and never run over a card. With tags there is nothing to cross.
    expect(describeCables(NOTHING, measured, 'lanes')).toBe('No crossings');
    expect(describeCables(NOTHING, measured, 'tags')).toBe('');
  });

  it('falls back to the default style when the stored one is unknown', () => {
    localStorage.setItem('hlb-polish-style', 'tiers');
    expect(lastPolishStyle()).toBe('hierarchy');
  });
});
