import type { HardwareNode, HardwareSpec } from '../../../../types';
import { randomUUID } from '../../../../lib/uuid';
import { canMountIn, repairClashes, setDownBeside, unmountedDetails, type CanvasBox } from './canvas';
import {
  MAX_ITEM_LABEL,
  MAX_PATCH_PORTS,
  MAX_RACK_ITEMS,
  MAX_RACK_SIZE,
  RACK_ITEM_KINDS,
  canMountAtSide,
  classicSlotOf,
  deviceUnitsOf,
  deviceWidthOf,
  fillsFromBottom,
  isClassicMountable,
  isClassicRack,
  isRackable,
  mountOf,
  rackSizeOf,
  rackSpecOf,
  unitLabel,
  type RackDepth,
  type RackFace,
  type RackHalf,
  type RackItem,
  type RackItemKind,
  type RackNumbering,
  type RackSide,
  type RackSpec,
  type RackWidth,
} from './geometry';
import {
  blocksClash,
  firstFreeSlot,
  nearestFreeSlot,
  nearestFreeStripSlot,
  rackContents,
  itemWant,
  wantOf,
  slotsAfterResize,
  stripsClash,
  type Block,
  type RackContents,
  type Strip,
  type Want,
} from './occupancy';
import type { RackPlace } from './drop';

// Changes to racks and what is in them, on the list of devices. Each returns
// the new list and the racks whose layout changed, or the reason it cannot be
// done; nothing is half done.

export type RackEdit = { hardware: HardwareNode[]; racks: string[] } | { error: string };

type Found = { rack: HardwareNode; spec: RackSpec; devices: HardwareNode[]; contents: RackContents };

function rackOf(hardware: readonly HardwareNode[], rackId: string | undefined): Found | null {
  const rack = rackId ? hardware.find(node => node.id === rackId && node.type === 'rack') : undefined;
  if (!rack) return null;
  const spec = rackSpecOf(rack.details);
  const devices = hardware.filter(node => node.parent_id === rack.id && canMountIn(node.type, spec));
  return { rack, spec, devices, contents: rackContents(spec, devices) };
}

const replace = (hardware: HardwareNode[], next: HardwareNode) =>
  hardware.map(node => (node.id === next.id ? next : node));

/** Why `want` does not fit with its top in `slot`; null when it does. */
export function clashText(
  spec: Pick<RackSpec, 'size' | 'numbering'>,
  blocks: readonly Block[],
  want: Want,
  slot: number,
  ignoreId?: string | null,
): string | null {
  if (!Number.isInteger(slot) || slot < 0 || slot + want.units > spec.size) {
    return `${want.units}U from there does not fit in a ${spec.size}U rack`;
  }
  const place = { ...want, slot };
  const taken = blocks.filter(block => block.id !== ignoreId && blocksClash(place, block));
  if (taken.length === 0) return null;
  return `${unitLabel(spec, slot, want.units)} ${want.face === 'rear' ? 'at the rear ' : ''}is taken by ${taken.map(block => block.name).join(' and ')}`;
}

function stripClashText(
  spec: Pick<RackSpec, 'size'>,
  strips: readonly Strip[],
  want: { units: number; face: RackFace; side: RackSide },
  slot: number,
  ignoreId?: string | null,
): string | null {
  if (slot < 0 || slot + want.units > spec.size) return `A ${want.units}U strip does not fit in a ${spec.size}U rack`;
  const taken = strips.filter(strip => strip.id !== ignoreId && stripsClash({ ...want, slot }, strip));
  return taken.length === 0 ? null : `The ${want.side} channel is taken by ${taken.map(strip => strip.name).join(' and ')}`;
}

/** Details of a device at `place`, keeping what it says of itself (height, depth). */
export function placedDetails(details: HardwareSpec | undefined, place: RackPlace): HardwareSpec {
  const next: HardwareSpec = { ...details, rack_position: place.slot };
  if (place.face === 'rear') next.rack_face = 'rear';
  else delete next.rack_face;
  if (place.side) {
    next.rack_mount = 'side';
    next.rack_side = place.side;
    next.rack_units = place.units;
    delete next.rack_half;
  } else if (place.half) next.rack_half = place.half;
  else delete next.rack_half;
  return next;
}

