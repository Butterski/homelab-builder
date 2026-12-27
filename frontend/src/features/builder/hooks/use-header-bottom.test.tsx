import { useRef } from 'react';
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { BELOW_HEADER_STYLE, HEADER_BOTTOM_VAR, useHeaderBottom } from './use-header-bottom';

const box = (top: number, bottom: number) => () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });

function Canvas({ headerBottom }: { headerBottom: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useHeaderBottom(ref);
  return (
    <div
      data-testid="canvas"
      ref={element => {
        ref.current = element;
        if (!element) return;
        element.getBoundingClientRect = box(100, 900);
        const header = element.querySelector<HTMLElement>('.builder-top-panel');
        if (header) header.getBoundingClientRect = box(115, headerBottom);
      }}
    >
      <div className="builder-top-panel" />
      <div data-testid="bar" style={BELOW_HEADER_STYLE} />
    </div>
  );
}

it('places the bars below the header, however many rows its buttons wrap onto', () => {
  // The header ends 92 px below the top of the canvas (two rows of buttons).
  const { getByTestId } = render(<Canvas headerBottom={192} />);
  expect(getByTestId('canvas').style.getPropertyValue(HEADER_BOTTOM_VAR)).toBe('92px');
  expect(getByTestId('bar').style.top).toBe(`calc(var(${HEADER_BOTTOM_VAR}, 4rem) + 0.5rem)`);
});
