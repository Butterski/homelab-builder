import type { HardwareNode } from '../../../../types';
import {
  RACK_DUCT_PX,
  RACK_EQUIPMENT_PX,
  RACK_HEADER_PX,
  RACK_ITEM_KINDS,
  RACK_UNIT_PX,
  elevationWidth,
  equipmentLeft,
  faceLeft,
  mountOf,
  mountRect,
  mountTargetAt,
  rackBox,
  unitLabel,
  unitTop,
  unitsRect,
  type Mount,
  type RackFace,
  type RackHalf,
  type RackItem,
  type RackItemKind,
  type RackSpec,
  type Rect,
} from '../../lib/rack/geometry';
import { dropTarget, type RackDrop, type RackPlace } from '../../lib/rack/drop';
import { fitsAt, itemWant, nearestFreeSlot, rackContents, stripsClash, type RackContents } from '../../lib/rack/occupancy';

// The rack view's arithmetic, apart from React: which faces it shows, which
// part of the rack card it crops, the zoom that fits, where a pointer lands in
// rack-card coordinates, where a unit cursor is, and where a key press moves
// something.

/** The fit buttons go down to whatever shows the whole rack, but not below this. */
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 3;
/** Both faces stand side by side when they fit the pane's width at least this large (fit width). */
export const BOTH_FACES_ZOOM = 1.25;
/**
 * The view opens fitting the rack's height when that is at least this zoom,
 * so it never opens smaller than the canvas draws the rack; else it fits the
 * width, up to 100%.
 */
export const OVERVIEW_MIN_ZOOM = 0.9;
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
/** Room around the rack inside the scrolled area. */
export const STAGE_PAD_PX = 16;

export type FaceMode = 'auto' | 'front' | 'rear' | 'both';
export type ZoomSetting = { fit: 'overview' | 'width' | 'height' } | { value: number };

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export function zoomStep(zoom: number, direction: 1 | -1): number {
  const next =
    direction > 0 ? ZOOM_STEPS.find(step => step > zoom + 0.001) : [...ZOOM_STEPS].reverse().find(step => step < zoom - 0.001);
  return next ?? (direction > 0 ? MAX_ZOOM : MIN_ZOOM);
}

/**
 * The part of the rack card the view draws: one face or both, below the card's
 * header (the view has its own), down to the plinth.
 */
export function cropOf(spec: RackSpec, faces: readonly RackFace[], shown: readonly RackFace[]): Rect {
  const box = rackBox(spec, faces);
  const both = shown.length > 1;
  return {
    x: both ? 0 : faceLeft(spec, faces, shown[0]),
    y: RACK_HEADER_PX,
    width: both ? box.width : elevationWidth(spec.width),
    height: box.height - RACK_HEADER_PX,
  };
}

/** The zoom at which `length` px of the rack fill `room` px of the pane. */
export const fitZoom = (room: number, length: number) => clampZoom((room - 2 * STAGE_PAD_PX) / length);

/**
 * The overview shows the whole rack when that takes at least
 * OVERVIEW_MIN_ZOOM in both directions (the smaller of the two fits);
 * otherwise it fits the width, up to 100% (a tall rack, or a phone).
 */
function overviewFitsWhole(front: Rect, pane: { width: number; height: number }): boolean {
  return Math.min(fitZoom(pane.height, front.height), fitZoom(pane.width, front.width)) >= OVERVIEW_MIN_ZOOM;
}

/** What the view draws: the faces, the crop of the rack card, the zoom, and which fit it follows. */
export interface ViewLayout {
  shown: RackFace[];
  crop: Rect;
  zoom: number;
  fit: 'width' | 'height' | null;
}

/**
 * The faces, crop and zoom for a face mode and a zoom setting in a pane of
 * `pane` px. 'auto' shows both faces when they fit: at BOTH_FACES_ZOOM when the
 * width is fitted (or the zoom is set), at the fitted zoom when the height is.
 */