/** Mounts a device at `place` of a rack: a device on the canvas, one in another rack, or one moved within its rack. */
export function mountIn(hardware: HardwareNode[], deviceId: string, rackId: string, place: RackPlace): RackEdit {
  const device = hardware.find(node => node.id === deviceId);
  const found = rackOf(hardware, rackId);
  if (!device || !found) return { error: 'There is no such device or rack' };
  if (!canMountIn(device.type, found.spec)) return { error: `${device.name} cannot be mounted in a rack` };
  const { spec, contents } = found;
  if (!place.side && spec.width === 10 && deviceWidthOf(device.details) === 19) {
    return { error: `${device.name} is 19-inch; ${found.rack.name} is 10-inch` };
  }
  const mount = mountOf(device.type, device.details);
  // A strip is as long as it is placed; a device is as tall as it is, whatever the place says.
  const error = place.side
    ? stripClashText(spec, contents.strips, { units: place.units, face: place.face, side: place.side }, place.slot, device.id)
    : clashText(spec, contents.blocks, { kind: 'device', units: mount.units, face: place.face, half: place.half, depth: mount.depth }, place.slot, device.id);
  if (error) return { error };
  const next: HardwareNode = { ...device, parent_id: rackId, details: placedDetails(device.details, place) };
  return { hardware: replace(hardware, next), racks: [...new Set([rackId, ...(device.parent_id ? [device.parent_id] : [])])] };
}

/** Takes a device out of its rack and sets it down at `at` on the canvas. */
export function unmount(hardware: HardwareNode[], deviceId: string, at: { x: number; y: number }): RackEdit {
  const device = hardware.find(node => node.id === deviceId);
  if (!device?.parent_id) return { error: 'This device is not in a rack' };
  const next: HardwareNode = { ...device, parent_id: undefined, x: at.x, y: at.y, details: unmountedDetails(device.details) };
  return { hardware: replace(hardware, next), racks: [device.parent_id] };
}

/** Moves a mounted device to the next free units above or below it; an error when there are none. */
export function nudge(hardware: HardwareNode[], deviceId: string, direction: 'up' | 'down'): RackEdit {
  const device = hardware.find(node => node.id === deviceId);
  const found = rackOf(hardware, device?.parent_id);
  if (!device || !found) return { error: 'This device is not in a rack' };
  const mount = mountOf(device.type, device.details);
  if (mount.slot === null) return { error: 'This device has no units yet' };
  const { spec, contents } = found;
  const step = direction === 'up' ? -1 : 1;
  for (let slot = mount.slot + step; slot >= 0 && slot + mount.units <= spec.size; slot += step) {
    const free = mount.side
      ? !stripClashText(spec, contents.strips, { units: mount.units, face: mount.face, side: mount.side }, slot, device.id)
      : !clashText(spec, contents.blocks, { kind: 'device', units: mount.units, face: mount.face, half: mount.half, depth: mount.depth }, slot, device.id);
    if (free) {
      return mountIn(hardware, deviceId, found.rack.id, {
        face: mount.face,
        slot,
        half: mount.half,
        side: mount.side,
        units: mount.units,
      });
    }
  }
  return { error: `No free units ${direction === 'up' ? 'above' : 'below'} ${device.name}` };
}

/** What the rack block of a device can change. */
export interface MountPatch {
  slot?: number;
  units?: number;
  face?: RackFace;
  half?: RackHalf | null;
  depth?: RackDepth;
  /** A PDU in the units (false) or as a vertical strip in a side channel (true). */
  atSide?: boolean;
  side?: RackSide;
}

