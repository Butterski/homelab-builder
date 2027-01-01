// Where the library floating over the canvas is drawn for where its owner put
// it. It can never be lost: it stays below the canvas header, at least 12rem of
// it (its header and the start of its list) stays inside the canvas, and it
// ends above the zoom buttons while the canvas is tall enough for that. The
// same rule holds while it is dragged, when it is unfolded and when the canvas
// gets smaller later (a window resize, the rack view widening).

/** Room between the canvas header and the library. */
const HEADER_GAP_PX = 8;
/** How much of the library always stays in view: 12rem. */
export const LIBRARY_VISIBLE_PX = 192;
/** Room under the library for the zoom buttons: 8.5rem. */
const BOTTOM_ROOM_PX = 136;

export function libraryPlace(
  wanted: { x: number; y: number },
  canvas: { width: number; height: number },
  headerBottom: number,
): { x: number; y: number; maxHeight: number } {
  const y = Math.max(headerBottom + HEADER_GAP_PX, Math.min(wanted.y, canvas.height - BOTTOM_ROOM_PX - LIBRARY_VISIBLE_PX));
  const x = Math.max(0, Math.min(wanted.x, canvas.width - LIBRARY_VISIBLE_PX));
  return { x, y, maxHeight: Math.max(LIBRARY_VISIBLE_PX, canvas.height - y - BOTTOM_ROOM_PX) };
}
