import type { Edge } from '@xyflow/react';
import type { BuilderTag, HardwareNode, HardwareType } from '@/types';
import type { AddressPlan, PlanEntry } from '@/features/address-plan/api/address-plan';
import { ADDRESS_MODES } from '@/lib/address-mode';
import { hardwareTypeName } from '@/lib/hardware-taxonomy';
import { isNetworkNode, nodeHasDynamicPorts } from '@/lib/hardware-config';
import { getNodePortCount } from '@/features/builder/lib/port-count';
import { cableVlan, defaultRole, readPortConfig, vlanSet } from '@/features/builder/lib/port-config';
import { interfaceName, secondaryHandles } from '@/features/builder/lib/host-interfaces';
import { isSecondaryHandle } from '@/features/builder/lib/interface-handles';
import {
  POWER_IN_PREFIX,
  POWER_OUT_PREFIX,
  powerHandleIndex,
  powerInputCount,
  powerOutputCount,
} from '@/features/builder/lib/power-ports';
import { nodePowerWatts } from '@/features/builder/lib/power-totals';
import { computeSites, siteByNode, type Site } from '@/features/builder/lib/sites';
import { classicSlotAt, rackSpecOf, unitLabel } from '@/features/builder/lib/rack/geometry';
import { placeUnplaced, rackContents } from '@/features/builder/lib/rack/occupancy';

export type DeviceRow = {
  id: string;
  name: string;
  type: HardwareType;
  typeLabel: string;
  model: string;
  site: string;
  network: string;
  mode: string;
  ip: string;
  ipv6: string;
  mac: string;
  rack: string;
  powerW: number;
  tags: string;
  inventory: string;
};
export type InterfaceRow = {
  key: string;
  nodeId: string;
  device: string;
  port: string;
  kind: 'uplink' | 'port' | 'nic' | 'bmc' | 'power-in' | 'power-out';
  role: string;
  address: string;
  vlans: string;
  poe: string;
  peer: string;
  peerPort: string;
  speed: string;
};
export type CableRow = {
  key: string;
  edgeId: string;
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
  type: string;
  speed: string;
  vlan: string;
};
export type GuestRow = {
  id: string;
  hostId: string;
  name: string;
  host: string;
  type: string;
  service: string;
  cpu: number | null;
  ramMb: number | null;
  diskGb: number | null;
  mode: string;
  ip: string;
  ipv6: string;
};

const PORT_ROLE_TYPES: Partial<Record<HardwareType, true>> = { router: true, firewall: true, switch: true };

/** What the tables show for the stored ids; an id without a label is shown as stored. */
export const KIND_LABELS: Record<InterfaceRow['kind'], string> = {
  uplink: 'Uplink',
  port: 'Port',
  nic: 'NIC',
  bmc: 'BMC',
  'power-in': 'Power in',
  'power-out': 'Power out',
};
export const ROLE_LABELS: Record<string, string> = {
  wan: 'WAN',
  lan: 'LAN',
  dmz: 'DMZ',
  vpn: 'VPN',
  unused: 'Unused',
  data: 'Data',
  storage: 'Storage',
  mgmt: 'Management',
};
export const CABLE_TYPE_LABELS: Record<string, string> = {
  ethernet: 'Ethernet',
  wireless: 'Wi-Fi',
  power: 'Power',
  vpn: 'VPN',
};
export const GUEST_TYPE_LABELS: Record<string, string> = {
  vm: 'Virtual machine',
  lxc: 'LXC',
  container: 'Container',
  other: 'Other',
};
export const MODE_LABELS: Record<string, string> = Object.fromEntries(
  ADDRESS_MODES.map(mode => [mode.value, mode.label]),
);
const POE_LABELS: Record<string, string> = { off: 'Off', af: '802.3af', at: '802.3at', bt: '802.3bt' };

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** A person's name of a handle. */
export function portLabel(handle: string): string {
  if (handle === 'target-0') return 'Uplink';
  if (isSecondaryHandle(handle)) return interfaceName(handle);
  if (handle.startsWith(POWER_IN_PREFIX)) return `Power in ${powerHandleIndex(handle, POWER_IN_PREFIX) + 1}`;
  if (handle.startsWith(POWER_OUT_PREFIX)) return `Socket ${powerHandleIndex(handle, POWER_OUT_PREFIX) + 1}`;
  return handle;
}

type PeerEnd = { edge: Edge; peerNode: HardwareNode | undefined; peerHandle: string };

