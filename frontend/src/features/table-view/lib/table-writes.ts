import { useBuilderStore } from '@/features/builder/store/builder-store';
import { setNodeMode, setRouterLan } from '@/features/address-plan/lib/plan-writes';
import { ipToNumber } from '@/features/address-plan/lib/ipv4';
import { newToolNode, VALID_HARDWARE_TYPES } from '@/features/builder/lib/toolbox-nodes';
import { estimateNodeSize } from '@/features/builder/lib/layout/from-flow';
import { hardwareTypeName } from '@/lib/hardware-taxonomy';
import { isNetworkNode } from '@/lib/hardware-config';
import type { HardwareNode, HardwareType, VirtualMachine } from '@/types';
import { parseCsv, unguardedCell } from './csv';

// Every edit of the table goes through the builder store, and the builder's
// autosave persists it. Each write refuses while a proposal is reviewed or the
// build is not loaded (AGENTS.md pitfall 23). A write returns null when it is
// done, else the reason it was refused, shown beside the cell.

export type Refusal = string | null;

export const MAC_PATTERN = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;
const IPV4_PATTERN = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
// What the server refuses in a name (text_safety.go): control characters and Unicode line separators.
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
export const MAX_IMPORT_ROWS = 500;
const LOCKED = 'Not saved: the project is being reviewed or is not loaded.';
const GONE = 'Not saved: it is no longer in the project.';
const MAC_REASON = 'Type a MAC address such as aa:bb:cc:dd:ee:ff';
// Gap between what is drawn and the first row of imported devices.
const IMPORT_GAP = 120;

/** Whether a device of this type gets an IPv4 address of its own. */
export function takesAddress(type: HardwareType): boolean {
  return isNetworkNode(type) && type !== 'internet';
}

function writable(): boolean {
  const state = useBuilderStore.getState();
  return !state.proposalPreview && state.buildStatus === 'ready';
}

function liveNode(nodeId: string): HardwareNode | null {
  return useBuilderStore.getState().hardwareNodes.find(node => node.id === nodeId) ?? null;
}

/** Renames a device. */
export function renameDevice(nodeId: string, name: string): Refusal {
  const trimmed = name.trim();
  if (!trimmed) return 'A name cannot be empty.';
  if (CONTROL_CHARS.test(trimmed)) return 'A name cannot hold a line break, a tab or another control character.';
  if (!writable()) return LOCKED;
  if (!liveNode(nodeId)) return GONE;
  useBuilderStore.getState().updateHardware(nodeId, { name: trimmed });
  return null;
}

/** Sets the model of a device; empty removes it. */
export function setDeviceModel(nodeId: string, model: string): Refusal {
  if (!writable()) return LOCKED;
  const node = liveNode(nodeId);
  if (!node) return GONE;
  const details = { ...node.details };
  const trimmed = model.trim();
  if (trimmed) details.model = trimmed;
  else delete details.model;
  useBuilderStore.getState().updateHardware(nodeId, { details });
  return null;
}

/** Sets the MAC of a device, lower-cased; empty clears it. */
export function setDeviceMac(nodeId: string, mac: string): Refusal {
  const value = mac.trim().toLowerCase();
  if (value && !MAC_PATTERN.test(value)) return MAC_REASON;
  if (!writable()) return LOCKED;
  if (!liveNode(nodeId)) return GONE;
  useBuilderStore.getState().updateHardware(nodeId, { mac_address: value });
  return null;
}

/**
 * Pins the IPv4 address of a device: it becomes static. A router has no
 * address mode: its address is the gateway of its LAN, set as the address
 * plan sets it, keeping the mask.
 */
export function setDeviceIp(nodeId: string, ip: string): Refusal {
  const value = ip.trim();
  if (!IPV4_PATTERN.test(value)) return 'Type an IPv4 address such as 192.168.1.20';
  if (!writable()) return LOCKED;
  const node = liveNode(nodeId);
  if (!node) return GONE;
  if (!takesAddress(node.type)) return `A ${hardwareTypeName(node.type)} takes no address.`;
  if (node.type === 'router') {
    const stored = (node.details as { subnet_mask?: unknown } | undefined)?.subnet_mask;
    setRouterLan(nodeId, value, node.subnet_mask || (typeof stored === 'string' && stored) || '255.255.255.0');
  } else {
    setNodeMode(nodeId, 'static', value);
  }
  return null;
}

