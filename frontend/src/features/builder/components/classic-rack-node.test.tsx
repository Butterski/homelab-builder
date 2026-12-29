import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { HardwareSpec } from '../../../types';
import type { RackView } from '../lib/rack/view';
import { classicRackBox } from '../lib/rack/geometry';
import { RackCardNode } from './classic-rack-node';

const editable = vi.hoisted(() => ({ value: true }));
const switched = vi.hoisted(() => vi.fn());

vi.mock('@xyflow/react', () => ({
  useStore: (selector: (state: unknown) => unknown) => selector({ nodesDraggable: editable.value }),
}));
vi.mock('../lib/rack/switch-view', () => ({ switchToNewView: switched }));
// The elevation is RackLook's card; here it only has to be the one chosen.
vi.mock('./rack-node', () => ({ RackNode: () => <div data-testid="elevation" /> }));

const view: RackView = {
  faces: ['front'],
  used: { front: 11, rear: 0 },
  watts: 300,
  heatBtu: 1024,
  shadows: [],
  clashIds: [],
  key: '',
};

function rack(details: HardwareSpec, extra: Record<string, unknown> = {}) {
  return render(
    <RackCardNode
      id="rack"
      selected={false}
      data={{ label: 'Main rack', details, rackFaces: ['front'], rackView: view, ...extra }}
      dragging={false}
      draggable
      selectable
      deletable
      zIndex={1}
      type="rack"
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      isConnectable
    />,
  );
}

describe('a classic rack card', () => {
  it('is the column it was, numbered from the top, with its figures', () => {
    const { container } = rack({ rack_size: 12, rack_style: 'classic' });
    const card = container.querySelector('.rack-node-container') as HTMLElement;
    expect(card.style.width).toBe(`${classicRackBox(12).width}px`);
    expect(card.style.height).toBe(`${classicRackBox(12).height}px`);
    expect([...container.querySelectorAll('.rack-node-u-label')].map(label => label.textContent)).toEqual(
      Array.from({ length: 12 }, (_, index) => String(index + 1)),
    );
    expect(screen.getByText('11/12U')).toHaveClass('rack-node-capacity-warn');
    expect(screen.getByText('1024 BTU/h')).toBeInTheDocument();
    expect(screen.queryByTestId('elevation')).toBeNull();
  });

  it('offers the switch to the new view in its header', () => {
    rack({ rack_size: 12, rack_style: 'classic' });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to the new view' }));
    expect(switched).toHaveBeenCalledWith('rack');
  });

  it('offers no switch where nothing is edited', () => {
    rack({ rack_size: 12, rack_style: 'classic' }, { fixedItems: true });
    expect(screen.queryByRole('button', { name: 'Switch to the new view' })).toBeNull();
  });

  it('is the elevation for a rack without rack_style', () => {
    rack({ rack_size: 12 });
    expect(screen.getByTestId('elevation')).toBeInTheDocument();
    expect(screen.queryByText('11/12U')).toBeNull();
  });
});
