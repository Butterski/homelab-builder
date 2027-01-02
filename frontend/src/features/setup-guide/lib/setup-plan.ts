import { net64Of } from '@/lib/ipv6';
import { isNetworkNode, isWifiAssociation } from '../../../lib/hardware-config';
import { addressModeLabel, addressModeOf } from '../../../lib/address-mode';
import { hardwareTypeName as typeName } from '../../../lib/hardware-taxonomy';
import { formatMemory, plural } from '../../../lib/format';
import type {
  GamingPlan,
  HardwareNode,
  HardwareType,
  Service,
  VirtualMachine,
} from '../../../types';
import {
  RACK_ITEM_KINDS,
  classicSlotAt,
  rackSpecOf,
  unitLabel,
  type RackItem,
  type RackSpec,
} from '../../builder/lib/rack/geometry';
import { placeUnplaced, rackContents } from '../../builder/lib/rack/occupancy';
import { gamingSetupSteps } from '../../gaming/lib/setup-steps';
import { diskSizes, storagePoolsOf } from '../../builder/lib/storage';
import { formatCapacity, poolLayoutLabel, poolTolerance, poolUsableGb } from '../../builder/lib/pool-layouts';
import { BOND_MODES, secondaryHandles } from '../../builder/lib/host-interfaces';
import { interfaceName, nicNumber } from '../../builder/lib/interface-handles';

/**
 * The setup guide of a build, worked out from the build itself: which cable
 * goes where, which address each device gets, what to install on which host.
 * Everything here is a pure function of the plan, so the guide always says
 * what the canvas says.
 *
 * Every step and every table row has an id that survives a save: it is made
 * from node and guest ids, never from an edge id (those change on every save)
 * or from a position in a list.
 */

/** A connection of the plan, as the canvas holds it. */
export interface SetupLink {
  source: string;
  target: string;
  /** The port on the source the cable leaves from, e.g. "eth1". */
  sourcePort?: string;
  /** 'ethernet', 'wireless', 'vpn' or 'power'. */
  type?: string;
  speed?: string;
  wirelessStandard?: string;
}

export interface SetupCell {
  text: string;
  /** An address, a port, a figure: set in the monospace face. */
  figure?: boolean;
  href?: string;
}

/** One thing to do. `code` is typed as shown. */
export interface SetupStep {
  id: string;
  text: string;
  code?: string;
  /** Where in the app the step is done. */
  action?: { label: string; to: string };
}

export interface SetupTable {
  caption: string;
  columns: Array<{ label: string; figure?: boolean }>;
  rows: Array<{
    id: string;
    /** What ticking the row means, in words. */
    label: string;
    cells: SetupCell[];
  }>;
}

export interface SetupSection {
  id: string;
  title: string;
  intro?: string;
  /** Something the plan is missing. It is shown; it cannot be ticked off. */
  warning?: string;
  steps: SetupStep[];
  table?: SetupTable;
  /** Said under the table. */
  note?: string;
}

interface SetupInput {
  nodes: HardwareNode[];
  links: SetupLink[];
  services: Service[];
  gamingPlan?: Partial<GamingPlan>;
}

type FlowEdge = {
  source: string;
  target: string;
  sourceHandle?: string | null;
  data?: Record<string, unknown>;
};

/** The canvas's edges as the links the guide is written from. */
export function linksFromEdges(edges: FlowEdge[]): SetupLink[] {
  return edges.map(edge => ({
    source: edge.source,
    target: edge.target,
    sourcePort: edge.sourceHandle ?? undefined,
    type: typeof edge.data?.connection_type === 'string' ? edge.data.connection_type : undefined,
    speed: typeof edge.data?.speed === 'string' ? edge.data.speed : undefined,
    wirelessStandard:
      typeof edge.data?.wireless_standard === 'string' ? edge.data.wireless_standard : undefined,
  }));
}

/** Machines that get a section of their own even before anything runs on them. */
const HOST_TYPES = new Set<HardwareType>(['server', 'server_v2', 'minipc', 'sbc', 'nas', 'vps']);

const guestsOf = (node: HardwareNode): VirtualMachine[] => node.vms ?? [];
/** A router runs its services as packages: it never gets a host section of its own. */
const isHost = (node: HardwareNode) =>
  node.type !== 'router' && (guestsOf(node).length > 0 || HOST_TYPES.has(node.type));

// ─── Addresses ───────────────────────────────────────────────────────────────

