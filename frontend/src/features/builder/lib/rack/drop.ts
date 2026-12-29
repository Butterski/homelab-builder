import type { HardwareNode, HardwareSpec, HardwareType } from '../../../../types';
import {
  RACK_EQUIPMENT_PX,
  equipmentLeft,
  isRackable,
  mountOf,
  mountTargetAt,
  rackSpecOf,
  unitLabel,
  type Mount,
  type RackFace,
  type RackHalf,
  type RackSide,
} from './geometry';
import { facesOf, nearestFreeSlot, nearestFreeStripSlot, rackContents, wantOf } from './occupancy';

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
}

/** What is dropped: a device (its type and details) or an accessory (its height). */
export type DropThing =
  | { kind: 'device'; type: HardwareType | string; details?: HardwareSpec; id?: string | null }
  | { kind: 'item'; units: number; id?: string | null };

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
 */
export function dropTarget(
  rack: HardwareNode,
  devices: readonly HardwareNode[],
  point: { x: number; y: number },
  thing: DropThing,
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
  const target = mountTargetAt(spec, faces, point, units, mount.half !== null);
  if (!target) return null;
  const base = { rackId: rack.id, deviceId: thing.kind === 'device' ? ignoreId : null, face: target.face };

  if (mount.side) {
    const middle = equipmentLeft(spec, faces, target.face) + RACK_EQUIPMENT_PX[spec.width] / 2;
    const side: RackSide = point.x < middle ? 'left' : 'right';
    const length = Math.min(spec.size, mount.slot === null ? spec.size : mount.units);
    const preferred = Math.min(spec.size - length, target.slot);
    const slot = nearestFreeStripSlot(spec, contents.strips, { units: length, face: target.face, side }, preferred, ignoreId);
    const place = { ...base, half: null, side, units: length };
    return slot === null
      ? { ...place, slot: preferred, fits: false, label: `No room ${where(place)}` }
      : { ...place, slot, fits: true, label: unitLabel(spec, slot, length) };
  }

  const place = { ...base, half: target.half, side: null, units };
  // Drawn as tall as the rack, but a device taller than the rack fits nowhere.
  if (mount.units > spec.size) {
    return { ...place, slot: 0, fits: false, label: `${mount.units}U does not fit in a ${spec.size}U rack` };
  }
  const want = { ...wantOf(mount), units, face: target.face, half: target.half };
  const slot = nearestFreeSlot(spec, contents.blocks, want, target.slot, ignoreId);
  return slot === null
    ? { ...place, slot: target.slot, fits: false, label: `No free ${units}U ${where(place)}` }
    : { ...place, slot, fits: true, label: unitLabel(spec, slot, units) };
}
