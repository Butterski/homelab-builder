import { toast } from 'sonner';
import type { HardwareNode, HardwareType } from '../../../../types';
import { useBuilderStore } from '../../store/builder-store';
import { besideRack } from '../../lib/rack/canvas';
import { dropTarget, type DropThing, type RackDrop } from '../../lib/rack/drop';
import { placedDetails } from '../../lib/rack/edits';
import {
  RACK_EQUIPMENT_PX,
  RACK_UNIT_PX,
  equipmentLeft,
  mountOf,
  mountRect,
  rackSpecOf,
  unitTop,
  type RackFace,
  type RackItemKind,
} from '../../lib/rack/geometry';
import { facesOf, rackContents } from '../../lib/rack/occupancy';
import { newToolNode } from '../../lib/toolbox-nodes';
import { movedPlace, steppedSlot, type Carried, type ElevationThing, type UnitCursor } from './rack-view-model';

// What the rack view changes, each through one store action (one undo step),
// with the refusal shown as the canvas shows it. Nothing is written while the
// view is read only: a review is open or the build is not loaded.

/** The common rack types the "+" menu adds, with the name a new one gets. */
export const NEW_RACK_DEVICES: ReadonlyArray<{ type: HardwareType; label: string; name: string }> = [
  { type: 'switch', label: 'Switch', name: 'New switch' },
  { type: 'server_v2', label: 'Server', name: 'New server' },
  { type: 'nas', label: 'NAS', name: 'New NAS' },
  { type: 'minipc', label: 'Mini PC', name: 'New mini PC' },
  { type: 'router', label: 'Router', name: 'New router' },
  { type: 'firewall', label: 'Firewall', name: 'New firewall' },
  { type: 'ups', label: 'UPS', name: 'New UPS' },
  { type: 'pdu', label: 'PDU', name: 'New PDU' },
];

function writable(): boolean {
  const state = useBuilderStore.getState();
  return !state.proposalPreview && state.buildStatus === 'ready';
}

const refused = (drop: RackDrop, rack: HardwareNode) => `${drop.label} in ${rack.name}.`;

/** Takes a device out of the rack: it is set down on the canvas beside the rack, at the height it had. */
export function takeOut(rack: HardwareNode, devices: readonly HardwareNode[], device: HardwareNode): void {
  if (!writable()) return;
  const spec = rackSpecOf(rack.details);
  const rect = mountRect(spec, facesOf(spec, devices), mountOf(device.type, device.details));
  const error = useBuilderStore.getState().unmountDevice(device.id, besideRack(rack, devices, rack.y + (rect?.y ?? 0)));
  if (error) toast.error(error);
}

export function removeThing(rack: HardwareNode, devices: readonly HardwareNode[], thing: ElevationThing): void {
  if (!writable()) return;
  if (thing.kind === 'device') takeOut(rack, devices, thing.node);
  else useBuilderStore.getState().removeRackItem(rack.id, thing.id);
}

/** Puts down what the pointer carried: on `drop` in the rack, or on the tray (taken out). */
export function putDown(rack: HardwareNode, devices: readonly HardwareNode[], carried: Carried, target: RackDrop | 'tray'): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  if (target === 'tray') {
    if (carried.kind === 'device' && carried.node.parent_id === rack.id) takeOut(rack, devices, carried.node);
    else if (carried.kind === 'item') store.removeRackItem(rack.id, carried.item.id);
    return;
  }
  if (!target.fits) {
    toast.error(refused(target, rack));
    return;
  }
  let error: string | null = null;
  if (carried.kind === 'device') {
    error = store.mountDevice(carried.node.id, rack.id, target);
    if (!error) store.selectNode(carried.node.id);
  } else if (carried.kind === 'item') {
    const { item } = carried;
    if (target.slot !== item.slot || target.face !== item.face || target.half !== item.half) {
      error = store.updateRackItem(rack.id, item.id, { slot: target.slot, face: target.face, half: target.half });
    }
    if (!error) store.selectRackItem(rack.id, item.id);
  } else {
    error = store.addRackItem(rack.id, carried.itemKind, { slot: target.slot, face: target.face, half: target.half });
  }
  if (error) toast.error(error);
}