/** Every cabled end, `${nodeId}\0${handle}` to the cable and the far end. Built once per edges array. */
function peerMap(nodes: readonly HardwareNode[], edges: readonly Edge[]): Map<string, PeerEnd> {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const map = new Map<string, PeerEnd>();
  for (const edge of edges) {
    const source = edge.sourceHandle || 'eth0';
    const target = edge.targetHandle || 'target-0';
    map.set(`${edge.source}\0${source}`, { edge, peerNode: byId.get(edge.target), peerHandle: target });
    map.set(`${edge.target}\0${target}`, { edge, peerNode: byId.get(edge.source), peerHandle: source });
  }
  return map;
}

/**
 * Where each mounted device sits, as "Main rack · U12–U13", with " · rear",
 * " · left half" or " · side" where it applies. A device without a unit is
 * where the canvas puts it: in the first gap that fits, or in a classic rack
 * in the row its card stands in.
 */
function rackPlaces(nodes: HardwareNode[]): Map<string, string> {
  const byRack = new Map<string, HardwareNode[]>();
  for (const node of nodes) {
    if (!node.parent_id) continue;
    const list = byRack.get(node.parent_id);
    if (list) list.push(node);
    else byRack.set(node.parent_id, [node]);
  }
  const places = new Map<string, string>();
  for (const rack of nodes) {
    const devices = rack.type === 'rack' ? byRack.get(rack.id) : undefined;
    if (!devices) continue;
    const spec = rackSpecOf(rack.details);
    const classic = spec.style === 'classic';
    const contents = rackContents(spec, devices);
    const placed = classic ? new Map<string, number>() : placeUnplaced(spec, contents);
    for (const device of devices) {
      const mount = contents.mounts.get(device.id)!;
      const slot = mount.slot ?? (classic ? classicSlotAt(device.y) : placed.get(device.id));
      const parts = [rack.name];
      if (mount.side) parts.push('side');
      else if (slot !== undefined) parts.push(unitLabel(spec, slot, mount.units));
      if (mount.face === 'rear') parts.push('rear');
      if (mount.half) parts.push(`${mount.half} half`);
      places.set(device.id, parts.join(' · '));
    }
  }
  return places;
}

function entriesById(plan: AddressPlan | undefined): Map<string, PlanEntry> {
  return new Map((plan?.entries ?? []).map(entry => [entry.id, entry]));
}

export function deviceRows(
  nodes: HardwareNode[],
  edges: Edge[],
  plan?: AddressPlan,
  sites?: Site[],
  tags: readonly BuilderTag[] = [],
): DeviceRow[] {
  const entries = entriesById(plan);
  const networks = new Map((plan?.networks ?? []).map(network => [network.id, network.name]));
  const siteOf = siteByNode(sites ?? computeSites(nodes, edges));
  const racks = rackPlaces(nodes);
  const tagNames = new Map(tags.map(tag => [tag.id, tag.name]));
  return nodes.map(node => {
    const details = node.details ?? {};
    const entry = entries.get(node.id);
    return {
      id: node.id,
      name: node.name,
      type: node.type,
      typeLabel: hardwareTypeName(node.type),
      model: text(details.model),
      site: siteOf.get(node.id)?.name ?? '',
      network: entry?.network_id ? (networks.get(entry.network_id) ?? '') : '',
      mode: entry?.mode ?? text(details.address_mode),
      ip: node.ip ?? '',
      ipv6: entry?.ipv6 ?? text(details.ipv6_address),
      mac: node.mac_address ?? '',
      rack: racks.get(node.id) ?? '',
      powerW: nodePowerWatts(node),
      tags: (details.tags ?? []).map(id => tagNames.get(id) ?? '').filter(Boolean).join(', '),
      inventory: text(details.inventory_label),
    };
  });
}

/** The PoE class a port supplies: set on PSE downlink ports only. */
function poeOf(node: HardwareNode, handle: string): string {
  if (!/^eth\d+$/.test(handle) || !((Number(node.details?.poe_budget_w) || 0) > 0)) return '';
  return POE_LABELS[readPortConfig(node.details)[handle]?.poe ?? 'at'] ?? '';
}

/**
 * The address on a device's uplink. A router's own address is the gateway of
 * its LAN; its uplink faces the provider and carries the WAN address, if known.
 */
function uplinkAddress(node: HardwareNode): string {
  if (node.type !== 'router') return node.ip ?? '';
  const details = node.details ?? {};
  const interfaces = Array.isArray(details.interfaces) ? details.interfaces : [];
  return details.wan_ip || interfaces.find(iface => iface?.role === 'wan')?.ip || '';
}

