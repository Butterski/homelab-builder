import type { NodesStore, ViewportStore } from '@xyflow/react';
import { useCardsAndView } from './flow-stores';
import { FAR_ZOOM } from './far-zoom';

/** A build with more cards than this opens with every card drawn far until it is shown whole. */
export const FAR_START_CARDS = 150;
/** How far outside the screen, in screen pixels, a card is still drawn in full. */
const NEAR_MARGIN = 300;

/**
 * Whether a card is drawn far: zoomed out, or off the screen. A card that was
 * never measured is drawn in full, except in a large build, where it starts
 * far at its estimated size and is fitted into view first.
 */
function drawnFar(cards: NodesStore, view: ViewportStore, id: string): boolean {
  const node = cards.nodeLookup.get(id);
  const width = node?.measured?.width;
  const height = node?.measured?.height;
  if (!node || !width || !height) return cards.nodeLookup.size > FAR_START_CARDS;
  const [tx, ty, zoom] = view.transform;
  if (zoom < FAR_ZOOM) return true;
  // No size for the canvas yet (tests, a hidden tab): nothing is off screen.
  if (!view.width || !view.height) return false;
  const left = node.internals.positionAbsolute.x * zoom + tx;
  const top = node.internals.positionAbsolute.y * zoom + ty;
  return (
    left + width * zoom < -NEAR_MARGIN ||
    top + height * zoom < -NEAR_MARGIN ||
    left > view.width + NEAR_MARGIN ||
    top > view.height + NEAR_MARGIN
  );
}

/** Whether the card with this id is drawn far now. */
export const useDrawnFar = (id: string): boolean => useCardsAndView((cards, view) => drawnFar(cards, view, id));