function octets(ip: string | undefined): number[] | null {
  const parts = (ip ?? '').trim().split('.');
  if (parts.length !== 4) return null;
  const numbers = parts.map(part => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return numbers.every(number => number >= 0 && number <= 255) ? numbers : null;
}

/** Orders addresses the way a person reads them; anything that is not an address goes last. */
export function compareAddresses(a: string | undefined, b: string | undefined): number {
  const left = octets(a);
  const right = octets(b);
  if (!left || !right) return left ? -1 : right ? 1 : 0;
  for (let index = 0; index < 4; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

/** "255.255.255.0" as 24; null for anything that is not a mask. */
function maskBits(mask: string | undefined): number | null {
  const parts = octets(mask);
  if (!parts) return null;
  const bits = parts.map(part => part.toString(2).padStart(8, '0')).join('');
  if (!/^1*0*$/.test(bits)) return null;
  const firstZero = bits.indexOf('0');
  return firstZero === -1 ? 32 : firstZero;
}

const network = (ip: string | undefined) => octets(ip)?.slice(0, 3).join('.') ?? null;

function maskOf(node: HardwareNode | undefined): string | undefined {
  const fromDetails = (node?.details as { subnet_mask?: unknown } | undefined)?.subnet_mask;
  return node?.subnet_mask || (typeof fromDetails === 'string' ? fromDetails : undefined);
}

/** An address with the length of its network, when the plan knows it: "192.168.1.10/24". */
function withMask(ip: string, ...masks: Array<string | undefined>): string {
  for (const mask of masks) {
    const bits = maskBits(mask);
    if (bits !== null) return `${ip}/${bits}`;
  }
  return ip;
}

// ─── Small helpers ───────────────────────────────────────────────────────────

/** "A", "A and B", "A, B and C". */
function list(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** A short, stable mark of a text, for steps that have nothing else to be known by. */
function mark(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

/** The two ends of a connection in a fixed order, whichever way it was drawn. */
const pair = (a: string, b: string) => [a, b].sort().join('~');

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

const portNumber = (port: string | undefined) => {
  const match = /(\d+)$/.exec(port ?? '');
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
};

/** How far each device is from a router, along the cables. */
function depths(nodes: HardwareNode[], cables: SetupLink[]): Map<string, number> {
  const neighbours = new Map<string, string[]>();
  for (const cable of cables) {
    neighbours.set(cable.source, [...(neighbours.get(cable.source) ?? []), cable.target]);
    neighbours.set(cable.target, [...(neighbours.get(cable.target) ?? []), cable.source]);
  }
  const depth = new Map<string, number>();
  const queue = nodes
    .filter(node => node.type === 'router' || node.type === 'modem' || node.type === 'internet')
    .map(node => node.id);
  for (const id of queue) depth.set(id, 0);
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    for (const next of neighbours.get(id) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, (depth.get(id) ?? 0) + 1);
      queue.push(next);
    }
  }
  return depth;
}

// ─── Sections ────────────────────────────────────────────────────────────────

/** Something fitted into the units of a rack, with where it sits. */
interface RackWork {
  id: string;
  text: string;
  slot: number;
  units: number;
  full: boolean;
  face: 'front' | 'rear';
  half: 'left' | 'right' | null;
  name: string;
  /** A shelf: what stands on it is put there after it. */
  surface: boolean;
}

/** "a 24-port patch panel", "a blanking panel", with the owner's label when it has one. */
function itemName(item: RackItem): string {
  const kind = RACK_ITEM_KINDS[item.kind];
  const what = item.kind === 'patch_panel' ? `a ${item.ports}-port patch panel` : `a ${kind.label.toLowerCase()}`;
  return item.label === kind.label ? what : `${what}, ${item.label},`;
}

function itemWork(rackId: string, spec: RackSpec, item: RackItem): RackWork {
  return {
    id: `rack:${rackId}:item:${item.id}`,
    text:
      `Fit ${itemName(item)} at ${unitLabel(spec, item.slot, item.units)}${item.half ? `, ${item.half} half` : ''}` +
      `${item.face === 'rear' ? ', at the rear' : ''}.`,
    slot: item.slot,
    units: item.units,
    full: false,
    face: item.face,
    half: item.half,
    name: item.label,
    surface: item.kind === 'shelf',
  };
}

/** The shelf a device stands on: one on its face, in its units and its half; undefined when there is none. */
function shelfUnder(items: RackItem[], place: { slot: number; units: number; face: string; half: string | null }) {
  return items.find(
    item =>
      item.kind === 'shelf' &&
      item.face === place.face &&
      item.slot < place.slot + place.units &&
      place.slot < item.slot + item.units &&
      (item.half === null || place.half === null || item.half === place.half),
  );
}

/**
 * Lower first, as a rack is filled: by the row its bottom sits in, a shelf
 * before what stands on it, then the taller and full-depth device first, the
 * front before the rear.
 */
function bottomUp(a: RackWork, b: RackWork): number {
  return (
    b.slot + b.units - (a.slot + a.units) ||
    Number(b.surface) - Number(a.surface) ||
    b.units - a.units ||
    Number(b.full) - Number(a.full) ||
    (a.face === b.face ? 0 : a.face === 'front' ? -1 : 1) ||
    (a.half ?? '').localeCompare(b.half ?? '') ||
    byName(a, b)
  );
}

/**
 * One section per rack that holds something: what goes where, from the bottom
 * up. A device without a unit gets the gap the canvas gives it; in a classic
 * rack, the row its card stands in.
 */
function rackSections(nodes: HardwareNode[]): SetupSection[] {
  const racks = nodes.filter(node => node.type === 'rack').sort(byName);
  const sections: SetupSection[] = [];
  for (const rack of racks) {
    const spec = rackSpecOf(rack.details);
    const classic = spec.style === 'classic';
    const devices = nodes
      .filter(node => node.parent_id === rack.id)
      .map(node => ({ id: node.id, name: node.name, type: node.type, details: node.details, y: node.y }));
    if (devices.length === 0 && spec.items.length === 0) continue;
    const contents = rackContents(spec, devices);
    const placed = classic ? new Map<string, number>() : placeUnplaced(spec, contents);
    const work: RackWork[] = spec.items.map(item => itemWork(rack.id, spec, item));
    const strips: Array<SetupStep & { face: string; side: string; slot: number; name: string }> = [];
    const noRoom: string[] = [];
    for (const device of devices) {
      const mount = contents.mounts.get(device.id)!;
      const slot = mount.slot ?? (classic ? classicSlotAt(device.y) : placed.get(device.id));
      if (slot === undefined) {
        noRoom.push(device.name);
        continue;
      }
      const id = `rack:${rack.id}:${device.id}`;
      if (mount.side) {
        strips.push({
          id,
          text: `Fix the vertical PDU ${device.name} in the ${mount.face} ${mount.side} channel.`,
          face: mount.face,
          side: mount.side,
          slot,
          name: device.name,
        });
        continue;
      }
      const unit = unitLabel(spec, slot, mount.units);
      const half = mount.half ? `, ${mount.half} half` : '';
      const shelf = shelfUnder(spec.items, { ...mount, slot });
      work.push({
        id,
        text: classic
          ? `Mount ${device.name} at ${unit}.`
          : shelf
            ? `Put ${device.name} on ${shelf.label === RACK_ITEM_KINDS.shelf.label ? 'the shelf' : shelf.label} at ${unit}${half}` +
              `${mount.face === 'rear' ? ', at the rear' : ''}.`
            : `Mount ${device.name} at ${unit}${half}, at the ${mount.face}.`,
        slot,
        units: mount.units,
        full: mount.depth === 'full',
        face: mount.face,
        half: mount.half,
        name: device.name,
        surface: false,
      });
    }
    strips.sort((a, b) => a.face.localeCompare(b.face) || a.side.localeCompare(b.side) || a.slot - b.slot || byName(a, b));
    sections.push({
      id: `rack:${rack.id}`,
      title: rack.name,
      intro:
        (classic
          ? `${rack.name}, ${spec.size}U. Units are numbered from the top, as on the rail of the classic rack.`
          : `${rack.name}, ${spec.size}U, ${spec.width}-inch. Units are numbered from the ${spec.numbering}, as on the rails.`) +
        ' Work from the bottom up, heaviest first.',
      ...(noRoom.length > 0 ? { warning: `No room is left in ${rack.name} for ${noRoom.join(', ')}.` } : {}),
      steps: [
        ...work.sort(bottomUp).map(({ id, text }) => ({ id, text })),
        ...strips.map(({ id, text }) => ({ id, text })),
      ],
    });
  }
  if (sections.length === 1) sections[0].title = 'Mount the rack';
  else for (const section of sections) section.title = `Mount ${section.title}`;
  return sections;
}

function cablingSection(nodes: HardwareNode[], links: SetupLink[]): SetupSection | null {
  const byId = new Map(nodes.map(node => [node.id, node]));
  // Power cables are not part of the network wiring; the Internet link is the provider's line.
  const known = links.filter(
    link =>
      link.type !== 'power' &&
      byId.has(link.source) &&
      byId.has(link.target) &&
      byId.get(link.source)!.type !== 'internet' &&
      byId.get(link.target)!.type !== 'internet',
  );
  const tunnels = known.filter(link => link.type === 'vpn');
  const wifi = known.filter(
    link =>
      link.type !== 'vpn' &&
      isWifiAssociation(byId.get(link.source)!.type, byId.get(link.target)!.type),
  );
  const cables = known.filter(link => !tunnels.includes(link) && !wifi.includes(link));

  const depth = depths(nodes, cables);
  const far = Number.MAX_SAFE_INTEGER;
  const ordered = [...cables].sort((a, b) => {
    const from = byId.get(a.source)!;
    const other = byId.get(b.source)!;
    return (
      (depth.get(a.source) ?? far) - (depth.get(b.source) ?? far) ||
      byName(from, other) ||
      portNumber(a.sourcePort) - portNumber(b.sourcePort) ||
      byName(byId.get(a.target)!, byId.get(b.target)!)
    );
  });

  const seen = new Map<string, number>();
  const rows: SetupTable['rows'] = ordered.map(cable => {
    const from = byId.get(cable.source)!;
    const to = byId.get(cable.target)!;
    const key = pair(from.id, to.id);
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    const port = /^eth\d+$/.test(cable.sourcePort ?? '') ? cable.sourcePort! : '';
    // An access point's uplink is drawn as a wireless link and still takes a
    // port of the switch: it is a cable.
    const uplink =
      cable.type === 'wireless' && (from.type === 'access_point' || to.type === 'access_point');
    const medium =
      cable.type === 'wireless' && !uplink
        ? `${cable.wirelessStandard || 'Wi-Fi'} link`
        : uplink
          ? 'Access point uplink'
          : cable.speed || '1 GbE';
    return {
      id: count > 1 ? `cable:${key}#${count}` : `cable:${key}`,
      label: `${from.name}${port ? ` ${port}` : ''} is connected to ${to.name}`,
      cells: [
        { text: from.name },
        { text: port, figure: true },
        { text: to.name },
        { text: medium, figure: !uplink && cable.type !== 'wireless' },
      ],
    };
  });

  const steps: SetupStep[] = [
    ...wifi.map(link => {
      const a = byId.get(link.source)!;
      const b = byId.get(link.target)!;
      const [accessPoint, client] = a.type === 'access_point' ? [a, b] : [b, a];
      return {
        id: `wifi:${client.id}:${accessPoint.id}`,
        text: `Join ${client.name} to the Wi-Fi of ${accessPoint.name}.`,
      };
    }),
    ...tunnels.map(link => {
      const a = byId.get(link.source)!;
      const b = byId.get(link.target)!;
      return {
        id: `vpn:${pair(a.id, b.id)}`,
        text: `Set up the site-to-site VPN between ${a.name} and ${b.name}. Both ends have to be online first.`,
      };
    }),
  ];

  if (rows.length === 0 && steps.length === 0) return null;
  return {
    id: 'cabling',
    title: 'Run the cables',
    intro:
      rows.length > 0
        ? `${plural(rows.length, 'cable')}. Ports are named as on the canvas. Label both ends before you plug one in.`
        : undefined,
    steps,
    table:
      rows.length > 0
        ? {
            caption: 'Which cable goes where',
            columns: [
              { label: 'From' },
              { label: 'Port', figure: true },
              { label: 'To' },
              { label: 'Link', figure: true },
            ],
            rows,
          }
        : undefined,
  };
}

function networkSection(nodes: HardwareNode[]): SetupSection | null {
  const routers = nodes.filter(node => node.type === 'router').sort(byName);
  const addressed = nodes
    .filter(node => node.type !== 'router' && isNetworkNode(node.type) && node.ip)
    .sort((a, b) => compareAddresses(a.ip, b.ip) || byName(a, b));
  // A device on DHCP or without an address is not waiting for one.
  const missing = nodes
    .filter(
      node =>
        isNetworkNode(node.type) &&
        !node.ip &&
        node.type !== 'router' &&
        node.type !== 'modem' &&
        node.type !== 'internet' &&
        node.type !== 'vps' &&
        addressModeLabel(addressModeOf(node.details)) === null,
    )
    .sort(byName);

  const steps: SetupStep[] = [];
  for (const router of routers) {
    if (router.ip) {
      steps.push({
        id: `router:${router.id}:lan`,
        text: `Set the LAN address of ${router.name} to ${withMask(router.ip, maskOf(router))}.`,
      });
    }
    const lan64 = router.details?.ipv6 ? net64Of(router.details.ipv6) : '';
    if (lan64) {
      steps.push({
        id: `ipv6:${router.id}`,
        text: `Turn on IPv6 on ${router.name}: give its LAN the prefix ${lan64} and send router advertisements (SLAAC).`,
      });
    }
    const pool = router.details?.dhcp_pool;
    if (pool?.start && router.details?.dhcp_enabled !== false) {
      steps.push({
        id: `router:${router.id}:dhcp`,
        text:
          `Set the DHCP range of ${router.name}: ${pool.start} to ${pool.end}, ${plural(pool.size, 'address', 'addresses')}` +
          (pool.clients ? ` for ${plural(pool.clients, 'expected device')}.` : '.'),
      });
    }
    // What runs on the router is a package installed on it, not a machine of its own.
    for (const guest of [...guestsOf(router)].sort(byName)) {
      const own = guest.ip && guest.ip !== router.ip ? guest.ip : undefined;
      steps.push({
        id: `router-service:${guest.id}`,
        text: `Install ${guest.name} on ${router.name}${own ? ` and give it the address ${own}` : ''}.`,
      });
    }
  }

  // A host's extra NICs and BMC port take addresses of their own.
  const interfaces = nodes
    .flatMap(node =>
      secondaryHandles(node.type, node.details).flatMap(handle => {
        const ip = node.details?.iface_addresses?.[handle]?.ip;
        return ip
          ? [{ id: `${node.id}:${handle}`, name: `${node.name} · ${interfaceName(handle)}`, ip, mac: node.details?.host_ifaces?.[handle]?.mac, kind: handle === 'bmc' ? 'BMC' : 'Network interface' }]
          : [];
      }),
    );
  const addressRows = [
    ...addressed.map(node => ({ id: node.id, name: node.name, ip: node.ip!, mac: node.mac_address, kind: typeName(node.type) })),
    ...interfaces,
  ].sort((a, b) => compareAddresses(a.ip, b.ip) || a.name.localeCompare(b.name));
  const withMac = addressRows.some(row => row.mac);
  const rows: SetupTable['rows'] = addressRows.map(row => ({
    id: `addr:${row.id}`,
    label: `${row.name} has the address ${row.ip}`,
    cells: [
      { text: row.name },
      { text: row.kind },
      { text: row.ip, figure: true },
      ...(withMac ? [{ text: row.mac ?? '', figure: true }] : []),
    ],
  }));

  let warning: string | undefined;
  if (routers.length === 0) {
    // Only worth saying when something is waiting for an address.
    if (!nodes.some(node => isNetworkNode(node.type))) return null;
    warning =
      'This build has no router, so nothing has an address yet. Add one on the canvas and connect the devices to it.';
  } else if (missing.length > 0) {
    const names = list(missing.map(node => node.name));
    warning =
      missing.length === 1
        ? `${names} has no address: it is not connected to a router on the canvas.`
        : `${names} have no address: they are not connected to a router on the canvas.`;
  }

  if (steps.length === 0 && rows.length === 0 && !warning) return null;
  return {
    id: 'network',
    title: 'Set up the network',
    intro:
      rows.length > 0
        ? 'Give every device the address the plan reserved for it: set it on the device, or reserve it for the device in the DHCP settings of the router.'
        : undefined,
    warning,
    steps,
    table:
      rows.length > 0
        ? {
            caption: 'The address of every device',
            columns: [
              { label: 'Device' },
              { label: 'Type' },
              { label: 'Address', figure: true },
              ...(withMac ? [{ label: 'MAC', figure: true }] : []),
            ],
            rows,
          }
        : undefined,
  };
}

const RUNS_AS: Record<string, string> = {
  vm: 'Virtual machine',
  lxc: 'LXC',
  container: 'Container',
  other: 'Other',
};

function catalogService(guest: VirtualMachine, services: Service[]): Service | undefined {
  const id = guest.details?.catalog_service_id;
  return (
    (typeof id === 'string' ? services.find(service => service.id === id) : undefined) ??
    services.find(service => service.name.toLowerCase() === guest.name.toLowerCase())
  );
}

/**
 * Where a guest answers: a container on its host unless it has its own LAN
 * address (macvlan), a machine on its own address.
 */
function reachableAt(guest: VirtualMachine, host: HardwareNode): string | undefined {
  return (
    (guest.type === 'container' && guest.details?.container_network !== 'macvlan'
      ? host.ip
      : guest.ip || host.ip) || undefined
  );
}

function hostSection(
  host: HardwareNode,
  routers: HardwareNode[],
  services: Service[],
): SetupSection | null {
  const guests = guestsOf(host);
  const machines = guests.filter(guest => guest.type === 'vm' || guest.type === 'lxc' || guest.type === 'other');
  const containers = guests.filter(guest => guest.type === 'container');
  const hypervisor = machines.length > 0 || host.details?.hypervisor_enabled === true;
  const gateway = routers.find(
    router => network(router.ip) && network(router.ip) === network(host.ip),
  );
  const login = host.ip ? `username@${host.ip}` : 'username@ADDRESS';
  const step = (key: string, text: string, code?: string): SetupStep => ({
    id: `host:${host.id}:${key}`,
    text,
    ...(code ? { code } : {}),
  });
  const steps: SetupStep[] = [];

  const parts = host.internal_components ?? [];
  if (parts.length > 0) {
    steps.push(step('parts', `Fit its parts: ${list(parts.map(part => part.name))}.`));
  }
  const pools = storagePoolsOf(host);
  const poolSteps: SetupStep[] = pools.map(pool => {
    const sizes = diskSizes(host, pool);
    const distinct = [...new Set(sizes)];
    const size = distinct.length === 1 ? formatCapacity(distinct[0]) : distinct.map(formatCapacity).join('/');
    const survives = poolTolerance(pool.layout, sizes.length);
    return {
      id: `pool:${host.id}:${pool.id}`,
      text: `Create the pool ${pool.name} on ${host.name}: ${poolLayoutLabel(pool.layout)} of ${sizes.length} × ${size} (${formatCapacity(poolUsableGb(pool.layout, sizes))} usable, survives ${survives} failed disk${survives === 1 ? '' : 's'}).`,
    };
  });

  if (host.type === 'nas') {
    if (pools.length === 0) steps.push(step('os', 'Set up the storage pool and the shares you need.'));
  } else if (host.type === 'vps') {
    const provider = [host.details?.provider, host.details?.region].filter(Boolean).join(', ');
    steps.push(
      step(
        'os',
        `Create the server${provider ? ` at ${provider}` : ' at your provider'} with a Debian or Ubuntu image.`,
      ),
    );
  } else {
    if (host.type !== 'sbc') {
      steps.push(
        step(
          'bios',
          hypervisor
            ? 'In the BIOS or UEFI, turn on virtualization (Intel VT-x or AMD-V) and set the machine to power on after a power loss. Update the firmware first if a newer version exists.'
            : 'In the BIOS or UEFI, set the machine to power on after a power loss. Update the firmware first if a newer version exists.',
        ),
      );
    }
    steps.push(
      step(
        'os',
        hypervisor
          ? 'Install Proxmox VE: flash the installer to a USB stick, boot from it and follow it. Choose ZFS when the machine has several identical drives and ECC memory, otherwise ext4 or xfs.'
          : containers.length > 0
            ? 'Install a Linux server system such as Debian or Ubuntu Server. Proxmox VE works too if you want virtual machines later.'
            : 'Install the operating system you want to run on it.',
      ),
    );
  }
  steps.push(...poolSteps);

  if (host.ip && host.type !== 'vps') {
    steps.push(
      step(
        'address',
        `Give it the static address ${withMask(host.ip, maskOf(host), maskOf(gateway))}` +
          (host.details?.ipv6 ? ` and the IPv6 address ${host.details.ipv6}/64` : '') +
          (gateway?.ip ? `, with ${gateway.ip} as its gateway.` : '.'),
      ),
    );
  }

  steps.push(...interfaceSteps(host));

  if (host.type !== 'nas') {
    steps.push(
      step(
        'user',
        'Create a user for yourself and add it to the sudo group. Replace “username” with your own.',
        'adduser username\nusermod -aG sudo username',
      ),
      step('key', 'From your own computer, copy your SSH key to it.', `ssh-copy-id ${login}`),
      step(
        'ssh',
        'Turn off password sign-in over SSH, and sign-in as root with a password.',
        'sudo nano /etc/ssh/sshd_config\n# PasswordAuthentication no\n# PermitRootLogin prohibit-password\nsudo systemctl restart ssh',
      ),
    );
  }

  if (containers.length > 0 && host.type === 'nas') {
    steps.push(
      step('docker', 'Turn on container support in its system: the containers below run in it.'),
    );
  } else if (containers.length > 0) {
    if (hypervisor) {
      steps.push(
        step(
          'docker-host',
          'Create a Debian or Ubuntu LXC or virtual machine on it to run Docker in.',
        ),
      );
    }
    steps.push(
      step(
        'docker',
        'Install Docker and Docker Compose, then check that Compose answers.',
        'curl -fsSL https://get.docker.com -o get-docker.sh\nsudo sh get-docker.sh\nsudo usermod -aG docker $USER\ndocker compose version',
      ),
    );
  }

  const rows: SetupTable['rows'] = [...guests]
    .sort((a, b) => compareAddresses(a.ip, b.ip) || byName(a, b))
    .map(guest => {
      const service = catalogService(guest, services);
      const docs = service?.docs_url || service?.official_website;
      return {
        id: `guest:${guest.id}`,
        label: `${guest.name} is running on ${host.name}`,
        cells: [
          { text: guest.name, ...(docs ? { href: docs } : {}) },
          { text: RUNS_AS[guest.type] ?? guest.type },
          { text: addressModeLabel(addressModeOf(guest.details)) ?? guest.ip ?? '', figure: true },
          { text: guest.cpu_cores ? String(guest.cpu_cores) : '', figure: true },
          { text: guest.ram_mb ? formatMemory(guest.ram_mb) : '', figure: true },
        ],
      };
    });

  if (steps.length === 0 && rows.length === 0) return null;
  return {
    id: `host:${host.id}`,
    title: host.name,
    intro: [typeName(host.type), host.ip, describe(host)].filter(Boolean).join(', '),
    steps,
    table:
      rows.length > 0
        ? {
            caption: `What runs on ${host.name}`,
            columns: [
              { label: 'Runs on it' },
              { label: 'As' },
              { label: 'Address', figure: true },
              { label: 'Cores', figure: true },
              { label: 'RAM', figure: true },
            ],
            rows,
          }
        : undefined,
    note:
      containers.length > 0 && host.ip
        ? `Each host's compose file publishes its containers' ports on the host: from the network, reach them at ${host.ip} on the ports in that file. A container set to its own address answers on that address.`
        : undefined,
  };
}

/** Setting up a host's management port, extra NICs and bonds. */
function interfaceSteps(host: HardwareNode): SetupStep[] {
  const steps: SetupStep[] = [];
  for (const handle of secondaryHandles(host.type, host.details)) {
    const settings = host.details?.host_ifaces?.[handle];
    const ip = host.details?.iface_addresses?.[handle]?.ip || (settings?.mode === 'static' ? settings.ip : undefined);
    if (settings?.mode === 'none') continue;
    if (handle === 'bmc') {
      steps.push({
        id: `bmc:${host.id}`,
        text: `Set the BMC (IPMI, iDRAC or iLO) of ${host.name} to ${ip && settings?.mode !== 'dhcp' ? ip : 'DHCP'}, and change its default password.`,
      });
      continue;
    }
    const k = nicNumber(handle);
    if (settings?.mode === 'dhcp') {
      steps.push({ id: `nic:${host.id}:${handle}`, text: `Set NIC ${k} of ${host.name} to DHCP.` });
    } else if (ip) {
      steps.push({ id: `nic:${host.id}:${handle}`, text: `Give NIC ${k} of ${host.name} the address ${ip}; set no gateway on it.` });
    }
  }
  for (const bond of host.details?.bonds ?? []) {
    const members = list(bond.members.map(member => `NIC ${nicNumber(member)}`));
    const mode = BOND_MODES.find(option => option.value === bond.mode)?.label ?? bond.mode;
    steps.push({
      id: `bond:${host.id}:${bond.name}`,
      text:
        `Bond ${members} of ${host.name} as ${bond.name} (${mode}).` +
        (bond.mode === '802.3ad' ? ' Set the switch ports as one LACP group.' : ''),
    });
  }
  return steps;
}

/** What the plan says the machine is made of: "8 cores, 32 GB RAM". */
function describe(host: HardwareNode): string {
  const details = host.details;
  if (!details) return '';
  const facts: string[] = [];
  if (details.model) facts.push(String(details.model));
  const cores = details.cpu_cores ?? (typeof details.cpu === 'number' ? details.cpu : undefined);
  if (cores) facts.push(plural(Number(cores), 'core'));
  if (typeof details.ram === 'number' && details.ram > 0) facts.push(`${details.ram} GB RAM`);
  return facts.join(', ');
}

const DNS_FILTERS = ['pi-hole', 'pihole', 'adguard home'];
const REVERSE_PROXIES = ['nginx proxy manager', 'traefik', 'caddy'];

function servicesSection(nodes: HardwareNode[], routers: HardwareNode[]): SetupSection | null {
  // Router services are installed in the network section, not with Docker.
  const hosts = nodes.filter(
    node => node.type !== 'router' && guestsOf(node).some(guest => guest.type === 'container'),
  );
  if (hosts.length === 0) return null;
  const router = routers[0];
  const steps: SetupStep[] = [
    {
      id: 'services:files',
      text: "Download each host's docker-compose.yml and .env from the Config Generator (the Docker Compose tab has one file per host).",
      action: { label: 'Open the Config Generator', to: '/generate' },
    },
  ];
  for (const host of [...hosts].sort((a, b) => compareAddresses(a.ip, b.ip) || byName(a, b))) {
    steps.push({
      id: `services:up:${host.id}`,
      text: `Copy the files for ${host.name} to /opt/hlbuilder on it${host.ip ? ` (${host.ip})` : ''}, fill in .env, run docker compose up -d and check that the containers stay up.`,
      code: 'docker compose up -d\ndocker compose ps',
    });
  }
  for (const host of nodes.filter(node => node.type !== 'router')) {
    for (const guest of guestsOf(host)) {
      const name = guest.name.toLowerCase();
      const address = reachableAt(guest, host);
      if (DNS_FILTERS.includes(name)) {
        steps.push({
          id: `services:dns:${guest.id}`,
          text:
            `${guest.name} only filters for devices that use it: in the DHCP settings of ${router?.name ?? 'your router'}, ` +
            `set the DNS server to ${address ?? `the address of ${host.name}`}.`,
        });
      }
      if (REVERSE_PROXIES.includes(name)) {
        steps.push(
          {
            id: `services:proxy:${guest.id}`,
            text: `On ${router?.name ?? 'your router'}, forward ports 80 and 443 to ${address ?? host.name}, where ${guest.name} runs.`,
          },
          {
            id: `services:domain:${guest.id}`,
            text: 'Point the DNS A record of your domain (at Cloudflare, for example) at the public address of your home.',
          },
        );
      }
    }
  }
  return { id: 'services', title: 'Start the services', steps };
}

function gamingSections(input: SetupInput): SetupSection[] {
  return gamingSetupSteps(input.nodes, input.gamingPlan, input.services).map(step => ({
    id: step.id,
    title: step.id === 'lan-party' ? 'Prepare the room' : 'Bring the game servers online',
    intro: step.description,
    steps: step.items.map(item => ({
      id: `${step.id}:${mark(item.text)}`,
      text: item.text,
      ...(item.code ? { code: item.code } : {}),
    })),
  }));
}

/** The whole guide of a build, in the order the work is done. */
export function buildSetupPlan(input: SetupInput): SetupSection[] {
  const { nodes, links, services } = input;
  const routers = nodes.filter(node => node.type === 'router').sort(byName);
  const hosts = nodes.filter(isHost).sort((a, b) => compareAddresses(a.ip, b.ip) || byName(a, b));

  const sections: Array<SetupSection | null> = [
    ...rackSections(nodes),
    cablingSection(nodes, links),
    networkSection(nodes),
    ...hosts.map(host => hostSection(host, routers, services)),
    servicesSection(nodes, routers),
    ...gamingSections(input),
  ];
  return sections.filter((section): section is SetupSection => section !== null);
}

/** Everything in a section that can be ticked off. */
export function sectionStepIds(section: SetupSection): string[] {
  return [...section.steps.map(step => step.id), ...(section.table?.rows.map(row => row.id) ?? [])];
}

interface SetupProgress {
  done: number;
  total: number;
  /** Per section id. */
  sections: Map<string, { done: number; total: number }>;
}

/** How far along the guide is. Ticks for steps the plan no longer has do not count. */
export function setupProgress(sections: SetupSection[], doneIds: Iterable<string>): SetupProgress {
  const ticked = new Set(doneIds);
  const progress: SetupProgress = { done: 0, total: 0, sections: new Map() };
  for (const section of sections) {
    const ids = sectionStepIds(section);
    const done = ids.filter(id => ticked.has(id)).length;
    progress.sections.set(section.id, { done, total: ids.length });
    progress.done += done;
    progress.total += ids.length;
  }
  return progress;
}

/** The ticked steps as the build's settings hold them; anything else counts as none. */
export function readSetupDone(settings: Record<string, unknown> | undefined): string[] {
  const stored = settings?.setupDone;
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
}