/** Changes how a mounted device sits; refused, naming what is in the way, when it no longer fits. */
export function updateMount(hardware: HardwareNode[], deviceId: string, patch: MountPatch): RackEdit {
  const device = hardware.find(node => node.id === deviceId);
  const found = rackOf(hardware, device?.parent_id);
  if (!device || !found) return { error: 'This device is not in a rack' };
  const { spec, contents } = found;
  const before = mountOf(device.type, device.details);
  const atSide = patch.atSide ?? before.side !== null;
  if (atSide && !canMountAtSide(device.type)) return { error: 'Only a PDU stands in a side channel' };
  const details: HardwareSpec = { ...device.details };
  if (patch.units !== undefined) {
    if (!Number.isInteger(patch.units) || patch.units < 1 || patch.units > spec.size) {
      return { error: `The height must be a whole number from 1 to ${spec.size}` };
    }
    details.rack_units = patch.units;
  }
  if (patch.depth) details.rack_depth = patch.depth;
  if (atSide) {
    const sideChanged = before.side === null;
    details.rack_mount = 'side';
    details.rack_side = patch.side ?? before.side ?? 'right';
    if (sideChanged && patch.units === undefined) details.rack_units = spec.size;
    delete details.rack_half;
  } else {
    delete details.rack_mount;
    delete details.rack_side;
    if (before.side !== null && patch.units === undefined) delete details.rack_units;
    if (patch.half !== undefined) {
      if (patch.half) details.rack_half = patch.half;
      else delete details.rack_half;
    }
  }
  if (patch.face) {
    if (patch.face === 'rear') details.rack_face = 'rear';
    else delete details.rack_face;
  }
  const after = mountOf(device.type, details);
  const preferred = Math.max(0, Math.min(spec.size - after.units, patch.slot ?? before.slot ?? 0));

  // A PDU that changes between the units and a side channel takes the nearest
  // free place there; a strip tries the other channel when its own is full.
  if ((before.side === null) !== (after.side === null) && patch.slot === undefined) {
    if (after.side) {
      const want = { units: after.units, face: after.face };
      const sides: RackSide[] = patch.side ? [patch.side] : [after.side, after.side === 'left' ? 'right' : 'left'];
      for (const side of sides) {
        const slot = nearestFreeStripSlot(spec, contents.strips, { ...want, side }, preferred, device.id);
        if (slot === null) continue;
        return {
          hardware: replace(hardware, { ...device, details: { ...details, rack_side: side, rack_position: slot } }),
          racks: [found.rack.id],
        };
      }
      return { error: `No side channel ${after.face === 'rear' ? 'at the rear ' : ''}has ${after.units}U free` };
    }
    const slot = nearestFreeSlot(spec, contents.blocks, wantOf(after), preferred, device.id);
    if (slot === null) return { error: `No free ${after.units}U ${after.face === 'rear' ? 'at the rear' : 'at the front'}` };
    return { hardware: replace(hardware, { ...device, details: { ...details, rack_position: slot } }), racks: [found.rack.id] };
  }

  const slot = Math.min(spec.size - after.units, patch.slot ?? before.slot ?? 0);
  const error = after.side
    ? stripClashText(spec, contents.strips, { units: after.units, face: after.face, side: after.side }, Math.max(0, slot), device.id)
    : clashText(spec, contents.blocks, { kind: 'device', units: after.units, face: after.face, half: after.half, depth: after.depth }, slot, device.id);
  if (error) return { error };
  details.rack_position = slot;
  return { hardware: replace(hardware, { ...device, details }), racks: [found.rack.id] };
}

/** What the rack block of a rack can change. */
export interface RackPatch {
  size?: number;
  width?: RackWidth;
  numbering?: RackNumbering;
  showRear?: boolean;
}

/**
 * Changes a rack's own settings. A new size keeps every unit number
 * (slotsAfterResize): it is refused, naming what would fall off, when
 * something no longer fits. A strip as long as the rack stays as long.
 */