export type GuestEdit = { name?: string; cpu?: number | null; ramMb?: number | null; diskGb?: number | null };

/** Edits a guest's name or resources; a null or 0 resource removes it. RAM is whole megabytes. */
export function editGuest(hostId: string, vmId: string, edit: GuestEdit): Refusal {
  const name = edit.name?.trim();
  if (edit.name !== undefined) {
    if (!name) return 'A name cannot be empty.';
    if (CONTROL_CHARS.test(name)) return 'A name cannot hold a line break, a tab or another control character.';
  }
  if (edit.ramMb != null && !Number.isInteger(edit.ramMb)) return 'RAM is a whole number of megabytes.';
  if (!writable()) return LOCKED;
  const vm = liveNode(hostId)?.vms?.find(guest => guest.id === vmId);
  if (!vm) return GONE;
  const updates: Partial<VirtualMachine> = {};
  if (name) updates.name = name;
  if (edit.cpu !== undefined) updates.cpu_cores = edit.cpu && edit.cpu > 0 ? edit.cpu : undefined;
  if (edit.ramMb !== undefined) updates.ram_mb = edit.ramMb && edit.ramMb > 0 ? edit.ramMb : undefined;
  if (edit.diskGb !== undefined) {
    const details = { ...vm.details };
    if (edit.diskGb && edit.diskGb > 0) details.disk_gb = edit.diskGb;
    else delete details.disk_gb;
    updates.details = details;
  }
  useBuilderStore.getState().updateVM(hostId, vmId, updates);
  return null;
}

/** Sets the speed of an Ethernet cable. */
export function setCableSpeed(edgeId: string, speed: string): Refusal {
  if (!writable()) return LOCKED;
  const state = useBuilderStore.getState();
  const edge = state.edges.find(e => e.id === edgeId);
  if (!edge) return GONE;
  const type = (edge.data as { connection_type?: string } | undefined)?.connection_type ?? 'ethernet';
  if (type !== 'ethernet') return 'Only an Ethernet cable has a speed to choose.';
  state.updateEdge(edgeId, { data: { ...(edge.data ?? {}), speed } });
  return null;
}

/**
 * The device type of a CSV cell: an id ("access_point") or the label the export
 * writes ("Access point"), in any case. "server" is today's server type.
 */
const TYPE_BY_NAME = new Map<string, HardwareType>();
for (const type of VALID_HARDWARE_TYPES) {
  if (type === 'server') continue;
  TYPE_BY_NAME.set(type, type as HardwareType);
  TYPE_BY_NAME.set(hardwareTypeName(type).toLowerCase(), type as HardwareType);
}
TYPE_BY_NAME.set('server', 'server_v2');

/** The gateways whose DHCP hands out an address, with the range it uses. */
function dhcpPools(nodes: readonly HardwareNode[]) {
  return nodes.flatMap(node => {
    const pool = node.details?.dhcp_pool;
    const start = pool ? ipToNumber(pool.start) : null;
    const end = pool ? ipToNumber(pool.end) : null;
    if (start === null || end === null || node.details?.dhcp_enabled === false) return [];
    return [{ name: node.name, start, end }];
  });
}

/** The lowest bottom edge and the leftmost x of what is drawn, rack contents included. */
function drawnBounds(nodes: readonly HardwareNode[]): { left: number; bottom: number } | null {
  if (nodes.length === 0) return null;
  const byId = new Map(nodes.map(node => [node.id, node]));
  let left = Infinity;
  let bottom = -Infinity;
  for (const node of nodes) {
    // A rack's devices are placed relative to the rack.
    const parent = node.parent_id ? byId.get(node.parent_id) : undefined;
    const x = node.x + (parent?.x ?? 0);
    const y = node.y + (parent?.y ?? 0);
    left = Math.min(left, x);
    bottom = Math.max(bottom, y + estimateNodeSize(node).height);
  }
  return { left, bottom };
}

