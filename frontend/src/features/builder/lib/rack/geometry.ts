import type { HardwareType } from '../../../../types';
import { hasNetworkPorts, isFloorNode, nodeHasDynamicPorts } from '../../../../lib/hardware-config';
import { secondaryHandles } from '../host-interfaces';
import { getNodePortCount } from '../port-count';
import { POWER_IN_PREFIX, POWER_OUT_PREFIX, powerInputCount, powerOutputCount } from '../power-ports';

// A rack as the canvas draws it: an elevation to scale, seen from the front
// and, when something is mounted at the back, from the rear beside it.
//
// Every place that draws, places, routes or checks a rack reads this file:
// the rack card and its device panels, the canvas's drag and drop, the cable
// routes, the layout engine, the setup guide and the pictures. The backend
// repeats the same rules in backend/internal/rack (rack.go); both test against
// backend/internal/rack/testdata/vectors.json, so the two cannot drift.
//
// Stored keys
//   rack:    rack_size (1..60, default 24), rack_width (19 | 10, default 19),
//            rack_numbering ('top' puts U1 at the top; default U1 at the bottom),
//            rack_show_rear (true shows the rear even when nothing is there),
//            rack_items (accessories: see RackItem),
//            rack_style ('classic' only: a rack that existed before the
//            elevation keeps its old look until its owner switches it; see
//            "Classic racks" below).
//   device:  rack_position (the unit row its top sits in, 0-based from the TOP
//            of the rack; independent of the numbering), rack_units (its
//            height; a vertical strip's length), rack_face (front | rear),
//            rack_half (left | right: half the width), rack_depth (full |
//            half), rack_mount ('side': a vertical PDU in a side channel that
//            takes no units) with rack_side (left | right).

// ─── Types ──────────────────────────────────────────────────────────────────

export type RackWidth = 19 | 10;
export type RackFace = 'front' | 'rear';
export type RackHalf = 'left' | 'right';
export type RackDepth = 'full' | 'half';
export type RackSide = 'left' | 'right';
export type RackNumbering = 'bottom' | 'top';
export type RackItemKind = 'patch_panel' | 'blank' | 'shelf' | 'cable_manager' | 'brush';
/** How a rack is drawn: as an elevation, or the classic column of cards (see "Classic racks"). */
export type RackStyle = 'elevation' | 'classic';

/** An accessory: it takes units but is not a network device and has no cables. */
export interface RackItem {
  id: string;
  kind: RackItemKind;
  /** The owner's label, or the kind's name. */
  label: string;
  slot: number;
  units: number;
  face: RackFace;
  half: RackHalf | null;
  /** Ports of a patch panel; 0 for every other kind. */
  ports: number;
}

/** A rack's own settings, read from its details. */
export interface RackSpec {
  size: number;
  width: RackWidth;
  numbering: RackNumbering;
  /** The owner asked to see the rear; it is shown anyway when something is mounted there. */
  showRear: boolean;
  items: RackItem[];
  /** A classic rack is one column, numbered from the top, without a rear, halves or accessories. */
  style: RackStyle;
}

