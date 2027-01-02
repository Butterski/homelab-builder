import type { CardRow, HardwareNode, HardwareSpec, HardwareType, VirtualMachine } from '../../../types';
import { addressModeLabel, addressModeOf } from '../../../lib/address-mode';
import { formatMemory, plural } from '../../../lib/format';
import { hasNetworkPorts, isComputeNode, isNetworkNode, isPowerSource, nodeHasDynamicPorts } from '../../../lib/hardware-config';
import { hardwareTypeName } from '../../../lib/hardware-taxonomy';
import { tableSeats, tableSwitchPorts } from '../../gaming/lib/table';
import { deviceCategoryOf } from './device-categories';
import { secondaryHandles } from './host-interfaces';
import { getNodePortCount } from './port-count';
import { powerInputCount, powerOutputCount } from './power-ports';
import { getHostLoad } from './resource-usage';

// A card on the canvas as the front panel of its device (panel-card.tsx): what
// it says and how large that makes it. Both come from here, so a card that was
// not drawn yet, in a plan or far off the screen, is known to the pixel.

/** What the View menu can switch off, in the order of the card. */
export const CARD_ROWS: ReadonlyArray<readonly [CardRow, string]> = [
  ['address', 'Addresses'],
  ['model', 'Model and parts'],
  ['load', 'Load'],
  ['notes', 'Notes'],
  ['guests', 'Guests'],
  ['ports', 'Port names'],
];

interface PanelMeter {
  name: string;
  /** Share of what the host has; above 1 when its guests are promised more. */
  part: number;
  text: string;
}

export interface PanelCard {
  width: number;
  height: number;
  address: string;
  /** Model, or what kind of device it is. */
  about: string;
  /** PoE, power, seats, a host's own size, the provider's line. */
  figures: string;
  /** What it does for a network: roles, its LAN, the addresses it hands out. */
  network: string;
  ipv6: string;
  parts: string;
  hasTags: boolean;
  notes: string;
  /** Lines the notes get; longer ones end in an ellipsis. */
  noteLines: number;
  meters: PanelMeter[];
  guests: VirtualMachine[];
  /** Guests that did not fit. */
  more: number;
  /** Network ports along the bottom; one in the middle when it does not have a row of them. */
  ports: number;
  isSpread: boolean;
  /** NICs and the management port beside the uplink. */
  secondary: string[];
  inlets: number;
  sockets: number;
  namesPorts: boolean;
  namesInlets: boolean;
}

/** What a card is drawn from: a device of the build or the data of its node. */
export type PanelDevice = Pick<HardwareNode, 'type' | 'ip' | 'details' | 'vms' | 'internal_components'>;

interface PanelOptions {
  hidden?: readonly CardRow[];
  /** The simple interface draws no power sockets. */
  simpleMode?: boolean;
  /** The device is cabled to the provider. */
  isLine?: boolean;
}

const WIDTH = 232;
/** Room for a port: a jack of 12 px, its name under it and a tag of 13 px. */
const PORT_PITCH = 16;
const MOST_GUESTS = 5;
const MOST_NOTE_LINES = 3;
/** Characters of a note on one line. */
const NOTE_LINE = 38;
/** Line heights and paddings of panel-card.css. */
const HEAD = 18;
const LINE = 16;
const NOTE = 14;
const BORDER = 2;

const number = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};
const sentence = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' · ');
/** RAM in the details is GB below 1000 and MB from there. */
const ramText = (value: unknown) => formatMemory(number(value) < 1000 ? number(value) * 1024 : number(value));
const diskText = (gb: number) => (gb >= 1000 ? `${Math.round(gb / 100) / 10} TB` : `${Math.round(gb)} GB`);

/** What a device is, when nobody said which model. */
function kindOf(type: HardwareType, details: HardwareSpec): string {
  return type === 'device' ? deviceCategoryOf(details).label : hardwareTypeName(type);
}

function addressOf({ type, ip, details }: PanelDevice): string {
  if (!isNetworkNode(type) || type === 'internet') return '';
  // A router has no address mode: its address is the gateway of its network.
  return (type === 'router' ? null : addressModeLabel(addressModeOf(details))) ?? (details?.wan_ip || ip || 'No address');
}

function networkText({ details = {} }: PanelDevice): string {
  const pool = details.dhcp_pool;
  const last = (address: string) => address.slice(address.lastIndexOf('.'));
  return sentence(
    details.network_zone && String(details.network_zone).toUpperCase(),
    details.nat_enabled && 'NAT',
    details.firewall_enabled && 'Firewall',
    details.routing_enabled && 'Routing',
    (details.nat_enabled || details.routing_enabled) && details.lan_gateway_ip && `LAN ${details.lan_gateway_ip}`,
    pool?.start && pool.end && `DHCP ${last(pool.start)}–${last(pool.end)}`,
  );
}