export function updateRackSettings(hardware: HardwareNode[], rackId: string, patch: RackPatch): RackEdit {
  const found = rackOf(hardware, rackId);
  if (!found) return { error: 'There is no such rack' };
  const { rack, spec, devices } = found;
  const details: HardwareSpec = { ...rack.details };
  let next = hardware;
  if (patch.size !== undefined && patch.size !== spec.size) {
    if (!Number.isInteger(patch.size) || patch.size < 1 || patch.size > MAX_RACK_SIZE) {
      return { error: `A rack has 1 to ${MAX_RACK_SIZE} units` };
    }
    const things: Array<{ id: string; name: string; slot: number; units: number }> = [];
    const stretched = new Set<string>();
    for (const device of devices) {
      const mount = mountOf(device.type, device.details);
      if (mount.slot === null) continue;
      if (mount.side && mount.slot === 0 && mount.units === spec.size) stretched.add(device.id);
      else things.push({ id: device.id, name: device.name, slot: mount.slot, units: mount.units });
    }
    for (const item of spec.items) things.push({ id: item.id, name: item.label, slot: item.slot, units: item.units });
    const moved = slotsAfterResize(spec, patch.size, things);
    if ('error' in moved) return moved;
    const size = patch.size;
    next = hardware.map(node => {
      if (stretched.has(node.id)) return { ...node, details: { ...node.details, rack_position: 0, rack_units: size } };
      const slot = moved.slots.get(node.id);
      return slot === undefined || node.parent_id !== rackId ? node : { ...node, details: { ...node.details, rack_position: slot } };
    });
    details.rack_size = size;
    details.rack_items = storedItems(spec.items.map(item => ({ ...item, slot: moved.slots.get(item.id) ?? item.slot })));
    if (details.rack_items.length === 0) delete details.rack_items;
  }
  if (patch.width !== undefined) {
    if (patch.width === 19) delete details.rack_width;
    else details.rack_width = 10;
  }
  if (patch.numbering !== undefined) {
    if (patch.numbering === 'top') details.rack_numbering = 'top';
    else delete details.rack_numbering;
  }
  if (patch.showRear !== undefined) {
    if (patch.showRear) details.rack_show_rear = true;
    else delete details.rack_show_rear;
  }
  return { hardware: replace(next, { ...rack, details }), racks: [rackId] };
}

/** Accessories as they are stored: only what differs from the kind's defaults. */
export function storedItems(items: readonly RackItem[]): NonNullable<HardwareSpec['rack_items']> {
  return items.map(item => ({
    id: item.id,
    kind: item.kind,
    ...(item.label !== RACK_ITEM_KINDS[item.kind].label ? { label: item.label } : {}),
    position: item.slot,
    units: item.units,
    ...(item.face === 'rear' ? { face: 'rear' as const } : {}),
    ...(item.half ? { half: item.half } : {}),
    ...(item.kind === 'patch_panel' ? { ports: item.ports } : {}),
  }));
}

function withItems(hardware: HardwareNode[], rack: HardwareNode, items: readonly RackItem[]): RackEdit {
  const details: HardwareSpec = { ...rack.details, rack_items: storedItems(items) };
  if (items.length === 0) delete details.rack_items;
  return { hardware: replace(hardware, { ...rack, details }), racks: [rack.id] };
}

/**
 * Adds an accessory: at `slot` of `face` when given, else in the first free gap
 * from the top of the front. Returns its id with the edit.
 */
export function addItem(
  hardware: HardwareNode[],
  rackId: string,
  kind: RackItemKind,
  options: { ports?: number; slot?: number; face?: RackFace; half?: RackHalf | null } = {},
): RackEdit & { itemId?: string } {
  const found = rackOf(hardware, rackId);
  if (!found) return { error: 'There is no such rack' };
  const { rack, spec, contents } = found;
  if (spec.items.length >= MAX_RACK_ITEMS) return { error: `A rack holds at most ${MAX_RACK_ITEMS} accessories` };
  const defaults = RACK_ITEM_KINDS[kind];
  const face = options.face ?? 'front';
  const want = itemWant({ kind, units: defaults.units, face, half: options.half ?? null });
  const slot = options.slot ?? firstFreeSlot(spec, contents.blocks, want, 'top');
  if (slot === null) return { error: `${rack.name} has no free ${defaults.units}U for a ${defaults.label.toLowerCase()}` };
  const error = clashText(spec, contents.blocks, want, slot);
  if (error) return { error };
  const item: RackItem = {
    id: randomUUID(),
    kind,
    label: defaults.label,
    slot,
    units: defaults.units,
    face,
    half: want.half,
    ports: kind === 'patch_panel' ? Math.min(MAX_PATCH_PORTS, Math.max(1, options.ports ?? defaults.ports)) : 0,
  };
  return { ...withItems(hardware, rack, [...spec.items, item]), itemId: item.id };
}

