import { useBuilderStore } from '@/features/builder/store/builder-store';
import { setNodeMode } from '@/features/address-plan/lib/plan-writes';
import { newToolNode, VALID_HARDWARE_TYPES } from '@/features/builder/lib/toolbox-nodes';
import type { HardwareNode, HardwareType, VirtualMachine } from '@/types';
import { parseCsv } from './csv';

// Every edit of the table goes through the builder store, and the builder's
// autosave persists it. Each write refuses while a proposal is reviewed or the
// build is not loaded (AGENTS.md pitfall 23).

export const MAC_PATTERN = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;
const IPV4_PATTERN = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
export const MAX_IMPORT_ROWS = 500;

function writable(): boolean {
  const state = useBuilderStore.getState();
  return !state.proposalPreview && state.buildStatus === 'ready';
}

function liveNode(nodeId: string): HardwareNode | null {
  if (!writable()) return null;
  return useBuilderStore.getState().hardwareNodes.find(node => node.id === nodeId) ?? null;
}

/** Renames a device. False when refused or the name is empty. */
export function renameDevice(nodeId: string, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || !liveNode(nodeId)) return false;
  useBuilderStore.getState().updateHardware(nodeId, { name: trimmed });
  return true;
}

/** Sets the model of a device; empty removes it. */
export function setDeviceModel(nodeId: string, model: string): boolean {
  const node = liveNode(nodeId);
  if (!node) return false;
  const details = { ...node.details };
  const trimmed = model.trim();
  if (trimmed) details.model = trimmed;
  else delete details.model;
  useBuilderStore.getState().updateHardware(nodeId, { details });
  return true;
}

/** Sets the MAC of a device, lower-cased; empty clears it. False when refused or malformed. */
export function setDeviceMac(nodeId: string, mac: string): boolean {
  const value = mac.trim().toLowerCase();
  if (value && !MAC_PATTERN.test(value)) return false;
  if (!liveNode(nodeId)) return false;
  useBuilderStore.getState().updateHardware(nodeId, { mac_address: value });
  return true;
}

/** Pins the IPv4 address of a device: it becomes static. */
export function setDeviceIp(nodeId: string, ip: string): boolean {
  const value = ip.trim();
  if (!IPV4_PATTERN.test(value) || !liveNode(nodeId)) return false;
  setNodeMode(nodeId, 'static', value);
  return true;
}

export type GuestEdit = { name?: string; cpu?: number | null; ramMb?: number | null; diskGb?: number | null };

/** Edits a guest's name or resources; a null or 0 resource removes it. */
export function editGuest(hostId: string, vmId: string, edit: GuestEdit): boolean {
  const vm = liveNode(hostId)?.vms?.find(guest => guest.id === vmId);
  if (!vm) return false;
  const updates: Partial<VirtualMachine> = {};
  if (edit.name !== undefined) {
    const name = edit.name.trim();
    if (!name) return false;
    updates.name = name;
  }
  if (edit.cpu !== undefined) updates.cpu_cores = edit.cpu && edit.cpu > 0 ? edit.cpu : undefined;
  if (edit.ramMb !== undefined) updates.ram_mb = edit.ramMb && edit.ramMb > 0 ? edit.ramMb : undefined;
  if (edit.diskGb !== undefined) {
    const details = { ...vm.details };
    if (edit.diskGb && edit.diskGb > 0) details.disk_gb = edit.diskGb;
    else delete details.disk_gb;
    updates.details = details;
  }
  useBuilderStore.getState().updateVM(hostId, vmId, updates);
  return true;
}

/** Sets the speed of a cable. */
export function setCableSpeed(edgeId: string, speed: string): boolean {
  if (!writable()) return false;
  const state = useBuilderStore.getState();
  const edge = state.edges.find(e => e.id === edgeId);
  if (!edge) return false;
  state.updateEdge(edgeId, { data: { ...(edge.data ?? {}), speed } });
  return true;
}

export type CsvImport = { nodes: HardwareNode[]; errors: string[] };

/**
 * Reads a CSV of devices: a header with name and type (ip, mac and model are
 * optional) and at most 500 rows. Valid rows become new devices placed in a
 * grid of 6 below the lowest device; invalid rows are reported by number,
 * counting the header as row 1.
 */
export function devicesFromCsv(text: string, existing: readonly HardwareNode[]): CsvImport {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { nodes: [], errors: ['The file is empty.'] };
  const column = new Map(header.map((name, index) => [name.trim().toLowerCase(), index]));
  const nameAt = column.get('name');
  const typeAt = column.get('type');
  if (nameAt === undefined || typeAt === undefined) {
    return { nodes: [], errors: ['The first row must name the columns name and type.'] };
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    return { nodes: [], errors: [`The file has ${rows.length} rows; at most ${MAX_IMPORT_ROWS} are read.`] };
  }
  const cell = (row: string[], key: string) => {
    const index = column.get(key);
    return index === undefined ? '' : (row[index] ?? '').trim();
  };
  const left = existing.length ? Math.min(...existing.map(node => node.x)) : 0;
  const top = existing.length ? Math.max(...existing.map(node => node.y)) + 200 : 0;
  const nodes: HardwareNode[] = [];
  const errors: string[] = [];
  rows.forEach((row, index) => {
    const number = index + 2;
    const name = (row[nameAt] ?? '').trim();
    const type = (row[typeAt] ?? '').trim().toLowerCase();
    const ip = cell(row, 'ip');
    const mac = cell(row, 'mac').toLowerCase();
    const model = cell(row, 'model');
    let reason = '';
    if (!name) reason = 'the name is empty';
    else if (!VALID_HARDWARE_TYPES.has(type)) reason = `${type || 'an empty type'} is not a device type`;
    else if (ip && !IPV4_PATTERN.test(ip)) reason = `${ip} is not an IPv4 address`;
    else if (mac && !MAC_PATTERN.test(mac)) reason = `${mac} is not a MAC address such as aa:bb:cc:dd:ee:ff`;
    if (reason) {
      errors.push(`Row ${number}: ${reason}`);
      return;
    }
    const slot = nodes.length;
    const node = newToolNode(type as HardwareType, {}, {
      x: left + (slot % 6) * 260,
      y: top + Math.floor(slot / 6) * 160,
    });
    node.name = name;
    if (mac) node.mac_address = mac;
    if (model) node.details = { ...node.details, model };
    if (ip) {
      node.ip = ip;
      node.details = { ...node.details, address_mode: 'static' };
    }
    nodes.push(node);
  });
  return { nodes, errors };
}

/** Adds the devices of a CSV as one undo step. False when refused. */
export function addDevices(nodes: HardwareNode[]): boolean {
  if (!writable() || nodes.length === 0) return false;
  useBuilderStore.getState().addHardwareBatch(nodes);
  return true;
}