/** The figures of a device; those of a host with guests are its meters. */
function figuresText(device: PanelDevice, hasMeters: boolean, isLine: boolean): string {
  const { type, details = {} } = device;
  const load = isPowerSource(type) ? details.power_load : undefined;
  const sizes = isComputeNode(type) && !hasMeters;
  const poe = number(details.poe_budget_w);
  return sentence(
    sizes && number(details.cpu) > 0 && plural(number(details.cpu), 'core'),
    sizes && number(details.ram) > 0 && `${ramText(details.ram)} RAM`,
    sizes && number(details.storage) > 0 && diskText(number(details.storage)),
    type === 'lan_table' && plural(tableSeats(details), 'seat'),
    type === 'lan_table' && `${tableSwitchPorts(details)} ports ${details.switch_speed || '1 GbE'}`,
    load && (load.capacity_w === null ? `${load.load_w} W` : `${load.load_w} of ${load.capacity_w} W`),
    load && `${load.sockets_used} of ${load.sockets} sockets`,
    type === 'ups' && load?.runtime_min != null && `~${load.runtime_min} min`,
    poe > 0 && `PoE ${details.poe_load?.load_w ?? 0} of ${poe} W`,
    details.poe_powered === true && 'Powered over PoE',
    isLine && (!!details.uplink_down_mbps || !!details.uplink_up_mbps) && `${details.uplink_down_mbps || '?'}/${details.uplink_up_mbps || '?'} Mbit/s`,
    type === 'vps' && (details.public_ip || [details.provider, details.region].filter(Boolean).join(' ')),
  );
}

function metersOf({ type, details, vms = [], internal_components: components = [] }: PanelDevice): PanelMeter[] {
  if (!isComputeNode(type) || vms.length === 0) return [];
  const load = getHostLoad(details, vms, components);
  const meter = (name: string, used: number, total: number, text: string): PanelMeter[] =>
    total > 0 ? [{ name, part: used / total, text }] : [];
  return [
    ...meter('CPU', load.usedCpu, load.totalCpu, `${load.usedCpu} of ${load.totalCpu}`),
    ...meter('RAM', load.usedRamMb, load.totalRamMb, `${formatMemory(load.usedRamMb)} of ${formatMemory(load.totalRamMb)}`),
    ...meter('Disk', load.usedStorageGb, load.totalStorageGb, `${diskText(load.usedStorageGb)} of ${diskText(load.totalStorageGb)}`),
  ];
}

export function panelCard(device: PanelDevice, { hidden = [], simpleMode = false, isLine = false }: PanelOptions = {}): PanelCard {
  const { type, details = {}, vms = [], internal_components: components = [] } = device;
  const shows = (row: CardRow) => !hidden.includes(row);
  const isNetworked = hasNetworkPorts(type);
  const isSpread = isNetworked && nodeHasDynamicPorts(type);
  const ports = !isNetworked ? 0 : isSpread ? Math.max(1, getNodePortCount(type, details.ports)) : 1;
  const secondary = isNetworked ? secondaryHandles(type, details) : [];
  const inlets = simpleMode ? 0 : powerInputCount(type, details);
  const sockets = simpleMode ? 0 : powerOutputCount(type, details);

  const meters = shows('load') ? metersOf(device) : [];
  const address = shows('address') ? addressOf(device) : '';
  const about = shows('model') ? details.model || kindOf(type, details) : '';
  const figures = shows('load') ? figuresText(device, meters.length > 0, isLine) : '';
  const network = shows('address') ? networkText(device) : '';
  const ipv6 = shows('address') && isNetworkNode(type) ? (details.ipv6 ?? '') : '';
  const parts = shows('model') ? components.map(component => component.name).join(', ') : '';
  const hasTags = (details.tags?.length ?? 0) > 0;
  const notes = shows('notes') ? (details.notes?.trim() ?? '') : '';
  const noteLines = Math.min(
    MOST_NOTE_LINES,
    notes ? notes.split('\n').reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / NOTE_LINE)), 0) : 0,
  );
  const guests = shows('guests') ? vms.slice(0, MOST_GUESTS) : [];
  const more = shows('guests') ? vms.length - guests.length : 0;
  const namesPorts = shows('ports') && (isSpread || sockets > 0);
  const namesInlets = shows('ports') && (secondary.length > 0 || inlets > 1);

  const lines = [address || about, figures, network, ipv6, parts, hasTags].filter(Boolean).length;
  const height =
    BORDER +
    (namesInlets ? 26 : 16) +
    HEAD +
    lines * LINE +
    (notes ? 4 + noteLines * NOTE : 0) +
    (meters.length > 0 ? 8 + meters.length * LINE + (meters.length - 1) * 2 : 0) +
    (guests.length > 0 ? 15 + (guests.length + (more > 0 ? 1 : 0)) * LINE : 0) +
    (namesPorts ? 30 : isSpread || sockets > 0 ? 18 : 12);

  return {
    width: Math.max(WIDTH, (isSpread ? ports + 1 : 0) * PORT_PITCH, sockets > 0 ? (sockets + 1) * PORT_PITCH : 0),
    height,
    address,
    about,
    figures,
    network,
    ipv6,
    parts,
    hasTags,
    notes,
    noteLines,
    meters,
    guests,
    more,
    ports,
    isSpread,
    secondary,
    inlets,
    sockets,
    namesPorts,
    namesInlets,
  };
}