export type CsvImport = { nodes: HardwareNode[]; errors: string[]; notes: string[] };

/**
 * Reads a CSV of devices: a header with name and type (ip, mac and model are
 * optional) and at most 500 rows. Valid rows become new devices placed in a
 * grid of 6 below everything drawn; invalid rows are reported by number,
 * counting the header as row 1. An address inside a gateway's DHCP pool is not
 * pinned (pitfall 38): the device takes one from the plan, and a note says so.
 */
export function devicesFromCsv(text: string, existing: readonly HardwareNode[]): CsvImport {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { nodes: [], errors: ['The file is empty.'], notes: [] };
  const column = new Map(header.map((name, index) => [name.trim().toLowerCase(), index]));
  const nameAt = column.get('name');
  const typeAt = column.get('type');
  if (nameAt === undefined || typeAt === undefined) {
    return { nodes: [], errors: ['The first row must name the columns name and type.'], notes: [] };
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    return {
      nodes: [],
      errors: [`The file has ${rows.length} rows; at most ${MAX_IMPORT_ROWS} are read.`],
      notes: [],
    };
  }
  const cell = (row: string[], index: number | undefined) =>
    index === undefined ? '' : unguardedCell((row[index] ?? '').trim());
  const bounds = drawnBounds(existing);
  const left = bounds?.left ?? 0;
  const top = bounds ? bounds.bottom + IMPORT_GAP : 0;
  const pools = dhcpPools(existing);
  const nodes: HardwareNode[] = [];
  const errors: string[] = [];
  const notes: string[] = [];
  rows.forEach((row, index) => {
    const number = index + 2;
    const name = cell(row, nameAt);
    const typeText = cell(row, typeAt);
    const type = TYPE_BY_NAME.get(typeText.toLowerCase());
    const ip = cell(row, column.get('ip'));
    const mac = cell(row, column.get('mac')).toLowerCase();
    const model = cell(row, column.get('model'));
    let reason = '';
    if (!name) reason = 'the name is empty';
    else if (CONTROL_CHARS.test(name)) reason = 'the name holds a line break, a tab or another control character';
    else if (!type) reason = `${typeText || 'an empty type'} is not a device type`;
    else if (ip && !takesAddress(type)) reason = `a ${hardwareTypeName(type)} takes no address`;
    else if (ip && !IPV4_PATTERN.test(ip)) reason = `${ip} is not an IPv4 address`;
    else if (mac && !MAC_PATTERN.test(mac)) reason = `${mac} is not a MAC address such as aa:bb:cc:dd:ee:ff`;
    if (reason || !type) {
      errors.push(`Row ${number}: ${reason}`);
      return;
    }
    const slot = nodes.length;
    const node = newToolNode(type, {}, {
      x: left + (slot % 6) * 260,
      y: top + Math.floor(slot / 6) * 160,
    });
    node.name = name;
    if (mac) node.mac_address = mac;
    if (model) node.details = { ...node.details, model };
    if (ip) {
      const value = ipToNumber(ip) ?? -1;
      const pool = type === 'router' ? undefined : pools.find(p => value >= p.start && value <= p.end);
      if (pool) {
        notes.push(`Row ${number}: ${ip} is inside the DHCP pool of ${pool.name}, so the plan gives ${name} an address.`);
      } else {
        node.ip = ip;
        // A router has no address mode: its address is its LAN's gateway.
        if (type !== 'router') node.details = { ...node.details, address_mode: 'static' };
      }
    }
    nodes.push(node);
  });
  return { nodes, errors, notes };
}

/** Adds the devices of a CSV as one undo step. False when refused. */
export function addDevices(nodes: HardwareNode[]): boolean {
  if (!writable() || nodes.length === 0) return false;
  useBuilderStore.getState().addHardwareBatch(nodes);
  return true;
}
