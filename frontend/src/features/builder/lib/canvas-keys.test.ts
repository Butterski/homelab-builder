import { afterEach, expect, it } from 'vitest';
import { isCanvasKeyTarget } from './canvas-keys';

afterEach(() => {
  document.body.innerHTML = '';
});

it('leaves keys pressed inside a dialog to the dialog', () => {
  document.body.innerHTML =
    '<div role="dialog"><table><tr><td><button id="cell">Switch</button></td></tr></table></div><button id="canvas">Card</button>';
  expect(isCanvasKeyTarget(document.getElementById('cell'))).toBe(false);
  expect(isCanvasKeyTarget(document.getElementById('canvas'))).toBe(true);
  expect(isCanvasKeyTarget(document.body)).toBe(true);
});

it('leaves keys typed into a field to the field', () => {
  document.body.innerHTML = '<input id="name" /><select id="pick"></select>';
  expect(isCanvasKeyTarget(document.getElementById('name'))).toBe(false);
  expect(isCanvasKeyTarget(document.getElementById('pick'))).toBe(false);
});
