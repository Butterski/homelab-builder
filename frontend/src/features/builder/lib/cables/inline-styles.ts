/** What a cable, its words and its tags' lines get from cables.css and the theme. */
const PROPERTIES = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'paint-order', 'font', 'opacity'];

/**
 * Writes the styles of the cables in `root` onto the cables themselves, for a
 * picture of the canvas: html-to-image copies what is inside an `<svg>` as it
 * is written, so a class or a theme token would be lost there. The returned
 * function puts everything back.
 */
export function inlineCableStyles(root: HTMLElement): () => void {
  const before: Array<[SVGElement, string | null]> = [];
  const inlined: Array<[SVGElement, string]> = [];
  for (const element of root.querySelectorAll<SVGElement>('.cable, .cable-text, .cable-hit')) {
    const computed = getComputedStyle(element);
    before.push([element, element.getAttribute('style')]);
    inlined.push([element, PROPERTIES.map(name => `${name}:${computed.getPropertyValue(name)}`).join(';')]);
  }
  // Read all, then write all: in turns, each would be a layout of its own.
  for (const [element, style] of inlined) element.setAttribute('style', style);
  return () => {
    for (const [element, style] of before) {
      if (style === null) element.removeAttribute('style');
      else element.setAttribute('style', style);
    }
  };
}