export function viewLayout(
  mode: FaceMode,
  setting: ZoomSetting,
  spec: RackSpec,
  faces: readonly RackFace[],
  pane: { width: number; height: number },
): ViewLayout {
  const front = cropOf(spec, faces, ['front']);
  const fit =
    'value' in setting
      ? null
      : setting.fit === 'overview'
        ? overviewFitsWhole(front, pane)
          ? 'height'
          : 'width'
        : setting.fit;
  let shown: RackFace[];
  if (faces.length < 2) shown = ['front'];
  else if (mode === 'front' || mode === 'rear') shown = [mode];
  else if (mode === 'both') shown = ['front', 'rear'];
  else {
    const both = cropOf(spec, faces, faces);
    const fits =
      fit === 'height'
        ? both.width * fitZoom(pane.height, both.height) + 2 * STAGE_PAD_PX <= pane.width
        : (pane.width - 2 * STAGE_PAD_PX) / both.width >= BOTH_FACES_ZOOM;
    shown = fits ? ['front', 'rear'] : ['front'];
  }
  const crop = cropOf(spec, faces, shown);
  const widthZoom = fitZoom(pane.width, crop.width);
  const zoom =
    'value' in setting
      ? setting.value
      : setting.fit === 'overview'
        ? fit === 'height'
          ? Math.min(fitZoom(pane.height, crop.height), widthZoom)
          : Math.min(1, widthZoom)
        : fit === 'height'
          ? fitZoom(pane.height, crop.height)
          : widthZoom;
  return { shown, crop, zoom, fit };
}

/** A point of the zoomed drawing, from the pointer: rack-card coordinates, as dropTarget wants them. */
export function rackPoint(
  client: { x: number; y: number },
  area: { left: number; top: number },
  zoom: number,
  crop: Pick<Rect, 'x' | 'y'>,
): { x: number; y: number } {
  return { x: (client.x - area.left) / zoom + crop.x, y: (client.y - area.top) / zoom + crop.y };
}

// ─── What the elevation holds ──────────────────────────────────────────────

export type ElevationThing =
  | { kind: 'device'; id: string; node: HardwareNode; mount: Mount & { slot: number }; rect: Rect; name: string }
  | { kind: 'item'; id: string; item: RackItem; rect: Rect; name: string };

/** The place of a thing in its rack. */
export function placeOf(thing: ElevationThing) {
  return thing.kind === 'device'
    ? thing.mount
    : { slot: thing.item.slot, units: thing.item.units, face: thing.item.face, half: thing.item.half, side: null, depth: 'half' as const };
}

/** Every device and accessory with a place on the faces shown, where it is drawn. */
export function elevationThings(
  spec: RackSpec,
  faces: readonly RackFace[],
  shown: readonly RackFace[],
  devices: readonly HardwareNode[],
): ElevationThing[] {
  const things: ElevationThing[] = [];
  for (const item of spec.items) {
    if (!shown.includes(item.face)) continue;
    things.push({ kind: 'item', id: item.id, item, rect: unitsRect(spec, faces, item), name: item.label });
  }
  for (const node of devices) {
    const mount = mountOf(node.type, node.details);
    const rect = mountRect(spec, faces, mount);
    if (!rect || mount.slot === null || !shown.includes(mount.face)) continue;
    things.push({ kind: 'device', id: node.id, node, mount: { ...mount, slot: mount.slot }, rect, name: node.name });
  }
  return things;
}

/**
 * What a screen reader says of a thing in the rack: "Proxmox 1, U12–U13,
 * front, 192.168.1.151", "Pi, U5, front, left half", "PDU, U1–U24, rear, left
 * channel". The address only when the device has one.
 */
export function accessibleName(spec: RackSpec, thing: ElevationThing): string {
  const place = placeOf(thing);
  // The visible text first (the name, then the address on the panel), so the name matches what is seen.
  const parts = [thing.name];
  if (thing.kind === 'device' && thing.node.ip) parts.push(thing.node.ip);
  parts.push(unitLabel(spec, place.slot, place.units), place.face);
  if (place.side) parts.push(`${place.side} channel`);
  else if (place.half) parts.push(`${place.half} half`);
  return parts.join(', ');
}

/** How a tray chip was armed: by mouse, by finger (or pen), or from the keyboard. */
export type ArmedHow = 'mouse' | 'touch' | 'keyboard';

/** A finger or a pen: no hover, and a press may still become a scroll. */
export const isTouchPointer = (pointerType: string | undefined) => pointerType === 'touch' || pointerType === 'pen';

/**
 * What the pointer carries in the rack view. `anchorY` / `anchorX`: how far
 * below its top and right of its left edge a thing of the rack is held.
 */
export type Carried =
  | { kind: 'device'; node: HardwareNode; anchorY?: number; anchorX?: number }
  | { kind: 'item'; item: RackItem; anchorY?: number; anchorX?: number }
  | { kind: 'new-item'; itemKind: RackItemKind };

/**
 * Where `carried` lands at `point` (rack-card coordinates), with the canvas's
 * preview and refusal text (dropTarget). A thing of the rack keeps its grab
 * offset (anchorY). A half-width accessory keeps its half width and goes to the
 * half under the pointer; a small device over a free half takes that half
 * (dropTarget's rule, as on the canvas).
 */
