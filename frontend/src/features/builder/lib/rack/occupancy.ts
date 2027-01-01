import type { HardwareType } from '../../../../types';
import {
  fillsFromBottom,
  mountOf,
  rackFaces,
  type Mount,
  type RackDepth,
  type RackFace,
  type RackHalf,
  type RackItemKind,
  type RackSide,
  type RackSpec,
} from './geometry';

// Which units of a rack are taken, and where something still fits. Two things
// clash when their unit rows overlap, they overlap sideways (a half-width
// device takes one half), and they are on the same face or either one fills
// the depth of the rack, except that a device may stand on a shelf (in the
// shelf's units). Vertical strips only clash with strips in the same
// side channel of the same face. The backend applies the same rules on save
// (backend/internal/rack).

/** The faces a rack is drawn with, given the devices mounted in it. */
export function facesOf(spec: RackSpec, devices: ReadonlyArray<{ type: HardwareType | string; details?: unknown }>): RackFace[] {
  return rackFaces(
    spec,
    devices.some(device => mountOf(device.type, device.details, spec.style).face === 'rear'),
  );
}

/** Something that takes units: a device panel or an accessory. */
export interface Block {
  id: string;
  kind: 'device' | 'item';
  name: string;
  slot: number;
  units: number;
  face: RackFace;
  half: RackHalf | null;
  depth: RackDepth;
  /** A shelf: devices may stand in its units; other accessories may not. */
  surface?: boolean;
}

/** A vertical strip in a side channel. */
export interface Strip {
  id: string;
  name: string;
  slot: number;
  units: number;
  face: RackFace;
  side: RackSide;
}

/** What a device or an accessory needs to fit somewhere. */
export interface Want {
  kind: 'device' | 'item';
  units: number;
  face: RackFace;
  half: RackHalf | null;
  depth: RackDepth;
  /** A shelf being placed: it may go under devices. */
  surface?: boolean;
}

export interface MountedDevice {
  id: string;
  name: string;
  type: HardwareType | string;
  details?: unknown;
}

/** The contents of a rack, from its accessories and the devices whose parent it is. */
export interface RackContents {
  blocks: Block[];
  strips: Strip[];
  /** Devices without a unit yet, in the order given. */
  unplaced: MountedDevice[];
  mounts: Map<string, Mount>;
}

export function rackContents(spec: RackSpec, devices: readonly MountedDevice[]): RackContents {
  const blocks: Block[] = spec.items.map(item => ({
    id: item.id,
    kind: 'item',
    name: item.label,
    slot: item.slot,
    units: item.units,
    face: item.face,
    half: item.half,
    depth: 'half',
    ...(item.kind === 'shelf' ? { surface: true } : {}),
  }));
  const strips: Strip[] = [];
  const unplaced: MountedDevice[] = [];
  const mounts = new Map<string, Mount>();
  for (const device of devices) {
    const mount = mountOf(device.type, device.details, spec.style);
    mounts.set(device.id, mount);
    if (mount.slot === null) {
      unplaced.push(device);
      continue;
    }
    if (mount.side) {
      strips.push({ id: device.id, name: device.name, slot: mount.slot, units: mount.units, face: mount.face, side: mount.side });
      continue;
    }
    blocks.push({
      id: device.id,
      kind: 'device',
      name: device.name,
      slot: mount.slot,
      units: mount.units,
      face: mount.face,
      half: mount.half,
      depth: mount.depth,
    });
  }
  return { blocks, strips, unplaced, mounts };
}

const rowsOverlap = (a: { slot: number; units: number }, b: { slot: number; units: number }) =>
  a.slot < b.slot + b.units && b.slot < a.slot + a.units;

const halvesOverlap = (a: RackHalf | null, b: RackHalf | null) => a === null || b === null || a === b;

/** The half of the other face a half takes: the rear is seen from the rear, so left and right swap. */
export function mirroredHalf(half: RackHalf | null): RackHalf | null {
  return half === 'left' ? 'right' : half === 'right' ? 'left' : null;
}

/** The space a block or a want takes; `kind` absent counts as an accessory. */
export type Space = Pick<Block, 'slot' | 'units' | 'face' | 'half' | 'depth'> & {
  kind?: Block['kind'];
  surface?: boolean;
};

/**
 * Whether a device stands on a shelf: on the same face, within the shelf's
 * width, with its bottom at or above the shelf's ledge (its lowest unit). It
 * may reach above the shelf's units.
 */
