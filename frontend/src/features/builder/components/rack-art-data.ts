import type { Edge } from '@xyflow/react';
import type { HardwareComponent, HardwareNode, HardwareSpec, HardwareType, VirtualMachine } from '../../../types';
import { isComputeNode } from '../../../lib/hardware-config';
import { getHostLoad } from '../lib/resource-usage';
import { defaultRole, readPortConfig, readVlans, type PortSettings } from '../lib/port-config';
import { MULTI_NIC_TYPES, interfaceName } from '../lib/host-interfaces';
import { POWER_IN_PREFIX, POWER_OUT_PREFIX } from '../lib/power-ports';
import {
  mountOf,
  panelHandles,
  rackSpecOf,
  stripRect,
  unitsRect,
  type Mount,
  type PanelHandle,
  type RackItem,
  type RackSpec,
  type RackWidth,
} from '../lib/rack/geometry';
import type { RackView } from '../lib/rack/view';
import { ROLE_COLORS } from './device-look';

// What the rack pictures (rack-art.tsx) show, worked out without React: the
// header figures that fit, the size and handles of a device's face, its light,
// the colour of its ports, the names of its handles and what is plugged into
// them, and how much a face shows at a zoom. The rack card on the canvas and
// the rack view both use them.

// ─── Header figures ─────────────────────────────────────────────────────────

/** The header figures are monospaced at 11 px: JetBrains Mono advances 0.6 em per character. */
const FIGURE_CHAR_PX = 6.6;
export const FIGURE_SEPARATOR = ' · ';

export interface RackFigure {
  key: 'width' | 'size' | 'used' | 'free' | 'watts' | 'heat' | 'rear';
  text: string;
  /** More than 80% of the front is taken. */
  warn?: boolean;
}

/**
 * The figures of a rack, as many as fit in `room` px: width, size, units used
 * and free, watts, heat and, with the rear drawn, the units used there. When
 * the line is too long the heat goes first, then the watts; the units always
 * stay.
 */
export function rackFigures(
  spec: Pick<RackSpec, 'width' | 'size'>,
  view: Pick<RackView, 'used' | 'watts' | 'heatBtu'>,
  showsRear: boolean,
  room: number,
): RackFigure[] {
  const figures: RackFigure[] = [
    { key: 'width', text: `${spec.width}"` },
    { key: 'size', text: `${spec.size}U` },
    { key: 'used', text: `${view.used.front} used`, warn: view.used.front / spec.size > 0.8 },
    { key: 'free', text: `${spec.size - view.used.front} free` },
    { key: 'watts', text: `${view.watts.toLocaleString('en-US')} W` },
    { key: 'heat', text: `${view.heatBtu.toLocaleString('en-US')} BTU/h` },
  ];
  if (showsRear) figures.push({ key: 'rear', text: `rear ${view.used.rear} used` });
  const width = (list: RackFigure[]) =>
    (list.reduce((sum, figure) => sum + figure.text.length, 0) + FIGURE_SEPARATOR.length * (list.length - 1)) * FIGURE_CHAR_PX;
  let shown = figures;
  for (const drop of ['heat', 'watts'] as const) {
    if (width(shown) <= room) break;
    shown = shown.filter(figure => figure.key !== drop);
  }
  return shown;
}

// ─── A mounted device ───────────────────────────────────────────────────────

/** Where a mounted device's face is drawn and where its cables attach, relative to the face. */
export interface PanelGeometry {
  mount: Mount;
  rackWidth: RackWidth;
  size: { width: number; height: number };
  handles: PanelHandle[];
}

/** The size and handles of a device's face in a rack of that width (panelHandles of the same size). */
export function panelGeometry(
  type: HardwareType,
  details: HardwareSpec | undefined,
  rackWidth: RackWidth,
  simpleMode = false,
): PanelGeometry {
  const mount = mountOf(type, details);
  const rect = mount.side
    ? stripRect({ width: rackWidth }, ['front'], { slot: 0, units: mount.units, face: 'front', side: mount.side })
    : unitsRect({ width: rackWidth }, ['front'], { slot: 0, units: mount.units, face: 'front', half: mount.half });
  const size = { width: rect.width, height: rect.height };
  return { mount, rackWidth, size, handles: panelHandles(type, details, mount, size, { simpleMode }) };
}

export type PanelStatus = 'ok' | 'warn' | 'danger';

