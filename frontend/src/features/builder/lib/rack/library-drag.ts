import type { HardwareSpec, HardwareType } from '../../../../types';
import type { RackItemKind } from './geometry';

// What is being dragged from the library (the toolbox, its presets, the
// inventory) onto the canvas. A browser hides the data of a drag until it is
// dropped, so the canvas cannot read it to draw the rack preview while the
// drag is over a rack; the library notes it here when the drag starts.

export type LibraryDrag =
  | { kind: 'device'; type: HardwareType; details?: HardwareSpec }
  | { kind: 'item'; itemKind: RackItemKind; ports?: number };

let current: LibraryDrag | null = null;

/** Called by the library when a drag starts; null when it ends. */
export function noteLibraryDrag(drag: LibraryDrag | null): void {
  current = drag;
}

export function libraryDrag(): LibraryDrag | null {
  return current;
}

/** The drag type a rack accessory from the library carries: JSON of { kind, ports }. */
export const RACK_ITEM_DRAG = 'application/hlb-rack-item';
