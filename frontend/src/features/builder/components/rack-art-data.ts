import type { HardwareComponent, HardwareSpec, HardwareType, VirtualMachine } from '../../../types';
import { isComputeNode } from '../../../lib/hardware-config';
import { getHostLoad } from '../lib/resource-usage';
import { defaultRole, readPortConfig, readVlans } from '../lib/port-config';
import {
  mountOf,
  panelHandles,
  stripRect,
  unitsRect,
  type Mount,
  type PanelHandle,
  type RackSpec,
  type RackWidth,
} from '../lib/rack/geometry';
import type { RackView } from '../lib/rack/view';
import { ROLE_COLORS } from './device-look';

// What the rack pictures (rack-art.tsx) show, worked out without React: the
// header figures that fit, the size and handles of a device's face, its light,
// the colour of its ports and the names of its handles. The rack card on the
// canvas and the rack view both use them.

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

/** What a handle is called on the panel (its tooltip). */
export function panelHandleTitle(handle: Pick<PanelHandle, 'id' | 'kind'>): string {
  if (handle.kind === 'power-in') return `PSU ${Number(handle.id.split('-').pop()) + 1}`;
  if (handle.kind === 'power-out') return `Socket ${Number(handle.id.split('-').pop()) + 1}`;
  if (handle.id === 'target-0') return 'Uplink';
  if (handle.id === 'bmc') return 'BMC (management)';
  if (handle.id.startsWith('nic-')) return `NIC ${Number(handle.id.slice(4)) + 1}`;
  return handle.id;
}