export type ItemPatch = Partial<Pick<RackItem, 'label' | 'slot' | 'units' | 'face' | 'half' | 'ports'>>;

/** Changes an accessory; refused, naming what is in the way, when it no longer fits. */
export function updateItem(hardware: HardwareNode[], rackId: string, itemId: string, patch: ItemPatch): RackEdit {
  const found = rackOf(hardware, rackId);
  const item = found?.spec.items.find(entry => entry.id === itemId);
  if (!found || !item) return { error: 'There is no such accessory' };
  const { rack, spec, contents } = found;
  const next: RackItem = { ...item, ...patch };
  if (patch.label !== undefined) {
    const label = patch.label.trim();
    if (label.length > MAX_ITEM_LABEL) return { error: `A label has at most ${MAX_ITEM_LABEL} characters` };
    next.label = label || RACK_ITEM_KINDS[item.kind].label;
  }
  if (!Number.isInteger(next.units) || next.units < 1 || next.units > spec.size) {
    return { error: `The height must be a whole number from 1 to ${spec.size}` };
  }
  if (item.kind === 'patch_panel' && (!Number.isInteger(next.ports) || next.ports < 1 || next.ports > MAX_PATCH_PORTS)) {
    return { error: `A patch panel has 1 to ${MAX_PATCH_PORTS} ports` };
  }
  const error = clashText(spec, contents.blocks, itemWant(next), next.slot, item.id);
  if (error) return { error };
  return withItems(hardware, rack, spec.items.map(entry => (entry.id === itemId ? next : entry)));
}

export function removeItem(hardware: HardwareNode[], rackId: string, itemId: string): RackEdit {
  const found = rackOf(hardware, rackId);
  if (!found || !found.spec.items.some(item => item.id === itemId)) return { error: 'There is no such accessory' };
  return withItems(hardware, found.rack, found.spec.items.filter(item => item.id !== itemId));
}

/** The free place nearest to a mounted device, for a copy of it; null when its rack has none. */
export function placeForCopy(hardware: readonly HardwareNode[], device: HardwareNode): RackPlace | null {
  const found = rackOf(hardware, device.parent_id);
  const mount = mountOf(device.type, device.details);
  if (!found || mount.slot === null) return null;
  const { spec, contents } = found;
  if (mount.side) {
    const want = { units: mount.units, face: mount.face, side: mount.side };
    const slot = nearestFreeStripSlot(spec, contents.strips, want, mount.slot);
    return slot === null ? null : { ...want, slot, half: null };
  }
  const slot = nearestFreeSlot(spec, contents.blocks, wantOf(mount), mount.slot);
  return slot === null ? null : { face: mount.face, slot, half: mount.half, side: null, units: mount.units };
}

/** The first free place for a device in a rack, from the top (from the bottom for a UPS or PDU); null when it does not fit. */
export function firstPlaceFor(hardware: readonly HardwareNode[], device: HardwareNode, rackId: string): RackPlace | null {
  const found = rackOf(hardware, rackId);
  if (!found || !isRackable(device.type)) return null;
  const { spec } = found;
  const contents = rackContents(spec, found.devices.filter(node => node.id !== device.id));
  const mount = mountOf(device.type, device.details);
  if (mount.side) {
    const units = Math.min(spec.size, mount.slot === null ? spec.size : mount.units);
    const slot = nearestFreeStripSlot(spec, contents.strips, { units, face: 'front', side: mount.side }, 0);
    return slot === null ? null : { face: 'front', slot, half: null, side: mount.side, units };
  }
  const want: Want = { kind: 'device', units: mount.units, face: 'front', half: null, depth: mount.depth };
  const slot = firstFreeSlot(spec, contents.blocks, want, fillsFromBottom(device.type) ? 'bottom' : 'top');
  return slot === null ? null : { face: 'front', slot, half: null, side: null, units: mount.units };
}