export function dropOf(
  rack: HardwareNode,
  devices: readonly HardwareNode[],
  spec: RackSpec,
  faces: readonly RackFace[],
  point: { x: number; y: number },
  carried: Carried,
): RackDrop | null {
  if (carried.kind === 'new-item') {
    return dropTarget(rack, devices, point, { kind: 'item', item: carried.itemKind, units: RACK_ITEM_KINDS[carried.itemKind].units });
  }
  if (carried.kind === 'device') {
    const { node, anchorY, anchorX } = carried;
    return dropTarget(rack, devices, point, { kind: 'device', type: node.type, details: node.details, id: node.id, name: node.name }, { anchorY, anchorX });
  }
  const { item, anchorY, anchorX } = carried;
  if (!item.half) return dropTarget(rack, devices, point, { kind: 'item', item: item.kind, units: item.units, id: item.id }, { anchorY, anchorX });
  const hit = mountTargetAt(spec, faces, point, item.units, true, anchorY, anchorX);
  if (!hit) return null;
  const want = itemWant({ kind: item.kind, units: item.units, face: hit.face, half: hit.half });
  const slot = nearestFreeSlot(spec, rackContents(spec, devices).blocks, want, hit.slot, item.id);
  const place = { rackId: rack.id, deviceId: null, face: hit.face, half: hit.half, side: null, units: item.units };
  return slot === null
    ? { ...place, slot: hit.slot, fits: false, label: `No free ${item.units}U at the ${hit.face}, ${hit.half} half` }
    : { ...place, slot, fits: true, label: unitLabel(spec, slot, item.units) };
}

// ─── The unit cursor ───────────────────────────────────────────────────────

/** A column of a face: a side channel (where a vertical PDU stands), or a half of the units. */
export type CursorColumn = 'left-channel' | 'left' | 'right' | 'right-channel';
const COLUMNS: CursorColumn[] = ['left-channel', 'left', 'right', 'right-channel'];

/** Where the cursor of the view is: a unit row, on a face, in a column. */
export interface UnitCursor {
  face: RackFace;
  slot: number;
  column: CursorColumn;
}

export const sameCursor = (a: UnitCursor | null, b: UnitCursor | null) =>
  a === b || (!!a && !!b && a.face === b.face && a.slot === b.slot && a.column === b.column);

/** The cursor under a point of the rack card, on a face shown; null outside the unit rows. */
export function cursorAt(spec: RackSpec, faces: readonly RackFace[], shown: readonly RackFace[], point: { x: number; y: number }): UnitCursor | null {
  const row = Math.floor((point.y - unitTop(0)) / RACK_UNIT_PX);
  if (row < 0 || row >= spec.size) return null;
  const face = shown.find(candidate => {
    const left = faceLeft(spec, faces, candidate);
    return point.x >= left && point.x < left + elevationWidth(spec.width);
  });
  if (!face) return null;
  const x = point.x - faceLeft(spec, faces, face);
  const column: CursorColumn =
    x < RACK_DUCT_PX
      ? 'left-channel'
      : x >= elevationWidth(spec.width) - RACK_DUCT_PX
        ? 'right-channel'
        : point.x < equipmentLeft(spec, faces, face) + RACK_EQUIPMENT_PX[spec.width] / 2
          ? 'left'
          : 'right';
  return { face, slot: row, column };
}

/** The cursor one column left or right, across the faces shown; the same cursor at the edge. */
export function cursorSideways(cursor: UnitCursor, shown: readonly RackFace[], step: -1 | 1): UnitCursor {
  const order = shown.flatMap(face => COLUMNS.map(column => ({ face, column })));
  const at = order.findIndex(entry => entry.face === cursor.face && entry.column === cursor.column);
  const next = order[Math.min(order.length - 1, Math.max(0, at + step))];
  return { ...cursor, ...next };
}

/** The thing at the cursor: a strip in a channel, else what takes that half of the unit. */
export function thingAt(things: readonly ElevationThing[], cursor: UnitCursor): ElevationThing | null {
  const channel = cursor.column === 'left-channel' ? 'left' : cursor.column === 'right-channel' ? 'right' : null;
  return (
    things.find(thing => {
      const place = placeOf(thing);
      if (place.face !== cursor.face || cursor.slot < place.slot || cursor.slot >= place.slot + place.units) return false;
      if (channel) return place.side === channel;
      return !place.side && (place.half === null || place.half === cursor.column);
    }) ?? null
  );
}

/**
 * What the "+" at the cursor adds to: the whole unit when it is free, else the
 * cursor's half when that half is free; null in a channel or on taken units.
 */
