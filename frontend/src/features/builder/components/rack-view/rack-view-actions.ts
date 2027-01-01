import { toast } from 'sonner';
import type { HardwareNode, HardwareType } from '../../../../types';
import { withFreshChildIds } from '../../lib/hardware-instance';
import { useBuilderStore } from '../../store/builder-store';
import { setDownBeside } from '../../lib/rack/canvas';
import { dropTarget, type DropThing, type RackDrop } from '../../lib/rack/drop';
import { placedDetails } from '../../lib/rack/edits';
import {
  RACK_ITEM_KINDS,
  isRackItemKind,
  isRackable,
  mountOf,
  mountRect,
  rackSpecOf,
  unitLabel,
  type RackFace,
  type RackHalf,
  type RackItemKind,
} from '../../lib/rack/geometry';
import { facesOf, rackContents } from '../../lib/rack/occupancy';
import { RACK_ITEM_DRAG, type LibraryDrag } from '../../lib/rack/library-drag';
import { newToolNode } from '../../lib/toolbox-nodes';
import { nodeOfItem, placeDevice } from '../../../inventory/lib/place';
import type { InventoryDragData } from '../../../inventory/lib/inventory';
import {
  cursorPoint,
  movedPlace,
  placeOf,
  steppedSlot,
  type Carried,
  type ElevationThing,
  type UnitCursor,
} from './rack-view-model';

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

// As the canvas says it: the reason when the refusal is not about room ("NAS is 19-inch; Cabin is 10-inch.").
const refused = (drop: RackDrop, rack: HardwareNode) => drop.reason ?? `${drop.label} in ${rack.name}.`;

/** Takes a device out of the rack: it is set down on the canvas beside the rack, at the height it had, clear of every card. */
export function takeOut(rack: HardwareNode, devices: readonly HardwareNode[], device: HardwareNode): void {
  if (!writable()) return;
  const spec = rackSpecOf(rack.details);
  const rect = mountRect(spec, facesOf(spec, devices), mountOf(device.type, device.details));
  const store = useBuilderStore.getState();
  const error = store.unmountDevice(device.id, setDownBeside(store.hardwareNodes, rack, rack.y + (rect?.y ?? 0), device));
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
  const place = { id: thing.id, kind: thing.kind, itemKind: thing.kind === 'item' ? thing.item.kind : undefined, ...placeOf(thing) };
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
  const face: RackFace = placeOf(thing).face === 'front' ? 'rear' : 'front';
  const error = thing.kind === 'device' ? store.updateMount(thing.id, { face }) : store.updateRackItem(rack.id, thing.id, { face });
  if (error) toast.error(error);
}

/** Full width, then the left half, then the right half. */
export function nextHalf(rack: HardwareNode, thing: ElevationThing): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  const half = placeOf(thing).half;
  const next = half === null ? 'left' : half === 'left' ? 'right' : null;
  const error = thing.kind === 'device' ? store.updateMount(thing.id, { half: next }) : store.updateRackItem(rack.id, thing.id, { half: next });
  if (error) toast.error(error);
}

/** Renames a device or an accessory of the rack. */
export function rename(rack: HardwareNode, thing: ElevationThing, name: string): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  const trimmed = name.trim();
  if (thing.kind === 'item') {
    const error = store.updateRackItem(rack.id, thing.id, { label: trimmed });
    if (error) toast.error(error);
  } else if (trimmed && trimmed !== thing.node.name) {
    store.updateHardware(thing.id, { name: trimmed });
  }
}

/**
 * Where a thing put at the cursor goes: its top at the cursor's unit, in the
 * cursor's half when only that half is free, else the nearest free units.
 */
function dropAtCursor(rack: HardwareNode, devices: readonly HardwareNode[], cursor: UnitCursor, half: RackHalf | null, thing: DropThing): RackDrop | null {
  const spec = rackSpecOf(rack.details);
  const faces = facesOf(spec, devices);
  const units = thing.kind === 'device' ? mountOf(thing.type, thing.details).units : thing.units;
  // Aimed at the free half: a small device takes it (dropTarget), a large one finds its full width.
  return dropTarget(rack, devices, cursorPoint(spec, faces, cursor, half, units), thing);
}

/** Says where a thing put at a unit went when that is not just there: "NAS is 2U: put at U23–U24". */
function sayWhere(name: string, cursor: UnitCursor, drop: RackDrop, rack: HardwareNode) {
  const spec = rackSpecOf(rack.details);
  if (drop.slot === cursor.slot && drop.units === 1 && drop.face === cursor.face) return;
  const at = unitLabel(spec, drop.slot, drop.units);
  const moved = drop.slot > cursor.slot || drop.slot + drop.units <= cursor.slot || drop.face !== cursor.face;
  toast.info(
    moved
      ? `${unitLabel(spec, cursor.slot, 1)} has no room for ${name} (${drop.units}U): put at ${at}${drop.face !== cursor.face ? `, ${drop.face}` : ''}.`
      : `${name} is ${drop.units}U: put at ${at}.`,
  );
}

/** Selects the device just placed from the inventory: the node that stands for the item. */
function selectItemNode(itemId: string) {
  const node = nodeOfItem(itemId);
  if (node) useBuilderStore.getState().selectNode(node.id);
}

export type AddChoice =
  | { kind: 'item'; itemKind: RackItemKind }
  | { kind: 'tray'; device: HardwareNode }
  | { kind: 'inventory'; data: InventoryDragData }
  | { kind: 'new'; type: HardwareType; name: string };

