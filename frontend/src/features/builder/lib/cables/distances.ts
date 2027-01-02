// What the router keeps between cables and cards, in canvas pixels. A leaf: the
// layout engine leaves room for it, and that rides in the script every page loads.

/** A cable leaves its port straight for this long. */
export const STUB = 12;
/** No cable comes closer to a card than this. */
export const CLEAR = 7;
/** Where a cable likes to run beside a card. */
export const BESIDE = 16;
/** Room between two lanes, when there is enough of it. */
export const PITCH = 6;
/** How far apart cables leave a rack at one height. */
export const EXIT_PITCH = 5;
