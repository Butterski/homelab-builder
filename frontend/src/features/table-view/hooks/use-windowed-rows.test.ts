import { describe, expect, it } from 'vitest';
import { windowOf } from './use-windowed-rows';

describe('windowOf', () => {
  it('renders the rows in view plus the overscan, with spacers for the rest', () => {
    // 200 rows of 52.7 px scrolled to 2400 px in a 600 px view.
    const window = windowOf(200, 2400, 600, 52.7, 10);
    expect(window).toMatchObject({ start: 35, end: 67 });
    expect(window.padTop).toBeCloseTo(35 * 52.7);
    expect(window.padBottom).toBeCloseTo(133 * 52.7);
    // The spacers and the rendered rows add up to the full height.
    expect(window.padTop + (window.end - window.start) * 52.7 + window.padBottom).toBeCloseTo(200 * 52.7);
  });

  it('counts the lines under some rows, so the spacers still add up', () => {
    // 100 rows of 50 px; rows 0 and 1 carry a 100 px line under them.
    const extras = new Float64Array(101);
    for (let index = 1; index <= 100; index++) extras[index] = index >= 2 ? 200 : 100;
    // At 400 px, rows 0 and 1 (300 px together) are above: the view starts at row 4 (top 400).
    const window = windowOf(100, 400, 200, 50, 0, extras);
    expect(window).toMatchObject({ start: 4, end: 9, padTop: 400 });
    expect(window.padTop + (window.end - window.start) * 50 + window.padBottom).toBe(100 * 50 + 200);
  });

  it('stays inside the table at both ends', () => {
    expect(windowOf(5, 0, 600, 36, 10)).toEqual({ start: 0, end: 5, padTop: 0, padBottom: 0 });
    expect(windowOf(100, 1e6, 600, 36, 10)).toMatchObject({ start: 100, end: 100, padBottom: 0 });
  });
});