// ─── Classic racks ──────────────────────────────────────────────────────────

/** Keys only an elevation has: a classic rack's devices may not hold them (the save refuses them). */
const ELEVATION_DEVICE_KEYS = ['rack_face', 'rack_half', 'rack_depth', 'rack_mount', 'rack_side'] as const;

function withoutElevationKeys(details: HardwareSpec | undefined): HardwareSpec {
  const next: HardwareSpec = { ...details };
  for (const key of ELEVATION_DEVICE_KEYS) delete next[key];
  return next;
}

/**
 * The row nearest to `wanted` where a card of `units` covers no other card of
 * a classic rack; `wanted` itself (kept inside the rack) when there is no such
 * row, as the classic rack did. `movingId` does not block itself.
 */
export function classicFreeSlot(
  hardware: readonly HardwareNode[],
  rack: Pick<HardwareNode, 'id' | 'details'>,
  movingId: string | null,
  wanted: number,
  units: number,
): number {
  const size = rackSizeOf(rack.details);
  const taken: Array<[number, number]> = [];
  for (const node of hardware) {
    if (node.parent_id !== rack.id || node.id === movingId) continue;
    const start = classicSlotOf(node.details, node.y);
    taken.push([start, start + deviceUnitsOf(node.type, node.details, 'classic')]);
  }
  const fits = (slot: number) =>
    slot >= 0 && slot + units <= size && taken.every(([start, end]) => slot + units <= start || slot >= end);
  for (let distance = 0; distance < size; distance++) {
    if (fits(wanted + distance)) return wanted + distance;
    if (fits(wanted - distance)) return wanted - distance;
  }
  return Math.max(0, Math.min(Math.max(0, size - units), wanted));
}

/** The details of a device placed at a row of a classic rack: without the keys only an elevation has. */
export function classicPlacedDetails(details: HardwareSpec | undefined, slot: number): HardwareSpec {
  return { ...withoutElevationKeys(details), rack_position: Math.max(0, slot) };
}

/** Mounts a card in a classic rack at a row, as the classic rack did: cards may overlap there. */
export function mountClassic(hardware: HardwareNode[], deviceId: string, rackId: string, slot: number): RackEdit {
  const device = hardware.find(node => node.id === deviceId);
  const rack = hardware.find(node => node.id === rackId && node.type === 'rack');
  if (!device || !rack || !isClassicRack(rack.details)) return { error: 'There is no such device or rack' };
  if (!isClassicMountable(device.type)) return { error: `${device.name} cannot be mounted in a rack` };
  const next: HardwareNode = { ...device, parent_id: rackId, details: classicPlacedDetails(device.details, slot) };
  return { hardware: replace(hardware, next), racks: [...new Set([rackId, ...(device.parent_id ? [device.parent_id] : [])])] };
}

/** Moves a card in a classic rack one row up or down. */
export function nudgeClassic(hardware: HardwareNode[], deviceId: string, direction: 'up' | 'down'): RackEdit {
  const device = hardware.find(node => node.id === deviceId);
  const rack = device?.parent_id ? hardware.find(node => node.id === device.parent_id) : undefined;
  if (!device || !rack) return { error: 'This device is not in a rack' };
  const slot = classicSlotOf(device.details, device.y) + (direction === 'up' ? -1 : 1);
  if (slot < 0 || slot + deviceUnitsOf(device.type, device.details, 'classic') > rackSizeOf(rack.details)) {
    return { error: `${device.name} is at the ${direction === 'up' ? 'top' : 'bottom'} of ${rack.name}` };
  }
  return mountClassic(hardware, deviceId, rack.id, slot);
}

/** Classic racks redrawn to scale: the list after it, and what had to move. */
export type RackMigration = {
  hardware: HardwareNode[];
  racks: string[];
  /** Devices that kept their rack but moved to free units, with the units they take now ("U14–U15"). */
  moved: { name: string; units: string }[];
  /** Devices set down beside their rack: what an elevation refuses, or what fits nowhere. */
  setDown: string[];
};