/** Moves the selected thing by `step` units (the next free ones past them); one unit for a device is moveInRack. */
export function stepThing(rack: HardwareNode, devices: readonly HardwareNode[], thing: ElevationThing, direction: -1 | 1, step: number): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  if (thing.kind === 'device' && step === 1) {
    const error = store.moveInRack(thing.id, direction < 0 ? 'up' : 'down');
    if (error) toast.info(error);
    return;
  }
  const spec = rackSpecOf(rack.details);
  const contents = rackContents(spec, devices);
  const place =
    thing.kind === 'device'
      ? { id: thing.id, ...thing.mount }
      : { id: thing.id, slot: thing.item.slot, units: thing.item.units, face: thing.item.face, half: thing.item.half, depth: 'half' as const, side: null };
  const slot = steppedSlot(spec, contents, place, direction, step);
  if (slot === null) {
    toast.info(`No free units ${direction < 0 ? 'above' : 'below'} ${thing.name}`);
    return;
  }
  const error =
    thing.kind === 'device'
      ? store.mountDevice(thing.id, rack.id, movedPlace(thing.mount, slot))
      : store.updateRackItem(rack.id, thing.id, { slot });
  if (error) toast.error(error);
}

/**
 * Left or Right: a strip changes channel, a half-width thing changes half, a
 * full-width one goes to the front (Left) or the rear (Right), as the faces
 * stand side by side.
 */
export function sideways(rack: HardwareNode, thing: ElevationThing, toward: 'left' | 'right'): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  const face: RackFace = toward === 'left' ? 'front' : 'rear';
  let error: string | null = null;
  if (thing.kind === 'device') {
    const { mount } = thing;
    if (mount.side) {
      if (mount.side !== toward) error = store.updateMount(thing.id, { side: toward });
    } else if (mount.half) {
      if (mount.half !== toward) error = store.updateMount(thing.id, { half: toward });
    } else if (mount.face !== face) {
      error = store.updateMount(thing.id, { face });
    }
  } else {
    const { item } = thing;
    if (item.half) {
      if (item.half !== toward) error = store.updateRackItem(rack.id, item.id, { half: toward });
    } else if (item.face !== face) {
      error = store.updateRackItem(rack.id, item.id, { face });
    }
  }
  if (error) toast.error(error);
}

/** Moves a thing to the other face, at the same units. */
export function turnAround(rack: HardwareNode, thing: ElevationThing): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  const face: RackFace = (thing.kind === 'device' ? thing.mount.face : thing.item.face) === 'front' ? 'rear' : 'front';
  const error = thing.kind === 'device' ? store.updateMount(thing.id, { face }) : store.updateRackItem(rack.id, thing.id, { face });
  if (error) toast.error(error);
}

/** Full width, then the left half, then the right half. */
export function nextHalf(rack: HardwareNode, thing: ElevationThing): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  const half = thing.kind === 'device' ? thing.mount.half : thing.item.half;
  const next = half === null ? 'left' : half === 'left' ? 'right' : null;
  const error = thing.kind === 'device' ? store.updateMount(thing.id, { half: next }) : store.updateRackItem(rack.id, thing.id, { half: next });
  if (error) toast.error(error);
}

/** The drop of a device of `units` whose top is at the cursor's unit (the nearest free units to it). */
function dropAtCursor(rack: HardwareNode, devices: readonly HardwareNode[], cursor: UnitCursor, thing: DropThing): RackDrop | null {
  const spec = rackSpecOf(rack.details);
  const faces = facesOf(spec, devices);
  const units = thing.kind === 'device' ? mountOf(thing.type, thing.details).units : thing.units;
  const point = {
    x: equipmentLeft(spec, faces, cursor.face) + RACK_EQUIPMENT_PX[spec.width] / 2,
    y: unitTop(cursor.slot) + (Math.min(units, spec.size) * RACK_UNIT_PX) / 2,
  };
  return dropTarget(rack, devices, point, thing);
}

export type AddChoice =
  | { kind: 'item'; itemKind: RackItemKind }
  | { kind: 'tray'; device: HardwareNode }
  | { kind: 'new'; type: HardwareType; name: string };

/** What the "+" menu of a free unit adds there: an accessory, a device from the tray, or a new device (added and mounted in one step). */
export function addAtCursor(rack: HardwareNode, devices: readonly HardwareNode[], cursor: UnitCursor, choice: AddChoice): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  if (choice.kind === 'item') {
    const error = store.addRackItem(rack.id, choice.itemKind, { slot: cursor.slot, face: cursor.face });
    if (error) toast.error(error);
    return;
  }
  if (choice.kind === 'tray') {
    const { device } = choice;
    const drop = dropAtCursor(rack, devices, cursor, { kind: 'device', type: device.type, details: device.details, id: device.id });
    if (drop) putDown(rack, devices, { kind: 'device', node: device }, drop);
    return;
  }
  const node = newToolNode(choice.type, { name: choice.name }, { x: rack.x, y: rack.y });
  const drop = dropAtCursor(rack, devices, cursor, { kind: 'device', type: node.type, details: node.details });
  if (!drop) return;
  if (!drop.fits) {
    toast.error(refused(drop, rack));
    return;
  }
  store.addHardware({ ...node, parent_id: rack.id, details: placedDetails(node.details, drop) });
  store.selectNode(node.id);
}