function nodeHandles(node: HardwareNode): Array<{ handle: string; kind: InterfaceRow['kind'] }> {
  const handles: Array<{ handle: string; kind: InterfaceRow['kind'] }> = [];
  if (isNetworkNode(node.type)) {
    if (node.type !== 'internet') handles.push({ handle: 'target-0', kind: 'uplink' });
    const ports = nodeHasDynamicPorts(node.type) ? getNodePortCount(node.type, node.details?.ports) : 1;
    for (let i = 0; i < ports; i++) handles.push({ handle: `eth${i}`, kind: 'port' });
    for (const handle of secondaryHandles(node.type, node.details)) {
      handles.push({ handle, kind: handle === 'bmc' ? 'bmc' : 'nic' });
    }
  }
  for (let i = 0; i < powerInputCount(node.type, node.details); i++) {
    handles.push({ handle: `${POWER_IN_PREFIX}${i}`, kind: 'power-in' });
  }
  for (let i = 0; i < powerOutputCount(node.type, node.details); i++) {
    handles.push({ handle: `${POWER_OUT_PREFIX}${i}`, kind: 'power-out' });
  }
  return handles;
}

/** How many rows `interfaceRows` gives, without looking at a cable. */
export function interfaceCount(nodes: readonly HardwareNode[]): number {
  let count = 0;
  for (const node of nodes) count += nodeHandles(node).length;
  return count;
}

export function interfaceRows(nodes: HardwareNode[], edges: Edge[]): InterfaceRow[] {
  const peers = peerMap(nodes, edges);
  const rows: InterfaceRow[] = [];
  for (const node of nodes) {
    const config = readPortConfig(node.details);
    for (const { handle, kind } of nodeHandles(node)) {
      const power = kind === 'power-in' || kind === 'power-out';
      const secondary = kind === 'nic' || kind === 'bmc';
      const peer = peers.get(`${node.id}\0${handle}`);
      let role = '';
      if (secondary) role = text(node.details?.host_ifaces?.[handle]?.role);
      else if (!power && PORT_ROLE_TYPES[node.type]) role = config[handle]?.role ?? defaultRole(handle);
      const address =
        config[handle]?.address ||
        node.details?.iface_addresses?.[handle]?.ip ||
        (handle === 'target-0' ? uplinkAddress(node) : '');
      const data = peer?.edge.data as { speed?: string; wireless_standard?: string; connection_type?: string } | undefined;
      rows.push({
        key: `${node.id}:${handle}`,
        nodeId: node.id,
        device: node.name,
        port: portLabel(handle),
        kind,
        role,
        address: power ? '' : address,
        // A host port carries what the switch or router port at its far end carries.
        vlans: power
          ? ''
          : ((vlanSet(node, handle) ?? (peer ? vlanSet(peer.peerNode, peer.peerHandle) : null))?.join(', ') ??
            ''),
        poe: poeOf(node, handle),
        peer: peer?.peerNode?.name ?? '',
        peerPort: peer ? portLabel(peer.peerHandle) : '',
        speed:
          !data || data.connection_type === 'power'
            ? ''
            : data.connection_type === 'wireless'
              ? (data.wireless_standard ?? '')
              : (data.speed ?? ''),
      });
    }
  }
  return rows;
}

export function cableRows(nodes: HardwareNode[], edges: Edge[]): CableRow[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const seen = new Map<string, number>();
  return edges.map(edge => {
    const pair = [edge.source, edge.target].sort().join(':');
    const count = (seen.get(pair) ?? 0) + 1;
    seen.set(pair, count);
    const data = (edge.data ?? {}) as { speed?: string; connection_type?: string; wireless_standard?: string };
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    const type = data.connection_type ?? 'ethernet';
    const vlan =
      type === 'wireless' || type === 'power'
        ? ''
        : cableVlan(source, edge.sourceHandle, target, edge.targetHandle).vlans.join(', ');
    return {
      key: `cable:${pair}${count > 1 ? `#${count}` : ''}`,
      edgeId: edge.id,
      from: source?.name ?? '',
      fromPort: portLabel(edge.sourceHandle || 'eth0'),
      to: target?.name ?? '',
      toPort: portLabel(edge.targetHandle || 'target-0'),
      type,
      speed: type === 'wireless' ? (data.wireless_standard ?? '') : type === 'power' ? '' : (data.speed ?? ''),
      vlan,
    };
  });
}

export function guestRows(nodes: HardwareNode[], plan?: AddressPlan): GuestRow[] {
  const entries = entriesById(plan);
  const rows: GuestRow[] = [];
  for (const node of nodes) {
    for (const vm of node.vms ?? []) {
      const entry = entries.get(vm.id);
      rows.push({
        id: vm.id,
        hostId: node.id,
        name: vm.name,
        host: node.name,
        type: vm.type,
        service: text(vm.details?.catalog_service_name),
        cpu: num(vm.cpu_cores),
        ramMb: num(vm.ram_mb),
        diskGb: num(vm.details?.disk_gb),
        mode: entry?.mode ?? text(vm.details?.address_mode),
        ip: vm.ip ?? '',
        ipv6: entry?.ipv6 ?? '',
      });
    }
  }
  return rows;
}
