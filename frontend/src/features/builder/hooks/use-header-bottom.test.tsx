import { useRef } from 'react';
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { useBarPlacement, useHeaderBottom } from './use-header-bottom';

const box = (top: number, bottom: number) => () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });

function Bar() {
  const { ref, style } = useBarPlacement();
  return <div data-testid="bar" ref={ref} style={style} />;
}

function Canvas({ headerBottom }: { headerBottom: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useHeaderBottom(ref);
  return (
    <div
      data-testid="canvas"
      className="builder-canvas"
      ref={element => {
        ref.current = element;
        if (!element) return;
        element.getBoundingClientRect = box(100, 900);
        const header = element.querySelector<HTMLElement>('.builder-top-panel');
        if (header) header.getBoundingClientRect = box(115, headerBottom);
      }}
    >
      <div className="builder-top-panel" />
      <Bar />
    </div>
  );
}

it('places the bars below the header, however many rows its buttons wrap onto', () => {
  // The header ends 92 px below the top of the canvas (two rows of buttons).
  const { getByTestId } = render(<Canvas headerBottom={192} />);
  expect(getByTestId('bar').style.top).toBe('100px');
  // Nothing is written on the canvas, which holds every card.
  expect(getByTestId('canvas').getAttribute('style')).toBeNull();
});

const rect = (left: number, top: number, right: number, bottom: number) => () => ({
  left,
  top,
  right,
  bottom,
  width: right - left,
  height: bottom - top,
  x: left,
  y: top,
  toJSON: () => ({}),
});

/** A canvas `width` wide with the library on the left, the properties on the right and a bar at the top. */
function BarBetweenPanels({ width }: { width: number }) {
  const { ref, style } = useBarPlacement();
  return (
    <div className="builder-canvas" ref={element => void (element && (element.getBoundingClientRect = rect(0, 0, width, 800)))}>
      <div className="builder-floating-panel" ref={element => void (element && (element.getBoundingClientRect = rect(16, 16, 266, 700)))} />
      <div
        className="builder-properties-panel"
        ref={element => void (element && (element.getBoundingClientRect = rect(width - 352, 32, width - 32, 600)))}
      />
      {/* A panel low on the canvas is not beside the bar. */}
      <div className="builder-resource-dashboard" ref={element => void (element && (element.getBoundingClientRect = rect(width - 300, 700, width, 780)))} />
      <div
        data-testid="bar"
        style={style}
        ref={element => {
          if (element) element.getBoundingClientRect = rect(0, 72, width, 118);
          ref(element);
        }}
      />
    </div>
  );
}

it('keeps a bar between the panels beside it', () => {
  const { getByTestId } = render(<BarBetweenPanels width={1000} />);
  const bar = getByTestId('bar');
  expect(bar.style.left).toBe('266px');
  expect(bar.style.right).toBe('352px');
});

it('gives a bar the whole width when the panels leave too little room between them', () => {
  const { getByTestId } = render(<BarBetweenPanels width={800} />);
  const bar = getByTestId('bar');
  expect(bar.style.left).toBe('0px');
  expect(bar.style.right).toBe('0px');
});
