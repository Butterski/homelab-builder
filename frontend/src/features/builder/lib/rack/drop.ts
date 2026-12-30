import type { HardwareNode, HardwareSpec, HardwareType } from '../../../../types';
import {
  RACK_EQUIPMENT_PX,
  STRIP_WIDTH_PX,
  deviceWidthOf,
  equipmentLeft,
  isRackable,
  mountOf,
  mountTargetAt,
  rackSpecOf,
  unitLabel,
  type Mount,
  type RackFace,
  type RackHalf,
  type RackItemKind,
  type RackSide,
} from './geometry';
import { facesOf, fitsAt, itemWant, nearestFreeSlot, nearestFreeStripSlot, rackContents, wantOf } from './occupancy';

// Where something dragged over a rack would go: the nearest free units to the
// pointer, on the face under it, or nowhere when the rack has no room. The
// canvas draws it as the drop preview and mounts there on drop.

/** A place in a rack: units on a face (half the width, or the full width), or a side channel. */
export interface RackPlace {
  face: RackFace;
  slot: number;
  half: RackHalf | null;
  /** Set for a vertical strip: the channel it stands in. */
  side: RackSide | null;
  units: number;
}

/** The drop preview of one rack. */
export interface RackDrop extends RackPlace {
  rackId: string;
  /** The device on the canvas being dragged; null for something from the library. */
  deviceId: string | null;
  fits: boolean;
  /** "U5", "U12–U13", or why nothing fits: "No free 2U at the front". */
  label: string;
  /** Why it is refused, as a whole sentence, when the label is not about room: "NAS is 19-inch; Cabin rack is 10-inch." */
  reason?: string;
}

/** What is dropped: a device (its type and details) or an accessory (its kind and height). */
export type DropThing =
  | { kind: 'device'; type: HardwareType | string; details?: HardwareSpec; id?: string | null; name?: string }
  | { kind: 'item'; item: RackItemKind; units: number; id?: string | null };

/** Devices small enough to sit in half the width when that is what is free. */
const HALF_CAPABLE: Readonly<Record<string, true>> = {
  minipc: true,
  sbc: true,
  modem: true,
  router: true,
  firewall: true,
  switch: true,
  access_point: true,
};
export const canTakeHalf = (type: HardwareType | string) => Object.hasOwn(HALF_CAPABLE, type);

const where = (place: { face: RackFace; half: RackHalf | null; side: RackSide | null }) =>
  place.side ? `in the ${place.side} channel` : place.half ? `at the ${place.face}, ${place.half} half` : `at the ${place.face}`;

export function sameDrop(a: RackDrop | null, b: RackDrop | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.rackId === b.rackId &&
    a.deviceId === b.deviceId &&
    a.face === b.face &&
    a.slot === b.slot &&
    a.half === b.half &&
    a.side === b.side &&
    a.units === b.units &&
    a.fits === b.fits &&
    a.label === b.label
  );
}

/**
 * Where `thing` lands when dropped at `point` (relative to the rack card); null
 * outside the rack's faces or for something that cannot be mounted. A new
 * vertical strip is as long as the rack; one being moved keeps its length.
 * `anchorY` / `anchorX`: for a thing being moved, where the pointer holds it,
 * from its top-left corner (see mountTargetAt); leave them out for something new.
 */
export function dropTarget(
  rack: HardwareNode,
  devices: readonly HardwareNode[],
  point: { x: number; y: number },
  thing: DropThing,
  options: { anchorY?: number; anchorX?: number } = {},
): RackDrop | null {
  if (thing.kind === 'device' && !isRackable(thing.type)) return null;
  const spec = rackSpecOf(rack.details);
  const mounted = devices.filter(device => isRackable(device.type));
  const faces = facesOf(spec, mounted);
  const contents = rackContents(spec, mounted);
  const ignoreId = thing.id ?? null;
  const mount: Mount =
    thing.kind === 'device'
      ? mountOf(thing.type, thing.details)
      : { slot: null, units: thing.units, face: 'front', half: null, depth: 'half', side: null };
  const units = Math.min(spec.size, mount.units);
  const target = mountTargetAt(spec, faces, point, units, mount.half !== null, options.anchorY, options.anchorX);
  if (!target) return null;
  const base = { rackId: rack.id, deviceId: thing.kind === 'device' ? ignoreId : null, face: target.face };

  if (mount.side) {
    const middle = equipmentLeft(spec, faces, target.face) + RACK_EQUIPMENT_PX[spec.width] / 2;
    const centre = options.anchorX === undefined ? point.x : point.x - options.anchorX + STRIP_WIDTH_PX / 2;
    const side: RackSide = centre < middle ? 'left' : 'right';
    const length = Math.min(spec.size, mount.slot === null ? spec.size : mount.units);
    const preferred = Math.min(spec.size - length, target.slot);
    const slot = nearestFreeStripSlot(spec, contents.strips, { units: length, face: target.face, side }, preferred, ignoreId);
    const place = { ...base, half: null, side, units: length };
    return slot === null
      ? { ...place, slot: preferred, fits: false, label: `No room ${where(place)}` }
      : { ...place, slot, fits: true, label: unitLabel(spec, slot, length) };
  }

  const place = { ...base, half: target.half, side: null, units };
  // A device built for a 19-inch rack does not go into a 10-inch one.
  if (thing.kind === 'device' && spec.width === 10 && deviceWidthOf(thing.details) === 19) {
    const reason = `${thing.name ?? 'This device'} is 19-inch; ${rack.name} is 10-inch`;
    return { ...place, slot: target.slot, fits: false, label: reason, reason: `${reason}.` };
  }
  // Drawn as tall as the rack, but a device taller than the rack fits nowhere.
  if (mount.units > spec.size) {
    return { ...place, slot: 0, fits: false, label: `${mount.units}U does not fit in a ${spec.size}U rack` };
  }
  const own = thing.kind === 'device' ? wantOf(mount) : itemWant({ kind: thing.item, units, face: target.face, half: target.half });
  const want = { ...own, units, face: target.face, half: target.half };
  // A small device dropped on a free half, beside a half-width device, takes that half there
  // rather than the full width further away.
  if (thing.kind === 'device' && target.half === null && canTakeHalf(thing.type)) {
    const middle = equipmentLeft(spec, faces, target.face) + RACK_EQUIPMENT_PX[spec.width] / 2;
    const half: RackHalf = point.x < middle ? 'left' : 'right';
    if (
      !fitsAt(spec, contents.blocks, want, target.slot, ignoreId) &&
      fitsAt(spec, contents.blocks, { ...want, half }, target.slot, ignoreId)
    ) {
      return { ...place, half, fits: true, slot: target.slot, label: `${unitLabel(spec, target.slot, units)}, ${half} half` };
    }
  }
  const slot = nearestFreeSlot(spec, contents.blocks, want, target.slot, ignoreId);
  return slot === null
    ? { ...place, slot: target.slot, fits: false, label: `No free ${units}U ${where(place)}` }
    : { ...place, slot, fits: true, label: unitLabel(spec, slot, units) };
}
