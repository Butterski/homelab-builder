import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { HardwareSpec } from '../../../types';
import type { RackView } from '../lib/rack/view';
import { classicRackBox } from '../lib/rack/geometry';
import { RackCardNode } from './classic-rack-node';

const editable = vi.hoisted(() => ({ value: true }));
const zoom = vi.hoisted(() => ({ value: 1 }));
const switched = vi.hoisted(() => vi.fn());

vi.mock('@xyflow/react', () => ({
  useOptionsStore: (selector: (state: unknown) => unknown) => selector({ nodesDraggable: editable.value }),
  useViewportStore: (selector: (state: unknown) => unknown) => selector({ transform: [0, 0, zoom.value] }),
  // React Flow draws a toolbar in its own layer above nodes and cables; here it is drawn in place.
  NodeToolbar: ({ children, isVisible }: { children: React.ReactNode; isVisible?: boolean }) =>
    isVisible ? <div data-testid="node-toolbar">{children}</div> : null,
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
}));
vi.mock('../lib/rack/switch-view', () => ({ redrawToScale: switched }));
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

  it('offers the redraw to scale in a toolbar above the card, clear of its cables', () => {
    const { container } = rack({ rack_size: 12, rack_style: 'classic' });
    const toolbar = screen.getByTestId('node-toolbar');
    expect(toolbar).toHaveTextContent(/^Classic rack\s*·\s*Redraw to scale$/);
    expect(container.querySelector('.rack-node-header button')).toBeNull();
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Redraw to scale' }));
    expect(switched).toHaveBeenCalledWith('rack');
  });

  it('shortens its pill as the rack narrows on the screen, so pills of racks side by side never overlap', () => {
    switched.mockClear();
    const width = classicRackBox(12).width;
    for (const [scale, text] of [
      [240 / width, /^Classic rack\s*·\s*Redraw to scale$/],
      [200 / width, /^Redraw to scale$/],
      [100 / width, /^$/],
    ] as const) {
      zoom.value = scale;
      const card = rack({ rack_size: 12, rack_style: 'classic' });
      const toolbar = screen.getByTestId('node-toolbar');
      expect(toolbar).toHaveTextContent(text);
      fireEvent.click(within(toolbar).getByRole('button', { name: 'Redraw to scale' }));
      card.unmount();
    }
    expect(switched).toHaveBeenCalledTimes(3);
    zoom.value = 1;
  });

  it('offers no switch where nothing is edited: a shared canvas, or during a review', () => {
    const shared = rack({ rack_size: 12, rack_style: 'classic' }, { fixedItems: true });
    expect(screen.queryByTestId('node-toolbar')).toBeNull();
    shared.unmount();
    editable.value = false;
    rack({ rack_size: 12, rack_style: 'classic' });
    expect(screen.queryByTestId('node-toolbar')).toBeNull();
    editable.value = true;
  });

  it('is the elevation for a rack without rack_style', () => {
    rack({ rack_size: 12 });
    expect(screen.getByTestId('elevation')).toBeInTheDocument();
    expect(screen.queryByText('11/12U')).toBeNull();
  });
});