/**
 * What the "+" menu of a free unit (or a tray chip put there) adds: an
 * accessory, a device from the tray, an owned device from the inventory, or a
 * new device, added and mounted in one step. It says where it went when that
 * is not exactly the unit, and why when it fits nowhere.
 */
/** Puts `choice` at the cursor; false when it was refused (and the owner told why). */
export function addAtCursor(rack: HardwareNode, devices: readonly HardwareNode[], cursor: UnitCursor, half: RackHalf | null, choice: AddChoice): boolean {
  if (!writable()) return false;
  const store = useBuilderStore.getState();
  if (choice.kind === 'item') {
    const error = store.addRackItem(rack.id, choice.itemKind, { slot: cursor.slot, face: cursor.face, half });
    if (error) toast.error(error);
    return !error;
  }
  const subject =
    choice.kind === 'tray'
      ? { name: choice.device.name, thing: { kind: 'device', type: choice.device.type, details: choice.device.details, id: choice.device.id, name: choice.device.name } as DropThing }
      : choice.kind === 'inventory'
        ? { name: choice.data.name, thing: { kind: 'device', type: choice.data.type, details: choice.data.details, name: choice.data.name } as DropThing }
        : { name: choice.name, thing: { kind: 'device', type: choice.type, details: {}, name: choice.name } as DropThing };
  const drop = dropAtCursor(rack, devices, cursor, half, subject.thing);
  if (!drop) {
    toast.error(`${subject.name} cannot be mounted in a rack.`);
    return false;
  }
  if (!drop.fits) {
    toast.error(refused(drop, rack));
    return false;
  }
  if (choice.kind === 'tray') {
    putDown(rack, devices, { kind: 'device', node: choice.device }, drop);
  } else if (choice.kind === 'inventory') {
    const result = placeDevice(choice.data, { x: rack.x, y: rack.y }, { parent_id: rack.id, details: placedDetails(choice.data.details, drop) });
    if (!result.ok) {
      toast.info(result.message);
      return false;
    }
    selectItemNode(choice.data.inventory.id);
  } else {
    const node = newToolNode(choice.type, { name: choice.name }, { x: rack.x, y: rack.y });
    store.addHardware({ ...node, parent_id: rack.id, details: placedDetails(node.details, drop) });
    store.selectNode(node.id);
  }
  sayWhere(subject.name, cursor, drop, rack);
  return true;
}

/** What the library (or My inventory) is dragging, as a thing a rack takes; null for anything else. */
export function libraryDropThing(drag: LibraryDrag): DropThing | null {
  if (drag.kind === 'item') return { kind: 'item', item: drag.itemKind, units: RACK_ITEM_KINDS[drag.itemKind].units };
  return isRackable(drag.type) ? { kind: 'device', type: drag.type, details: drag.details } : null;
}

/**
 * A drop from the library or My inventory onto the rack view, at `drop` (what
 * the preview showed). An accessory is added; a device from the library is
 * added and mounted; an owned device is placed from the inventory and mounted;
 * a service or a part is not for a rack and says so.
 */
export function dropFromLibrary(rack: HardwareNode, data: DataTransfer, drop: RackDrop | null): void {
  if (!writable()) return;
  const store = useBuilderStore.getState();
  const itemText = data.getData(RACK_ITEM_DRAG);
  if (itemText) {
    let item: { kind?: unknown; ports?: unknown } = {};
    try {
      item = JSON.parse(itemText);
    } catch {
      return;
    }
    if (!isRackItemKind(item.kind)) return;
    if (!drop?.fits) {
      toast.error(drop ? refused(drop, rack) : `There is no room for it in ${rack.name}.`);
      return;
    }
    const error = store.addRackItem(rack.id, item.kind, {
      slot: drop.slot,
      face: drop.face,
      half: drop.half,
      ...(typeof item.ports === 'number' ? { ports: item.ports } : {}),
    });
    if (error) toast.error(error);
    return;
  }
  if (data.getData('service-drag') === 'true') {
    toast.info('A service goes onto a device on the canvas, not into the units of a rack.');
    return;
  }
  let dropped: (Partial<HardwareNode> & { type?: HardwareType; inventory?: InventoryDragData['inventory'] }) | null = null;
  const json = data.getData('application/reactflow-data');
  const type = data.getData('application/reactflow') as HardwareType;
  try {
    dropped = json ? JSON.parse(json) : type ? { type, name: `New ${type.replace('_', ' ')}` } : null;
  } catch {
    dropped = null;
  }
  if (!dropped?.type) return;
  if (!isRackable(dropped.type)) {
    toast.info(`${dropped.name ?? 'It'} does not go into the units of a rack: drop it on the canvas.`);
    return;
  }
  if (!drop?.fits) {
    toast.error(drop ? refused(drop, rack) : `There is no room for it in ${rack.name}.`);
    return;
  }
  const mounted = { parent_id: rack.id, details: placedDetails(dropped.details, drop) };
  if (dropped.inventory) {
    const result = placeDevice(dropped as InventoryDragData, { x: rack.x, y: rack.y }, mounted);
    if (result.ok) selectItemNode(dropped.inventory.id);
    else toast.info(result.message);
    return;
  }
  const node = withFreshChildIds({
    ...newToolNode(dropped.type, dropped, { x: rack.x, y: rack.y }),
    ...mounted,
  });
  store.addHardware(node);
  store.selectNode(node.id);
}
