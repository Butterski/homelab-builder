import type { HardwareNode } from '../../../../types';
import {
  RACK_HEADER_PX,
  RACK_ITEM_KINDS,
  elevationWidth,
  faceLeft,
  mountOf,
  mountRect,
  mountTargetAt,
  rackBox,
  unitLabel,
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
import { fitsAt, nearestFreeSlot, rackContents, stripsClash, type RackContents } from '../../lib/rack/occupancy';

// The rack view's arithmetic, apart from React: which faces it shows, which
// part of the rack card it crops, the zoom that fits, where a pointer lands in
// rack-card coordinates, and where a key press moves something.

export const MIN_ZOOM = 0.75;
export const MAX_ZOOM = 3;
/** Both faces stand side by side when they fit the pane's width at least this large. */
export const BOTH_FACES_ZOOM = 1.25;
const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3];
/** Room around the rack inside the scrolled area. */
export const STAGE_PAD_PX = 16;

export type FaceMode = 'auto' | 'front' | 'rear' | 'both';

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

/** The faces drawn for a mode: 'auto' shows both when they fit at BOTH_FACES_ZOOM, else the front. */
export function shownFaces(
  mode: FaceMode,
  spec: RackSpec,
  faces: readonly RackFace[],
  paneWidth: number,
): RackFace[] {
  if (faces.length < 2) return ['front'];
  if (mode === 'front' || mode === 'rear') return [mode];
  if (mode === 'both') return ['front', 'rear'];
  const both = cropOf(spec, faces, faces);
  return (paneWidth - 2 * STAGE_PAD_PX) / both.width >= BOTH_FACES_ZOOM ? ['front', 'rear'] : ['front'];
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

/** Every device and accessory with a place in the rack, where it is drawn. */
export function elevationThings(spec: RackSpec, faces: readonly RackFace[], devices: readonly HardwareNode[]): ElevationThing[] {
  const things: ElevationThing[] = [];
  for (const item of spec.items) {
    if (!faces.includes(item.face)) continue;
    things.push({ kind: 'item', id: item.id, item, rect: unitsRect(spec, faces, item), name: item.label });
  }
  for (const node of devices) {
    const mount = mountOf(node.type, node.details);
    const rect = mountRect(spec, faces, mount);
    if (!rect || mount.slot === null) continue;
    things.push({ kind: 'device', id: node.id, node, mount: { ...mount, slot: mount.slot }, rect, name: node.name });
  }
  return things;
}

/** "Core switch, U24, front", "Pi, U5, front, left half", "PDU, U1–U24, rear, left channel". */
export function accessibleName(spec: RackSpec, thing: ElevationThing): string {
  const place =
    thing.kind === 'device'
      ? { slot: thing.mount.slot, units: thing.mount.units, face: thing.mount.face, half: thing.mount.half, side: thing.mount.side }
      : { ...thing.item, side: null };
  const parts = [thing.name, unitLabel(spec, place.slot, place.units), place.face];
  if (place.side) parts.push(`${place.side} channel`);
  else if (place.half) parts.push(`${place.half} half`);
  return parts.join(', ');
}

/** What the pointer carries in the rack view. */
export type Carried =
  | { kind: 'device'; node: HardwareNode }
  | { kind: 'item'; item: RackItem }
  | { kind: 'new-item'; itemKind: RackItemKind };

/**
 * Where `carried` lands at `point` (rack-card coordinates), with the canvas's
 * preview and refusal text (dropTarget). A half-width accessory keeps its half
 * width: it goes to the half under the pointer.
 */
export function dropOf(rack: HardwareNode, devices: readonly HardwareNode[], spec: RackSpec, faces: readonly RackFace[], point: { x: number; y: number }, carried: Carried): RackDrop | null {
  if (carried.kind === 'device') {
    const { node } = carried;
    return dropTarget(rack, devices, point, { kind: 'device', type: node.type, details: node.details, id: node.id });
  }
  if (carried.kind === 'new-item') {
    return dropTarget(rack, devices, point, { kind: 'item', units: RACK_ITEM_KINDS[carried.itemKind].units });
  }
  const { item } = carried;
  if (!item.half) return dropTarget(rack, devices, point, { kind: 'item', units: item.units, id: item.id });
  const hit = mountTargetAt(spec, faces, point, item.units, true);
  if (!hit) return null;
  const want = { units: item.units, face: hit.face, half: hit.half, depth: 'half' as const };
  const slot = nearestFreeSlot(spec, rackContents(spec, devices).blocks, want, hit.slot, item.id);
  const place = { rackId: rack.id, deviceId: null, face: hit.face, half: hit.half, side: null, units: item.units };
  return slot === null
    ? { ...place, slot: hit.slot, fits: false, label: `No free ${item.units}U at the ${hit.face}, ${hit.half} half` }
    : { ...place, slot, fits: true, label: unitLabel(spec, slot, item.units) };
}

/** Where the cursor of the view is: a unit row on a face. */
export interface UnitCursor {
  face: RackFace;
  slot: number;
}

/** Whether one full-width unit at `cursor` is free (nothing at that face, nor a full-depth device from the other). */
export function unitIsFree(spec: RackSpec, contents: RackContents, cursor: UnitCursor): boolean {
  return fitsAt(spec, contents.blocks, { units: 1, face: cursor.face, half: null, depth: 'half' }, cursor.slot);
}

/**
 * The slot a thing moves to with an arrow key: `step` units up (-1) or down
 * (+1), or the next free one past them in that direction; null when there is none.
 */
export function steppedSlot(
  spec: RackSpec,
  contents: RackContents,
  thing: { id: string; slot: number; units: number; face: RackFace; half: RackHalf | null; depth: 'full' | 'half'; side: 'left' | 'right' | null },
  direction: -1 | 1,
  step: number,
): number | null {
  const fits = (slot: number) =>
    thing.side
      ? slot >= 0 &&
        slot + thing.units <= spec.size &&
        contents.strips.every(strip => strip.id === thing.id || !stripsClash({ ...thing, side: thing.side!, slot }, strip))
      : fitsAt(spec, contents.blocks, thing, slot, thing.id);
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