/** The light of a device, as its card decides it: danger, warning or ok. */
export function panelStatus(
  type: HardwareType,
  details: HardwareSpec | undefined,
  vms: VirtualMachine[] | undefined,
  components: HardwareComponent[] | undefined,
  issue?: 'error' | 'warning',
): PanelStatus {
  const load = getHostLoad(details, isComputeNode(type) ? vms : [], components);
  const usage = Math.max(
    load.totalCpu > 0 ? load.usedCpu / load.totalCpu : 0,
    load.totalRamMb > 0 ? load.usedRamMb / load.totalRamMb : 0,
  );
  const overLimit = load.cpuWarning || load.ramWarning || load.storageWarning;
  if (usage >= 1 || overLimit || issue === 'error') return 'danger';
  if (usage >= 0.8 || issue === 'warning') return 'warn';
  return 'ok';
}

/** The colour a cabled port is lit in: its VLAN on a switch, its role on a router or firewall. */
export function portColorsOf(type: HardwareType, details: HardwareSpec | undefined): (handle: string) => string | undefined {
  if (type !== 'router' && type !== 'firewall' && type !== 'switch') return () => undefined;
  const config = readPortConfig(details);
  if (type === 'switch') {
    const vlans = new Map(readVlans(details).map(vlan => [vlan.id, vlan.color]));
    return handle => {
      const vlan = config[handle]?.untagged_vlan;
      return vlan === undefined ? undefined : vlans.get(vlan);
    };
  }
  return handle => (config[handle] ? ROLE_COLORS[config[handle].role ?? defaultRole(handle)] : undefined);
}

// ─── Handles and what is plugged in ─────────────────────────────────────────

/** Ports closer than this are drawn in two staggered rows. */
const STAGGER_PITCH_PX = 9;

/**
 * Whether the outputs of a face are drawn in two staggered rows, as on a
 * 48-port switch: each port right above its handle, every other one a row
 * higher. The handles stay on the bottom edge where panelHandles puts them.
 */
export function staggeredPorts(handles: readonly PanelHandle[]): boolean {
  const outputs = handles.filter(handle => handle.side === 'bottom');
  return outputs.length > 1 && outputs[1].x - outputs[0].x < STAGGER_PITCH_PX;
}

/** What a handle of a device of `type` is called: "eth5", "uplink", "NIC 2", "BMC", "PSU 1", "socket 3". */
export function handleName(type: HardwareType | string, handle: string): string {
  if (handle.startsWith(POWER_IN_PREFIX)) return `PSU ${Number(handle.slice(POWER_IN_PREFIX.length)) + 1}`;
  if (handle.startsWith(POWER_OUT_PREFIX)) return `socket ${Number(handle.slice(POWER_OUT_PREFIX.length)) + 1}`;
  if (handle === 'target-0') return MULTI_NIC_TYPES.has(type as HardwareType) ? 'NIC 1' : 'uplink';
  if (handle === 'bmc' || handle.startsWith('nic-')) return interfaceName(handle);
  return handle;
}