/** Where and how a device sits in its rack, read from its details. */
export interface Mount {
  /** The top unit row it takes, 0-based from the top; null when it has none (it is placed in the first free gap). */
  slot: number | null;
  /** Units it takes; for a strip, its length in units. */
  units: number;
  face: RackFace;
  /** Half the width, on that side; null for the full width. */
  half: RackHalf | null;
  /** A full-depth device takes its units at the front and at the rear. */
  depth: RackDepth;
  /** Set for a vertical strip (a 0U PDU) in that side channel: it takes no units. */
  side: RackSide | null;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ─── Limits and defaults ────────────────────────────────────────────────────

export const DEFAULT_RACK_SIZE = 24;
export const MAX_RACK_SIZE = 60;
export const MAX_RACK_ITEMS = 100;
export const MAX_ITEM_LABEL = 40;
export const MAX_PATCH_PORTS = 96;
/** Sizes offered in a list; any whole number from 1 to MAX_RACK_SIZE is allowed. */
export const RACK_SIZES: readonly number[] = [4, 6, 8, 9, 12, 15, 18, 22, 24, 27, 32, 36, 42, 45, 47, 48];

/** Units a device of a type takes when it does not say. */
export const DEFAULT_DEVICE_U: Readonly<Partial<Record<string, number>>> = {
  server: 2,
  server_v2: 2,
  nas: 2,
  pc: 4,
  ups: 2,
  router: 1,
  firewall: 1,
  switch: 1,
  minipc: 1,
  sbc: 1,
  access_point: 1,
  modem: 1,
  pdu: 1,
};

/** Types that fill the depth of a rack unless they say otherwise. */
const FULL_DEPTH_TYPES: Readonly<Record<string, true>> = { server: true, server_v2: true, nas: true, ups: true, pc: true };

/** Types that are placed from the bottom of a rack up when they have no unit: heavy and power. */
const BOTTOM_FIRST_TYPES: Readonly<Record<string, true>> = { ups: true, pdu: true };

/** What an accessory is called and takes when nothing else is said. */
export const RACK_ITEM_KINDS: Readonly<Record<RackItemKind, { label: string; units: number; ports: number }>> = {
  patch_panel: { label: 'Patch panel', units: 1, ports: 24 },
  blank: { label: 'Blanking panel', units: 1, ports: 0 },
  shelf: { label: 'Shelf', units: 1, ports: 0 },
  cable_manager: { label: 'Cable manager', units: 1, ports: 0 },
  brush: { label: 'Brush panel', units: 1, ports: 0 },
};

export const isRackItemKind = (value: unknown): value is RackItemKind =>
  typeof value === 'string' && Object.hasOwn(RACK_ITEM_KINDS, value);

/** Parts go into a device (a server, a NAS), never into the units of a rack. */
const PART_TYPES: Readonly<Record<string, true>> = { cpu: true, gpu: true, disk: true, hba: true, pcie: true, ram: true };

/** Whether a device of this type can be mounted in a rack: not a rack, a VPS, a floor type or a part. */
export function isRackable(type: HardwareType | string): boolean {
  return type !== 'rack' && type !== 'vps' && !Object.hasOwn(PART_TYPES, type) && !isFloorNode(type as HardwareType);
}

/** Whether a device of this type can be mounted as a vertical strip in a side channel. */
export const canMountAtSide = (type: HardwareType | string) => type === 'pdu';

/** Whether a device without a unit goes in from the bottom of the rack. */
export const fillsFromBottom = (type: HardwareType | string) => Object.hasOwn(BOTTOM_FIRST_TYPES, type);

// ─── Reading details ────────────────────────────────────────────────────────

const record = (details: unknown): Record<string, unknown> =>
  details && typeof details === 'object' ? (details as Record<string, unknown>) : {};

/** A whole number stored in details; null when it is absent or not a whole number. */
function wholeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

export function rackSizeOf(details: unknown): number {
  const size = wholeNumber(record(details).rack_size);
  return size !== null && size >= 1 && size <= MAX_RACK_SIZE ? size : DEFAULT_RACK_SIZE;
}

export function rackSpecOf(details: unknown): RackSpec {
  const raw = record(details);
  const size = rackSizeOf(raw);
  if (raw.rack_style === 'classic') {
    // What a classic rack drew: one 19-inch column, U1 at the top, nothing else.
    return { size, width: 19, numbering: 'top', showRear: false, items: [], style: 'classic' };
  }
  return {
    size,
    width: raw.rack_width === 10 ? 10 : 19,
    numbering: raw.rack_numbering === 'top' ? 'top' : 'bottom',
    showRear: raw.rack_show_rear === true,
    items: rackItemsOf(raw.rack_items, size),
    style: 'elevation',
  };
}

/**
 * The accessories of a rack. An entry that is not an object with an id and a
 * known kind is left out; numbers outside the rack are clamped into it, so a
 * rack that was made smaller by hand still draws (the save refuses it).
 */
export function rackItemsOf(value: unknown, size: number): RackItem[] {
  if (!Array.isArray(value)) return [];
  const items: RackItem[] = [];
  for (const entry of value) {
    const raw = record(entry);
    if (typeof raw.id !== 'string' || !raw.id || !isRackItemKind(raw.kind)) continue;
    const kind = raw.kind;
    const units = Math.min(size, Math.max(1, wholeNumber(raw.units) ?? RACK_ITEM_KINDS[kind].units));
    const slot = Math.min(size - units, Math.max(0, wholeNumber(raw.position) ?? 0));
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : RACK_ITEM_KINDS[kind].label;
    const ports =
      kind === 'patch_panel'
        ? Math.min(MAX_PATCH_PORTS, Math.max(1, wholeNumber(raw.ports) ?? RACK_ITEM_KINDS.patch_panel.ports))
        : 0;
    items.push({
      id: raw.id,
      kind,
      label,
      slot,
      units,
      face: raw.face === 'rear' ? 'rear' : 'front',
      half: raw.half === 'left' || raw.half === 'right' ? raw.half : null,
      ports,
    });
  }
  return items;
}

/** The units a device takes: its own rack_units, else the default of its type (in a rack of that style), else 1. */
export function deviceUnitsOf(type: HardwareType | string, details: unknown, style: RackStyle = 'elevation'): number {
  const own = wholeNumber(record(details).rack_units);
  if (own !== null && own >= 1) return own;
  return (style === 'classic' ? CLASSIC_DEVICE_U[type] : DEFAULT_DEVICE_U[type]) ?? 1;
}

/**
 * The rack width a device is built for, from its form factor ("1U rack",
 * "2U rack" are 19-inch; a form factor naming 10 inches is 10-inch); null when
 * nothing says. A 19-inch device does not go into a 10-inch rack.
 */
export function deviceWidthOf(details: unknown): RackWidth | null {
  const form = record(details).form_factor;
  if (typeof form !== 'string') return null;
  if (/\b10\s*(?:"|''|-?\s*inch|in\b)/i.test(form)) return 10;
  if (/\d+\s*u\s*rack/i.test(form)) return 19;
  return null;
}

/** Where and how a device sits, read from its details; in a classic rack always at the front, full width. */
export function mountOf(type: HardwareType | string, details: unknown, style: RackStyle = 'elevation'): Mount {
  const raw = record(details);
  if (style === 'classic') {
    const row = wholeNumber(raw.rack_position);
    return {
      slot: row !== null && row >= 0 ? row : null,
      units: deviceUnitsOf(type, raw, 'classic'),
      face: 'front',
      half: null,
      depth: 'half',
      side: null,
    };
  }
  const side = canMountAtSide(type) && raw.rack_mount === 'side' ? (raw.rack_side === 'left' ? 'left' : 'right') : null;
  const slot = wholeNumber(raw.rack_position);
  return {
    slot: slot !== null && slot >= 0 ? slot : null,
    units: deviceUnitsOf(type, raw),
    face: raw.rack_face === 'rear' ? 'rear' : 'front',
    half: side === null && (raw.rack_half === 'left' || raw.rack_half === 'right') ? raw.rack_half : null,
    depth:
      raw.rack_depth === 'full' || raw.rack_depth === 'half'
        ? raw.rack_depth
        : Object.hasOwn(FULL_DEPTH_TYPES, type)
          ? 'full'
          : 'half',
    side,
  };
}

// ─── Unit numbers ───────────────────────────────────────────────────────────

/** The number printed on the rail at a unit row (0-based from the top). */
export function unitNumber(spec: Pick<RackSpec, 'size' | 'numbering'>, slot: number): number {
  return spec.numbering === 'top' ? slot + 1 : spec.size - slot;
}

/** The lowest and highest unit numbers of `units` rows from `slot` down. */
export function unitSpan(
  spec: Pick<RackSpec, 'size' | 'numbering'>,
  slot: number,
  units: number,
): { low: number; high: number } {
  const a = unitNumber(spec, slot);
  const b = unitNumber(spec, slot + Math.max(1, units) - 1);
  return { low: Math.min(a, b), high: Math.max(a, b) };
}

/** "U12", or "U12–U13" for more than one unit. */
export function unitLabel(spec: Pick<RackSpec, 'size' | 'numbering'>, slot: number, units: number): string {
  const { low, high } = unitSpan(spec, slot, units);
  return low === high ? `U${low}` : `U${low}–U${high}`;
}

/** The top row of a device whose lowest unit number is `low`: the inverse of unitSpan(...).low. */
export function slotForLowestUnit(spec: Pick<RackSpec, 'size' | 'numbering'>, low: number, units: number): number {
  return spec.numbering === 'top' ? low - 1 : spec.size - low - Math.max(1, units) + 1;
}

// ─── Drawing ────────────────────────────────────────────────────────────────

/**
 * Pixels per unit. The equipment of a 19-inch rack is ten units wide, close to
 * a real rack (19 inches to 1.75), and a 1U panel has room for a line of text
 * above its row of ports.
 */
export const RACK_UNIT_PX = 36;
/** Name and figures, on two lines. */
export const RACK_HEADER_PX = 58;
/** Under the header: the face names; cables cross from side to side here. */
export const RACK_TRAY_PX = 22;
/** Under the last unit: the plinth; cables cross here too. */
export const RACK_FOOTER_PX = 22;
/** A cable channel at each side of an elevation; a vertical PDU stands in its outer part, cables in the rest. */
export const RACK_DUCT_PX = 30;
/** A mounting rail with the unit numbers. */
export const RACK_RAIL_PX = 26;
/** Between the front and the rear elevation. */
export const RACK_FACE_GAP_PX = 40;
/** Room between a panel and its unit rows: two stacked panels have a seam of twice this, where cables run. */
export const PANEL_INSET_PX = 2;
/** The rack ears at both ends of a panel; the inputs of a device sit on them. */
export const PANEL_EAR_PX = 12;
/** A vertical strip in a side channel. */
export const STRIP_WIDTH_PX = 12;

export const RACK_EQUIPMENT_PX: Readonly<Record<RackWidth, number>> = { 19: 360, 10: 190 };

/** The width of one elevation: channel, rail, equipment, rail, channel. */
export function elevationWidth(width: RackWidth): number {
  return 2 * RACK_DUCT_PX + 2 * RACK_RAIL_PX + RACK_EQUIPMENT_PX[width];
}

/** The faces drawn: the front, and the rear when the owner asked for it or something is mounted there. */
export function rackFaces(spec: Pick<RackSpec, 'showRear' | 'items'>, rearInUse: boolean): RackFace[] {
  return spec.showRear || rearInUse || spec.items.some(item => item.face === 'rear') ? ['front', 'rear'] : ['front'];
}

/** The left edge of a face's elevation inside the rack card. */
export function faceLeft(spec: Pick<RackSpec, 'width'>, faces: readonly RackFace[], face: RackFace): number {
  return face === 'rear' && faces.includes('rear') ? elevationWidth(spec.width) + RACK_FACE_GAP_PX : 0;
}

/** The left edge of a face's equipment area (between the rails). */
export function equipmentLeft(spec: Pick<RackSpec, 'width'>, faces: readonly RackFace[], face: RackFace): number {
  return faceLeft(spec, faces, face) + RACK_DUCT_PX + RACK_RAIL_PX;
}

/** The top of the first unit row. */
export const RACK_BODY_TOP = RACK_HEADER_PX + RACK_TRAY_PX;

/** The top of a unit row (0-based from the top). */
export const unitTop = (slot: number) => RACK_BODY_TOP + slot * RACK_UNIT_PX;

/** The size of the rack card. */
export function rackBox(
  spec: Pick<RackSpec, 'size' | 'width'> & { style?: RackStyle },
  faces: readonly RackFace[],
): { width: number; height: number } {
  if (spec.style === 'classic') return classicRackBox(spec.size);
  const one = elevationWidth(spec.width);
  return {
    width: faces.length > 1 ? 2 * one + RACK_FACE_GAP_PX : one,
    height: RACK_BODY_TOP + spec.size * RACK_UNIT_PX + RACK_FOOTER_PX,
  };
}

/** Where a device panel, an accessory or a depth shadow is drawn, relative to the rack card. */
export function unitsRect(
  spec: Pick<RackSpec, 'width'>,
  faces: readonly RackFace[],
  place: { slot: number; units: number; face: RackFace; half: RackHalf | null },
): Rect {
  const full = RACK_EQUIPMENT_PX[spec.width];
  const width = place.half ? full / 2 : full;
  const x = equipmentLeft(spec, faces, place.face) + (place.half === 'right' ? full / 2 : 0);
  return {
    x: x + PANEL_INSET_PX,
    y: unitTop(place.slot) + PANEL_INSET_PX,
    width: width - 2 * PANEL_INSET_PX,
    height: place.units * RACK_UNIT_PX - 2 * PANEL_INSET_PX,
  };
}

/** Where a vertical strip stands: in the outer part of its side channel. */
export function stripRect(
  spec: Pick<RackSpec, 'width'>,
  faces: readonly RackFace[],
  place: { slot: number; units: number; face: RackFace; side: RackSide },
): Rect {
  const left = faceLeft(spec, faces, place.face);
  return {
    x: place.side === 'left' ? left + 1 : left + elevationWidth(spec.width) - 1 - STRIP_WIDTH_PX,
    y: unitTop(place.slot) + PANEL_INSET_PX,
    width: STRIP_WIDTH_PX,
    height: place.units * RACK_UNIT_PX - 2 * PANEL_INSET_PX,
  };
}

/** Where a mounted device is drawn; null while it has no unit. */
export function mountRect(
  spec: Pick<RackSpec, 'width'> & { style?: RackStyle },
  faces: readonly RackFace[],
  mount: Mount,
): Rect | null {
  if (mount.slot === null) return null;
  if (spec.style === 'classic') return classicMountRect(mount.slot, mount.units);
  return mount.side
    ? stripRect(spec, faces, { slot: mount.slot, units: mount.units, face: mount.face, side: mount.side })
    : unitsRect(spec, faces, { slot: mount.slot, units: mount.units, face: mount.face, half: mount.half });
}

/**
 * Where a point in the rack card lands when something `units` tall is dropped
 * there; null outside every face. `anchorY` is how far below its top the
 * pointer holds a thing that is being moved (rack-card px), so a thing grabbed
 * by its name stays where it is until the pointer has moved half a unit.
 * Without it (something new from the library or a tray) the thing's middle
 * goes where the pointer is. `anchorX` is the same across: a half-width thing
 * changes half when its own middle crosses the rack's, not the pointer.
 */
export function mountTargetAt(
  spec: Pick<RackSpec, 'size' | 'width'>,
  faces: readonly RackFace[],
  point: { x: number; y: number },
  units: number,
  halfWidth: boolean,
  anchorY?: number,
  anchorX?: number,
): { face: RackFace; slot: number; half: RackHalf | null } | null {
  const elevation = elevationWidth(spec.width);
  const face = faces.find(candidate => {
    const left = faceLeft(spec, faces, candidate);
    return point.x >= left && point.x < left + elevation;
  });
  if (!face) return null;
  const { height } = rackBox(spec, faces);
  if (point.y < 0 || point.y > height) return null;
  const span = Math.min(Math.max(1, units), spec.size);
  const top = anchorY === undefined ? point.y - (span * RACK_UNIT_PX) / 2 : point.y - anchorY;
  const wanted = Math.round((top - RACK_BODY_TOP) / RACK_UNIT_PX);
  const slot = Math.min(spec.size - span, Math.max(0, wanted));
  const middle = equipmentLeft(spec, faces, face) + RACK_EQUIPMENT_PX[spec.width] / 2;
  const centre = anchorX === undefined ? point.x : point.x - anchorX + RACK_EQUIPMENT_PX[spec.width] / 4;
  return { face, slot, half: halfWidth ? (centre < middle ? 'left' : 'right') : null };
}

// ─── Classic racks ──────────────────────────────────────────────────────────
//
// Before the elevation, a rack was a column 280 px wide with 90 px per unit,
// numbered from the top, and a device in it was its full card, kept inside the
// column by React Flow. Every rack that existed then was marked
// rack_style: 'classic' once by the backend at startup (MarkClassicRacks), and
// keeps that look and behaviour until its owner switches it to the elevation
// (migrateRack); a rack made since has no rack_style and is an elevation.
// Nothing makes a new classic rack.

export const CLASSIC_UNIT_PX = 90;
export const CLASSIC_WIDTH_PX = 280;
export const CLASSIC_HEADER_PX = 40;
export const CLASSIC_FOOTER_PX = 8;
/** The rail with the unit numbers, left of the cards. */
export const CLASSIC_RAIL_PX = 28;
/** Room between a card and the one in the next units. */
export const CLASSIC_DEVICE_GAP_PX = 6;

/** Units a device took in a classic rack when it did not say: the classic defaults, parts included. */
export const CLASSIC_DEVICE_U: Readonly<Partial<Record<string, number>>> = {
  server: 2,
  server_v2: 2,
  firewall: 1,
  vps: 1,
  switch: 1,
  router: 2,
  nas: 2,
  pc: 4,
  minipc: 1,
  sbc: 1,
  access_point: 1,
  ups: 4,
  pdu: 1,
  hba: 1,
  gpu: 2,
  cpu: 1,
  disk: 1,
  pcie: 1,
  modem: 1,
};

export const isClassicRack = (details: unknown): boolean => record(details).rack_style === 'classic';

/** What a classic rack took: anything but a rack and a floor type, a VPS and parts included. */
export const isClassicMountable = (type: HardwareType | string): boolean =>
  type !== 'rack' && !isFloorNode(type as HardwareType);

/** The size of a classic rack card. */
export function classicRackBox(size: number): { width: number; height: number } {
  return { width: CLASSIC_WIDTH_PX, height: CLASSIC_HEADER_PX + size * CLASSIC_UNIT_PX + CLASSIC_FOOTER_PX };
}

/** Where a card in a classic rack sits, relative to the rack: right of the rail, at its row. */
export function classicMountRect(slot: number, units: number): Rect {
  return {
    x: CLASSIC_RAIL_PX,
    y: CLASSIC_HEADER_PX + slot * CLASSIC_UNIT_PX,
    width: CLASSIC_WIDTH_PX - CLASSIC_RAIL_PX,
    height: Math.max(1, units) * CLASSIC_UNIT_PX - CLASSIC_DEVICE_GAP_PX,
  };
}

/** The row under a point `y` px below the top of a classic rack card (the nearest row, never above the first). */
export function classicSlotAt(y: number): number {
  return Math.max(0, Math.round((y - CLASSIC_HEADER_PX) / CLASSIC_UNIT_PX));
}

/** The row a card in a classic rack takes: its rack_position, else where its stored y (relative to the rack) puts it. */
export function classicSlotOf(details: unknown, y: number): number {
  const row = wholeNumber(record(details).rack_position);
  return row !== null && row >= 0 ? row : classicSlotAt(y);
}

// ─── Handles on a panel ─────────────────────────────────────────────────────

export type HandleSide = 'top' | 'bottom' | 'left' | 'right';

/** A handle of a mounted device: where a cable attaches, relative to the panel's top-left corner. */
export interface PanelHandle {
  id: string;
  side: HandleSide;
  x: number;
  y: number;
  kind: 'network-in' | 'network-out' | 'power-in' | 'power-out';
}

/**
 * The handles of a mounted device, with the same ids as on its card.
 *
 * On a panel the inputs sit on the rack ears: the uplink, extra NICs and BMC
 * on the left ear, the power inlets on the right one, so a cable reaches them
 * straight from the side channel. A half-width device has both on its outer
 * ear. The outputs (ports, sockets) sit along the bottom edge; a cable leaves
 * them into the seam under the panel. A vertical strip takes its power at the
 * top and has its sockets on the side that faces the equipment.
 */
export function panelHandles(
  type: HardwareType,
  details: unknown,
  mount: Mount,
  size: { width: number; height: number },
  options: { simpleMode?: boolean } = {},
): PanelHandle[] {
  const networked = hasNetworkPorts(type) && type !== 'internet';
  const networkIn = networked ? ['target-0', ...secondaryHandles(type, details)] : [];
  const powerIns = options.simpleMode ? 0 : powerInputCount(type, record(details));
  const powerOuts = options.simpleMode ? 0 : powerOutputCount(type, record(details));
  const powerIn = Array.from({ length: powerIns }, (_, i) => `${POWER_IN_PREFIX}${i}`);
  const sockets = Array.from({ length: powerOuts }, (_, i) => `${POWER_OUT_PREFIX}${i}`);
  const handles: PanelHandle[] = [];
  const spread = (count: number, length: number, i: number) => (length * (i + 1)) / (count + 1);

  if (mount.side) {
    for (const id of powerIn) handles.push({ id, side: 'top', x: size.width / 2, y: 0, kind: 'power-in' });
    const inner: HandleSide = mount.side === 'left' ? 'right' : 'left';
    sockets.forEach((id, i) =>
      handles.push({
        id,
        side: inner,
        x: inner === 'right' ? size.width : 0,
        y: spread(sockets.length, size.height, i),
        kind: 'power-out',
      }),
    );
    return handles;
  }

  const onEdge = (ids: string[], side: 'left' | 'right', kinds: PanelHandle['kind'][]) =>
    ids.forEach((id, i) =>
      handles.push({ id, side, x: side === 'left' ? 0 : size.width, y: spread(ids.length, size.height, i), kind: kinds[i] }),
    );
  if (mount.half) {
    onEdge([...networkIn, ...powerIn], mount.half, [
      ...networkIn.map(() => 'network-in' as const),
      ...powerIn.map(() => 'power-in' as const),
    ]);
  } else {
    onEdge(networkIn, 'left', networkIn.map(() => 'network-in' as const));
    onEdge(powerIn, 'right', powerIn.map(() => 'power-in' as const));
  }

  const ports = !networked
    ? []
    : nodeHasDynamicPorts(type)
      ? Array.from({ length: Math.max(1, getNodePortCount(type, record(details).ports)) }, (_, i) => `eth${i}`)
      : ['eth0'];
  const outputs = [...ports, ...sockets];
  const from = PANEL_EAR_PX + 4;
  const span = Math.max(0, size.width - 2 * from);
  outputs.forEach((id, i) =>
    handles.push({
      id,
      side: 'bottom',
      x: from + spread(outputs.length, span, i),
      y: size.height,
      kind: id.startsWith(POWER_OUT_PREFIX) ? 'power-out' : 'network-out',
    }),
  );
  return handles;
}