function standsOn(thing: Space, shelf: Space): boolean {
  return (
    thing.kind === 'device' &&
    shelf.surface === true &&
    thing.face === shelf.face &&
    (shelf.half === null || thing.half === shelf.half) &&
    thing.slot + thing.units <= shelf.slot + shelf.units
  );
}

/**
 * Whether two things in the units of a rack take the same space. On the same
 * face their halves overlap as drawn; across faces (through a full-depth
 * device) the front's left half is the rear's right half. A device standing
 * on a shelf (standsOn) shares its units; anything else clashes with it.
 */
export function blocksClash(a: Space, b: Space): boolean {
  if (!rowsOverlap(a, b)) return false;
  if (standsOn(a, b) || standsOn(b, a)) return false;
  if (a.face === b.face) return halvesOverlap(a.half, b.half);
  return (a.depth === 'full' || b.depth === 'full') && halvesOverlap(a.half, mirroredHalf(b.half));
}

export function stripsClash(a: Omit<Strip, 'id' | 'name'>, b: Omit<Strip, 'id' | 'name'>): boolean {
  return a.face === b.face && a.side === b.side && rowsOverlap(a, b);
}

/** Every pair that takes the same space, each pair once, in order. */
export function clashes(contents: Pick<RackContents, 'blocks' | 'strips'>): Array<[{ id: string; name: string }, { id: string; name: string }]> {
  const pairs: Array<[{ id: string; name: string }, { id: string; name: string }]> = [];
  const { blocks, strips } = contents;
  for (let i = 0; i < blocks.length; i++)
    for (let j = i + 1; j < blocks.length; j++) if (blocksClash(blocks[i], blocks[j])) pairs.push([blocks[i], blocks[j]]);
  for (let i = 0; i < strips.length; i++)
    for (let j = i + 1; j < strips.length; j++) if (stripsClash(strips[i], strips[j])) pairs.push([strips[i], strips[j]]);
  return pairs;
}

/** Whether `want` fits with its top in `slot`, ignoring the thing with id `ignoreId` (the one being moved). */
export function fitsAt(
  spec: Pick<RackSpec, 'size'>,
  blocks: readonly Block[],
  want: Want,
  slot: number,
  ignoreId?: string | null,
): boolean {
  if (!Number.isInteger(slot) || slot < 0 || slot + want.units > spec.size) return false;
  const place = { ...want, slot };
  return blocks.every(block => block.id === ignoreId || !blocksClash(place, block));
}

/**
 * The slot nearest to `preferred` where `want` fits (upwards first on a tie);
 * null when the rack has no room for it. A device goes on a shelf only when
 * it is put there (`preferred` lies within the shelf's units, on its face and
 * within its width) or no empty units are left.
 */
export function nearestFreeSlot(
  spec: Pick<RackSpec, 'size'>,
  blocks: readonly Block[],
  want: Want,
  preferred: number,
  ignoreId?: string | null,
): number | null {
  const search = (among: readonly Block[]) => {
    for (let distance = 0; distance < spec.size; distance++) {
      if (fitsAt(spec, among, want, preferred - distance, ignoreId)) return preferred - distance;
      if (fitsAt(spec, among, want, preferred + distance, ignoreId)) return preferred + distance;
    }
    return null;
  };
  if (want.kind !== 'device' || !blocks.some(block => block.surface && block.id !== ignoreId)) return search(blocks);
  const putOnShelf = blocks.some(
    block =>
      block.surface &&
      block.id !== ignoreId &&
      block.face === want.face &&
      (block.half === null || block.half === want.half) &&
      preferred >= block.slot &&
      preferred + want.units <= block.slot + block.units,
  );
  if (putOnShelf) return search(blocks);
  return search(solidShelves(blocks)) ?? search(blocks);
}

/** The blocks with every shelf as solid as any other accessory: devices do not stand on them. */
function solidShelves(blocks: readonly Block[]): Block[] {
  return blocks.map(block => (block.surface ? { ...block, surface: false } : block));
}

/**
 * The first slot from the top (or from the bottom) where `want` fits; null when
 * there is none. Empty units come first: a shelf is only used when nothing
 * else is free.
 */