/** The tooltip of a handle on its own panel: what is plugged into it (portInfoOf), else its name. */
export function handleTitle(
  type: HardwareType | string,
  handle: string,
  portInfo: Readonly<Record<string, string>> | undefined,
): string {
  const plugged = portInfo?.[handle];
  if (plugged) return plugged;
  const name = handleName(type, handle);
  // "uplink" and "socket 3" start a tooltip with a capital; "eth5" is written as it is.
  return handle === 'target-0' || handle.startsWith(POWER_OUT_PREFIX) ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

/** What is plugged into each handle of a device, as its tooltips; `key` is equal when the tooltips are. */
export interface PortInfo {
  key: string;
  labels: Record<string, string>;
}

/**
 * The tooltips of every cabled handle, per device, worked out once per graph:
 * "eth5 → pve2 NIC 2 · 1 GbE · VLAN 20", "PSU 1 ← Vertical PDU socket 3". The
 * other end's name and handle, the cable's speed (network cables; 1 GbE when
 * unset, as the canvas draws it) and the untagged VLAN of either end's port
 * when one is set. Wi-Fi and VPN links have no port and are left out.
 */
export function portInfoOf(nodes: readonly HardwareNode[], edges: readonly Edge[]): Map<string, PortInfo> {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const configs = new Map<string, Record<string, PortSettings>>();
  const untagged = (node: HardwareNode, handle: string) => {
    let config = configs.get(node.id);
    if (!config) {
      config = readPortConfig(node.details);
      configs.set(node.id, config);
    }
    return config[handle]?.untagged_vlan;
  };
  const peers = new Map<string, Map<string, string[]>>();
  const describe = (own: HardwareNode, ownHandle: string | null | undefined, peer: HardwareNode, peerHandle: string | null | undefined, speed: string) => {
    if (!ownHandle) return;
    const vlan = untagged(own, ownHandle) ?? (peerHandle ? untagged(peer, peerHandle) : undefined);
    const text = [
      peerHandle ? `${peer.name} ${handleName(peer.type, peerHandle)}` : peer.name,
      speed,
      vlan === undefined ? '' : `VLAN ${vlan}`,
    ]
      .filter(Boolean)
      .join(' · ');
    let handles = peers.get(own.id);
    if (!handles) {
      handles = new Map();
      peers.set(own.id, handles);
    }
    const list = handles.get(ownHandle);
    if (list) list.push(text);
    else handles.set(ownHandle, [text]);
  };
  for (const edge of edges) {
    const kind = typeof edge.data?.connection_type === 'string' ? edge.data.connection_type : 'ethernet';
    if (kind === 'wireless' || kind === 'vpn') continue;
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) continue;
    const speed = kind === 'power' ? '' : typeof edge.data?.speed === 'string' && edge.data.speed ? edge.data.speed : '1 GbE';
    describe(source, edge.sourceHandle, target, edge.targetHandle, speed);
    describe(target, edge.targetHandle, source, edge.sourceHandle, speed);
  }
  const info = new Map<string, PortInfo>();
  for (const [id, handles] of peers) {
    const type = byId.get(id)?.type ?? '';
    const labels: Record<string, string> = {};
    for (const [handle, texts] of handles) {
      const arrow = handle.startsWith(POWER_IN_PREFIX) ? '←' : '→';
      labels[handle] = `${handleTitle(type, handle, undefined)} ${arrow} ${texts.join('; ')}`;
    }
    info.set(id, { key: Object.entries(labels).sort().join('\n'), labels });
  }
  return info;
}

// ─── How much a face shows ──────────────────────────────────────────────────

/**
 * How much a face shows: `far` is the overview (only its name, large; no
 * ports, address or chips), `normal` the canvas at a working zoom, `large` a
 * face seen bigger than life (the rack view zoomed in): smaller type in rack
 * px, so more of it fits and reads at about the same screen size.
 */
export type PanelDetail = 'far' | 'normal' | 'large';

/** Below this zoom faces are drawn far: the same zoom below which cards are (FAR_ZOOM, hardware-node.tsx). */
export const FAR_FACE_ZOOM = 0.45;
/** From this zoom on a face shows its large detail. */
export const LARGE_FACE_ZOOM = 1.6;

/** The detail of a face drawn at `zoom` screen px per rack px. */
export function detailForZoom(zoom: number): PanelDetail {
  return zoom < FAR_FACE_ZOOM ? 'far' : zoom >= LARGE_FACE_ZOOM ? 'large' : 'normal';
}

// ─── Shelves ────────────────────────────────────────────────────────────────

/** How a device stands on a shelf: resting on its ledge (its lowest unit is the shelf's), or higher in the shelf's units. */
export type OnShelf = 'ledge' | 'within';

/**
 * Every mounted device that stands in the units of a shelf of its rack, on the
 * same face and the same part of the width, worked out once per graph. A
 * device on a shelf is not screwed to the rails, so its face has no ears.
 */
export function shelvedDevices(nodes: readonly HardwareNode[]): Map<string, OnShelf> {
  const shelves = new Map<string, RackItem[]>();
  for (const node of nodes) {
    if (node.type !== 'rack') continue;
    const spec = rackSpecOf(node.details);
    const own = spec.items.filter(item => item.kind === 'shelf');
    if (own.length > 0) shelves.set(node.id, own);
  }
  const shelved = new Map<string, OnShelf>();
  if (shelves.size === 0) return shelved;
  for (const node of nodes) {
    const own = node.parent_id ? shelves.get(node.parent_id) : undefined;
    if (!own) continue;
    const mount = mountOf(node.type, node.details);
    if (mount.side || mount.slot === null) continue;
    const bottom = mount.slot + mount.units;
    for (const shelf of own) {
      const overlaps =
        shelf.face === mount.face &&
        mount.slot < shelf.slot + shelf.units &&
        shelf.slot < bottom &&
        (shelf.half === null || mount.half === null || shelf.half === mount.half);
      if (!overlaps) continue;
      shelved.set(node.id, bottom === shelf.slot + shelf.units ? 'ledge' : 'within');
      break;
    }
  }
  return shelved;
}
