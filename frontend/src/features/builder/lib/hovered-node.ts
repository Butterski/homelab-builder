import { create } from 'zustand';

/**
 * The card or panel the pointer is on, for the few things on the canvas that
 * show more while their device is pointed at (the badges of the cables inside
 * one rack). A cable reads one boolean of it through a selector, so pointing
 * at a card renders only that card's cables (pitfall 42).
 */
export const useHoveredNode = create<{ id: string | null }>(() => ({ id: null }));

/** React Flow's onNodeMouseEnter and onNodeMouseLeave: one function each, so the canvas hands over the same ones. */
export const onNodePointerIn = (_event: unknown, node: { id: string }) => useHoveredNode.setState({ id: node.id });
export const onNodePointerOut = () => useHoveredNode.setState({ id: null });