export function firstFreeSlot(
  spec: Pick<RackSpec, 'size'>,
  blocks: readonly Block[],
  want: Want,
  from: 'top' | 'bottom',
  ignoreId?: string | null,
): number | null {
  const last = spec.size - want.units;
  const scan = (among: readonly Block[]) => {
    for (let step = 0; step <= last; step++) {
      const slot = from === 'top' ? step : last - step;
      if (fitsAt(spec, among, want, slot, ignoreId)) return slot;
    }
    return null;
  };
  if (!blocks.some(block => block.surface)) return scan(blocks);
  return scan(solidShelves(blocks)) ?? scan(blocks);
}

/** The slot nearest to `preferred` where a strip of `units` fits in its channel; null when there is none. */
export function nearestFreeStripSlot(
  spec: Pick<RackSpec, 'size'>,
  strips: readonly Strip[],
  want: { units: number; face: RackFace; side: RackSide },
  preferred: number,
  ignoreId?: string | null,
): number | null {
  const fits = (slot: number) =>
    slot >= 0 &&
    slot + want.units <= spec.size &&
    strips.every(strip => strip.id === ignoreId || !stripsClash({ ...want, slot }, strip));
  for (let distance = 0; distance < spec.size; distance++) {
    if (fits(preferred - distance)) return preferred - distance;
    if (fits(preferred + distance)) return preferred + distance;
  }
  return null;
}

/** What a device of `type` with these details needs to fit, at the face and width it asks for. */
export function wantOf(mount: Mount): Want {
  return { kind: 'device', units: mount.units, face: mount.face, half: mount.half, depth: mount.depth };
}

/** What an accessory needs to fit: its units at its face and half; a shelf may go under devices. */
export function itemWant(item: { kind: RackItemKind; units: number; face: RackFace; half: RackHalf | null }): Want {
  return {
    kind: 'item',
    units: item.units,
    face: item.face,
    half: item.half,
    depth: 'half',
    ...(item.kind === 'shelf' ? { surface: true } : {}),
  };
}

/**
 * Units for the devices that have none: in the order given, each takes the
 * first gap that fits, from the top, or from the bottom for a UPS or a PDU.
 * A device that fits nowhere is left out of the result.
 */
export function placeUnplaced(spec: Pick<RackSpec, 'size'>, contents: RackContents): Map<string, number> {
  const blocks = [...contents.blocks];
  const strips = [...contents.strips];
  const placed = new Map<string, number>();
  for (const device of contents.unplaced) {
    const mount = contents.mounts.get(device.id) as Mount;
    if (mount.side) {
      const slot = nearestFreeStripSlot(spec, strips, { units: mount.units, face: mount.face, side: mount.side }, 0);
      if (slot === null) continue;
      strips.push({ id: device.id, name: device.name, slot, units: mount.units, face: mount.face, side: mount.side });
      placed.set(device.id, slot);
      continue;
    }
    const want = wantOf(mount);
    const slot = firstFreeSlot(spec, blocks, want, fillsFromBottom(device.type) ? 'bottom' : 'top');
    if (slot === null) continue;
    blocks.push({ id: device.id, name: device.name, slot, ...want });
    placed.set(device.id, slot);
  }
  return placed;
}

/**
 * The slots everything takes when the rack becomes `size` units tall, so that
 * every device keeps its unit number: with U1 at the bottom everything moves
 * down by the units added; with U1 at the top nothing moves. The error names
 * the first thing that would no longer fit.
 */
export function slotsAfterResize(
  spec: Pick<RackSpec, 'size' | 'numbering'>,
  size: number,
  things: ReadonlyArray<{ id: string; name: string; slot: number; units: number }>,
): { slots: Map<string, number> } | { error: string } {
  const shift = spec.numbering === 'top' ? 0 : size - spec.size;
  const slots = new Map<string, number>();
  for (const thing of things) {
    const slot = thing.slot + shift;
    if (slot < 0 || slot + thing.units > size) {
      return { error: `${thing.name} would no longer fit in ${size} units` };
    }
    slots.set(thing.id, slot);
  }
  return { slots };
}

/**
 * Units taken on a face: by what is mounted there, and by full-depth devices
 * mounted on the other face.
 */
export function usedUnits(spec: Pick<RackSpec, 'size'>, blocks: readonly Block[], face: RackFace): number {
  const taken = new Array<boolean>(spec.size).fill(false);
  for (const block of blocks) {
    if (block.face !== face && block.depth !== 'full') continue;
    for (let row = block.slot; row < block.slot + block.units && row < spec.size; row++) {
      if (row >= 0) taken[row] = true;
    }
  }
  return taken.filter(Boolean).length;
}