export function freeAtCursor(spec: RackSpec, contents: RackContents, cursor: UnitCursor): { half: RackHalf | null } | null {
  if (cursor.column === 'left-channel' || cursor.column === 'right-channel') return null;
  const want = { kind: 'item' as const, units: 1, face: cursor.face, depth: 'half' as const };
  if (fitsAt(spec, contents.blocks, { ...want, half: null }, cursor.slot)) return { half: null };
  if (fitsAt(spec, contents.blocks, { ...want, half: cursor.column }, cursor.slot)) return { half: cursor.column };
  return null;
}

/**
 * Why nothing can be put at the cursor: "U12 is taken by Core switch: choose a
 * free unit." A full-depth device seen from its other face is named with "(full depth)".
 */
export function takenText(spec: RackSpec, contents: RackContents, cursor: UnitCursor): string {
  const unit = unitLabel(spec, cursor.slot, 1);
  let taker: { name: string; face: RackFace } | undefined;
  if (cursor.column === 'left-channel' || cursor.column === 'right-channel') {
    const side = cursor.column === 'left-channel' ? 'left' : 'right';
    taker = contents.strips.find(
      strip => strip.side === side && strip.face === cursor.face && cursor.slot >= strip.slot && cursor.slot < strip.slot + strip.units,
    );
  } else {
    const want = { kind: 'item' as const, units: 1, face: cursor.face, depth: 'half' as const, half: cursor.column };
    taker = contents.blocks.find(block => !fitsAt(spec, [block], want, cursor.slot));
  }
  if (!taker) return `${unit} has no room there: choose a free unit.`;
  return `${unit} is taken by ${taker.name}${taker.face !== cursor.face ? ' (full depth)' : ''}: choose a free unit.`;
}

/** The rack-card point at the middle of the cursor's column, `units` tall from its row: where a thing put there aims. */
export function cursorPoint(spec: RackSpec, faces: readonly RackFace[], cursor: UnitCursor, half: RackHalf | null, units: number) {
  const left = equipmentLeft(spec, faces, cursor.face);
  const width = RACK_EQUIPMENT_PX[spec.width];
  return {
    x: half === 'left' ? left + width / 4 : half === 'right' ? left + (3 * width) / 4 : left + width / 2,
    y: unitTop(cursor.slot) + (Math.min(units, spec.size) * RACK_UNIT_PX) / 2,
  };
}

/** What the live region says of the cursor: "U12, front, left half: free". */
export function cursorText(spec: RackSpec, things: readonly ElevationThing[], contents: RackContents, cursor: UnitCursor): string {
  const column =
    cursor.column === 'left-channel' ? 'left channel' : cursor.column === 'right-channel' ? 'right channel' : `${cursor.column} half`;
  const thing = thingAt(things, cursor);
  const what = thing ? thing.name : freeAtCursor(spec, contents, cursor) ? 'free' : 'empty';
  return `${unitLabel(spec, cursor.slot, 1)}, ${cursor.face}, ${column}: ${what}`;
}

/**
 * The slot a thing moves to with an arrow key: `step` units up (-1) or down
 * (+1), or the next free one past them in that direction; null when there is none.
 */
export function steppedSlot(
  spec: RackSpec,
  contents: RackContents,
  thing: { id: string; kind: 'device' | 'item'; itemKind?: RackItemKind; slot: number; units: number; face: RackFace; half: RackHalf | null; depth: 'full' | 'half'; side: 'left' | 'right' | null },
  direction: -1 | 1,
  step: number,
): number | null {
  const want =
    thing.kind === 'item' && thing.itemKind
      ? itemWant({ kind: thing.itemKind, units: thing.units, face: thing.face, half: thing.half })
      : { kind: thing.kind, units: thing.units, face: thing.face, half: thing.half, depth: thing.depth };
  const fits = (slot: number) =>
    thing.side
      ? slot >= 0 &&
        slot + thing.units <= spec.size &&
        contents.strips.every(strip => strip.id === thing.id || !stripsClash({ ...thing, side: thing.side!, slot }, strip))
      : fitsAt(spec, contents.blocks, want, slot, thing.id);
  const last = spec.size - thing.units;
  const first = Math.min(last, Math.max(0, thing.slot + direction * step));
  if (first === thing.slot) return null;
  for (let slot = first; slot >= 0 && slot <= last; slot += direction) if (fits(slot)) return slot;
  return null;
}

/** The place of a mounted device moved to another slot. */
export const movedPlace = (mount: Mount, slot: number): RackPlace => ({
  face: mount.face,
  slot,
  half: mount.half,
  side: mount.side,
  units: mount.units,
});