/**
 * Redraws classic racks to scale, keeping what the owner saw:
 * - the rack loses rack_style and is numbered from the top, so every unit
 *   number stays;
 * - each device keeps its row (rack_position, else where its stored y puts
 *   it) and gets an explicit height (its own, else the classic default), so
 *   no height changes; elevation-only keys go;
 * - what an elevation refuses (a VPS, a part) is set down in free room beside
 *   the rack (setDownBeside);
 * - devices that now take the same units are moved apart (repairClashes).
 */
export function migrateClassic(hardware: HardwareNode[], rackIds: readonly string[]): RackMigration | { error: string } {
  const racks = rackIds
    .map(id => hardware.find(node => node.id === id && node.type === 'rack'))
    .filter((rack): rack is HardwareNode => !!rack && isClassicRack(rack.details));
  if (racks.length === 0) return { error: 'There is no classic rack to redraw' };
  const changes = new Map<string, HardwareNode>();
  const setDown: string[] = [];
  const taken: CanvasBox[] = [];
  for (const rack of racks) {
    const details: HardwareSpec = { ...rack.details, rack_numbering: 'top' };
    delete details.rack_style;
    const migrated = { ...rack, details };
    changes.set(rack.id, migrated);
    const devices = hardware.filter(node => node.parent_id === rack.id);
    const drawn = hardware.map(node => (node.id === rack.id ? migrated : node));
    for (const device of devices) {
      if (!isRackable(device.type)) {
        const at = setDownBeside(drawn, migrated, rack.y, device, taken);
        setDown.push(device.name);
        changes.set(device.id, { ...device, ...at, parent_id: undefined, details: unmountedDetails(withoutElevationKeys(device.details)) });
        continue;
      }
      changes.set(device.id, {
        ...device,
        details: {
          ...withoutElevationKeys(device.details),
          rack_position: classicSlotOf(device.details, device.y),
          rack_units: deviceUnitsOf(device.type, device.details, 'classic'),
        },
      });
    }
  }
  const switched = hardware.map(node => changes.get(node.id) ?? node);
  const repaired = repairClashes(switched);
  const ids = new Set(racks.map(rack => rack.id));
  const moved: RackMigration['moved'] = [];
  const specs = new Map(racks.map(rack => [rack.id, rackSpecOf(changes.get(rack.id)?.details)]));
  for (const [index, node] of repaired.entries()) {
    const before = switched[index];
    if (!before.parent_id || !ids.has(before.parent_id) || node === before) continue;
    const spec = specs.get(before.parent_id);
    const slot = node.details?.rack_position;
    if (!node.parent_id) setDown.push(node.name);
    else if (spec && typeof slot === 'number' && slot !== before.details?.rack_position) {
      moved.push({ name: node.name, units: unitLabel(spec, slot, deviceUnitsOf(node.type, node.details, spec.style)) });
    }
  }
  return { hardware: repaired, racks: racks.map(rack => rack.id), moved, setDown };
}

/** "A", "A and B", "A, B and C". */
function listed(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * What a redraw says: "Main rack is now drawn to scale. Proxmox 2 moved to
 * U14–U15; GPU 1 was set down beside the rack."
 */
export function migrationMessage(
  rackNames: readonly string[],
  moved: RackMigration['moved'],
  setDown: readonly string[],
): string {
  const one = rackNames.length === 1;
  const lead = one ? `${rackNames[0]} is now drawn to scale.` : `${rackNames.length} racks are now drawn to scale.`;
  const parts: string[] = [];
  if (moved.length > 0) parts.push(listed(moved.map(device => `${device.name} moved to ${device.units}`)));
  if (setDown.length > 0) {
    parts.push(`${listed(setDown)} ${setDown.length === 1 ? 'was' : 'were'} set down beside ${one ? 'the rack' : 'their racks'}`);
  }
  return parts.length === 0 ? lead : `${lead} ${parts.join('; ')}.`;
}
