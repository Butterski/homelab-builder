import { memo, useCallback, useEffect, useState } from 'react';
import { Handle, Position, useStore, type NodeProps, type ReactFlowState } from '@xyflow/react';
import { connectionCount, useBatchedNodeInternals } from '../lib/node-internals';
import { estimateNodeSize } from '../lib/layout/from-flow';
import {
  Server,
  Router,
  CircuitBoard,
  HardDrive,
  Wifi,
  Monitor,
  Box,
  Cpu,
  Container,
  Layers,
  Plug,
  PlugZap,
  Battery,
  AlertTriangle,
  Printer,
  Globe,
  Shield,
  Cloud,
  Network,
  Gamepad2,
  Armchair,
  ChevronDown,
  CircleDot,
  Earth,
} from 'lucide-react';
import { deviceCategoryOf } from '../lib/device-categories';
import { Card } from '../../../components/ui/card';
import { cn } from '../../../lib/utils';
import type {
  HardwareNode as HardwareNodeType,
  HardwareType,
  VirtualMachine,
  HardwareComponent,
  HardwareSpec,
  BuilderTag,
} from '../../../types';
import {
  isComputeNode,
  nodeHasDynamicPorts,
  isNetworkNode,
  hasNetworkPorts,
  isPowerSource,
} from '../../../lib/hardware-config';
import { addressModeLabel, addressModeOf } from '../../../lib/address-mode';
import { useBuilderStore } from '../store/builder-store';
import { getHostLoad } from '../lib/resource-usage';
import { getNodePortCount } from '../lib/port-count';
import { tableSeats, tableSwitchPorts } from '../../gaming/lib/table';
import {
  POWER_IN_PREFIX,
  POWER_OUT_PREFIX,
  powerInputCount,
  powerInputLeft,
  powerOutputCount,
  powerOutputLeft,
} from '../lib/power-ports';
import { defaultRole, readPortConfig, readVlans, type PortRole } from '../lib/port-config';
import { interfaceName, secondaryHandles } from '../lib/host-interfaces';
import { topHandleLeft } from '../lib/interface-handles';
import { BrandIcon } from '../../icons/components/brand-icon';
import { plural } from '../../../lib/format';
import { RACK_DEVICE_GAP_PX, RACK_U_HEIGHT_PX } from './rack-node-constants';
import { rackUnitsOf } from '../lib/rack-slots';

type HardwareNodeData = {
  onOpenVirtualNetwork?: () => void;
  label: string;
  type: HardwareType;
  ip?: string;
  vms?: VirtualMachine[];
  internal_components?: HardwareComponent[];
  status?: 'online' | 'offline' | 'warning';
  details?: HardwareSpec;
  /** Set by the canvas: simple mode draws no power handles. */
  simpleMode?: boolean;
  /** Set by the canvas: the device is cabled to the provider (wanDevices). */
  isLine?: boolean;
};

// ─── Per-type icon + color ─────────────────────────────────────────────────────
const TYPE_CONFIG: Partial<
  Record<HardwareType, { icon: React.ElementType; iconColor: string; color: string }>
> = {
  router: {
    icon: Router,
    iconColor: 'text-purple-400',
    color: '#a855f7',
  },
  switch: {
    icon: CircuitBoard,
    iconColor: 'text-blue-400',
    color: '#3b82f6',
  },
  server: {
    icon: Server,
    iconColor: 'text-orange-400',
    color: '#f97316',
  },
  server_v2: {
    icon: Server,
    iconColor: 'text-orange-400',
    color: '#f97316',
  },
  firewall: {
    icon: Shield,
    iconColor: 'text-red-400',
    color: '#ef4444',
  },
  vps: {
    icon: Cloud,
    iconColor: 'text-sky-400',
    color: '#38bdf8',
  },
  nas: {
    icon: HardDrive,
    iconColor: 'text-green-400',
    color: '#22c55e',
  },
  pc: {
    icon: Monitor,
    iconColor: 'text-cyan-400',
    color: '#06b6d4',
  },
  minipc: {
    icon: Monitor,
    iconColor: 'text-sky-400',
    color: '#0ea5e9',
  },
  sbc: {
    icon: Cpu,
    iconColor: 'text-lime-400',
    color: '#84cc16',
  },
  access_point: {
    icon: Wifi,
    iconColor: 'text-yellow-400',
    color: '#eab308',
  },
  gpu: {
    icon: Layers,
    iconColor: 'text-pink-400',
    color: '#ec4899',
  },
  cpu: {
    icon: Cpu,
    iconColor: 'text-amber-400',
    color: '#f59e0b',
  },
  hba: {
    icon: Plug,
    iconColor: 'text-indigo-400',
    color: '#6366f1',
  },
  disk: {
    icon: HardDrive,
    iconColor: 'text-gray-400',
    color: '#6b7280',
  },
  ups: {
    icon: Battery,
    iconColor: 'text-emerald-400',
    color: '#10b981',
  },
  pcie: {
    icon: Plug,
    iconColor: 'text-violet-400',
    color: '#8b5cf6',
  },
  pdu: {
    icon: Plug,
    iconColor: 'text-rose-400',
    color: '#f43f5e',
  },
  power_outlet: {
    icon: PlugZap,
    iconColor: 'text-red-400',
    color: '#ef4444',
  },
  iot: {
    icon: Printer,
    iconColor: 'text-yellow-600',
    color: '#ca8a04',
  },
  modem: {
    icon: Globe,
    iconColor: 'text-blue-600',
    color: '#2563eb',
  },
  rack: {
    icon: Server,
    iconColor: 'text-violet-400',
    color: '#7c3aed',
  },
  console: {
    icon: Gamepad2,
    iconColor: 'text-fuchsia-400',
    color: '#d946ef',
  },
  lan_table: {
    icon: Armchair,
    iconColor: 'text-amber-400',
    color: '#f59e0b',
  },
  device: {
    icon: CircleDot,
    iconColor: 'text-teal-400',
    color: '#14b8a6',
  },
  internet: {
    icon: Earth,
    iconColor: 'text-sky-300',
    color: '#0ea5e9',
  },
};
const FALLBACK_CONFIG = {
  icon: Server,
  iconColor: 'text-gray-400',
  color: '#6b7280',
};

const TYPE_LABEL: Record<HardwareType, string> = {
  router: 'Gateway',
  switch: 'Switch',
  nas: 'Storage',
  server: 'Legacy Server',
  server_v2: 'Server',
  firewall: 'Firewall',
  vps: 'VPS',
  pc: 'Workstation',
  access_point: 'Wi-Fi',
  disk: 'Disk',
  gpu: 'GPU',
  cpu: 'CPU',
  hba: 'HBA',
  pcie: 'PCIe',
  ups: 'Power',
  pdu: 'PDU',
  power_outlet: 'Outlet',
  sbc: 'SBC',
  minipc: 'Mini PC',
  iot: 'IoT',
  modem: 'Modem',
  rack: 'Rack',
  console: 'Console',
  lan_table: 'LAN Table',
  device: 'Device',
  internet: 'Internet',
};

function formatCapacity(value: HardwareSpec['ram'] | HardwareSpec['storage']) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return `${value}`;
  if (numeric >= 1000 && numeric % 1000 === 0) return `${numeric / 1000}TB`;
  return `${numeric}GB`;
}

function formatPercent(value: number) {
  return `${Math.min(999, Math.round(value * 100))}%`;
}

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

// ─── VM chip ───────────────────────────────────────────────────────────────────
const VM_TYPE_ICON: Record<string, React.ElementType> = {
  vm: Cpu,
  container: Container,
  lxc: Box,
  other: Server,
};
/** The kind of a guest in its icon only: text stays in the theme's colours. */
const VM_TYPE_COLOR: Record<string, string> = {
  vm: 'text-orange-500',
  container: 'text-blue-500',
  lxc: 'text-green-500',
  other: 'text-muted-foreground',
};

/** Guests of a host counted by kind, in this order. */
const GUEST_KINDS: ReadonlyArray<[VirtualMachine['type'], string, string]> = [
  ['vm', 'VM', 'VMs'],
  ['lxc', 'LXC container', 'LXC containers'],
  ['container', 'container', 'containers'],
  ['other', 'other guest', 'other guests'],
];

/** "1 VM, 1 LXC container", or "2 services" on a router. */
function guestSummary(vms: readonly VirtualMachine[], type: HardwareType): string {
  if (type === 'router') return plural(vms.length, 'service');
  const counts = new Map<string, number>();
  for (const vm of vms) {
    const kind = VM_TYPE_ICON[vm.type] ? vm.type : 'other';
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const [kind, one, many] of GUEST_KINDS) {
    const count = counts.get(kind);
    if (count) parts.push(plural(count, one, many));
  }
  // Sentence case: the first word starts with a capital.
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function VmChip({ vm }: { vm: VirtualMachine }) {
  const Icon = VM_TYPE_ICON[vm.type] ?? Box;
  const iconColor = VM_TYPE_COLOR[vm.type] ?? VM_TYPE_COLOR.other;
  const modeLabel = addressModeLabel(addressModeOf(vm.details));

  return (
    <div className="node-vm-row flex items-center gap-2 rounded border px-2 py-1.5 text-[10px]">
      <div className={cn('node-vm-icon', iconColor)}>
        <BrandIcon icon={vm.details?.icon} className="size-3 shrink-0" fallback={<Icon className="size-3 shrink-0" />} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold max-w-28 text-foreground" title={vm.name}>
          {vm.name}
        </div>
        <div
          className={cn(
            'text-[9px] text-muted-foreground',
            vm.ip && !modeLabel ? 'font-mono' : 'italic',
          )}
        >
          {modeLabel ?? (vm.ip || 'No address')}
        </div>
      </div>
      <div
        className={cn(
          'h-1.5 w-1.5 rounded-full shrink-0',
          vm.status === 'running'
            ? 'bg-green-400'
            : vm.status === 'paused'
              ? 'bg-yellow-400'
              : 'bg-gray-400',
        )}
      />
    </div>
  );
}

/** A memory module is a component only, so it has no entry among the node types. */
const RAM_CONFIG = { ...FALLBACK_CONFIG, icon: Layers };

function ComponentChip({ component }: { component: HardwareComponent }) {
  const cfg = component.type === 'ram' ? RAM_CONFIG : (TYPE_CONFIG[component.type] ?? FALLBACK_CONFIG);
  const Icon = cfg.icon;

  return (
    <div
      className={cn(
        'node-component-row flex items-center gap-2 rounded border px-2 py-1.5 text-[10px] bg-muted/30 border-border/50 text-muted-foreground',
      )}
    >
      <span className="node-component-icon">
        <Icon className={cn('size-3 shrink-0', cfg.iconColor)} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold max-w-32" title={component.name}>
          {component.name}
        </div>
        {component.details?.model && (
          <div className="text-[9px] opacity-70 truncate">{component.details.model}</div>
        )}
      </div>
    </div>
  );
}

const POWER_COLOR = '#ef4444';

const ROLE_COLORS: Record<PortRole, string> = {
  wan: '#f59e0b',
  lan: '#10b981',
  dmz: '#f97316',
  vpn: '#14b8a6',
  unused: '#52525b',
};

// ─── Main node card ────────────────────────────────────────────────────────────
const CONTAINER_STEP = 10; // mirrors ROLE_ZONE step for compute types
const POOL_HINT_NODE_TYPES: HardwareType[] = [
  'server',
  'server_v2',
  'vps',
  'pc',
  'minipc',
  'sbc',
  'nas',
];

/**
 * Below this zoom a card is drawn as its frame and name only: its details
 * cannot be read, and on a canvas of a thousand devices the full cards are
 * most of what the browser has to lay out and paint.
 */
export const FAR_ZOOM = 0.45;
/** A build with more cards than this opens with every card drawn far until it is shown whole. */
export const FAR_START_CARDS = 150;
/** How far outside the screen, in screen pixels, a card is still drawn in full. */
const NEAR_MARGIN = 300;

/**
 * Whether a card is drawn far: zoomed out, or off the screen. A card that was
 * never measured is drawn in full, except in a large build, where it starts
 * far at its estimated size and is fitted into view first.
 */
function drawnFar(state: ReactFlowState, id: string): boolean {
  const node = state.nodeLookup.get(id);
  const width = node?.measured?.width;
  const height = node?.measured?.height;
  if (!node || !width || !height) return state.nodeLookup.size > FAR_START_CARDS;
  const [tx, ty, zoom] = state.transform;
  if (zoom < FAR_ZOOM) return true;
  // No size for the canvas yet (tests, a hidden tab): nothing is off screen.
  if (!state.width || !state.height) return false;
  const left = node.internals.positionAbsolute.x * zoom + tx;
  const top = node.internals.positionAbsolute.y * zoom + ty;
  return (
    left + width * zoom < -NEAR_MARGIN ||
    top + height * zoom < -NEAR_MARGIN ||
    left > state.width + NEAR_MARGIN ||
    top > state.height + NEAR_MARGIN
  );
}

export const HardwareNode = memo(({ id, data, selected, parentId }: NodeProps) => {
  const far = useStore(useCallback((state: ReactFlowState) => drawnFar(state, id), [id]));
  // A far card keeps the size React Flow measured, so its handles, and the
  // cables on them, stay where they are.
  const measuredWidth = useStore(
    useCallback((state: ReactFlowState) => state.nodeLookup.get(id)?.measured?.width, [id]),
  );
  const measuredHeight = useStore(
    useCallback((state: ReactFlowState) => state.nodeLookup.get(id)?.measured?.height, [id]),
  );
  const [collapsed, setCollapsed] = useState(false);
  const nodeData = data as unknown as HardwareNodeData;
  const details = nodeData.details ?? {};
  const availableTags = useBuilderStore(state => state.tags ?? []);
  const nodeTags = availableTags.filter(tag => (details.tags ?? []).includes(tag.id));
  // The name as it was typed.
  const displayLabel = nodeData.label;
  const cfg = TYPE_CONFIG[nodeData.type] ?? FALLBACK_CONFIG;
  // A generic device shows the sign of its kind.
  const Icon = nodeData.type === 'device' ? deviceCategoryOf(details).icon : cfg.icon;
  const lineDown = details.uplink_down_mbps;
  const lineUp = details.uplink_up_mbps;
  const vms = nodeData.vms ?? [];
  const components = nodeData.internal_components ?? [];
  const hasVMs = vms.length > 0;
  const hasComponents = components.length > 0;
  const isCompute = isComputeNode(nodeData.type);
  const isLegacyServer = nodeData.type === 'server';
  const isNewServer = nodeData.type === 'server_v2';
  const natEnabled = !!details.nat_enabled;
  const firewallEnabled = nodeData.type === 'firewall' || !!details.firewall_enabled;
  const routingEnabled = !!details.routing_enabled;
  const networkZone = details.network_zone;
  const interfaces = Array.isArray(details.interfaces) ? details.interfaces : [];
  const wanInterface = interfaces.find(iface => iface?.role === 'wan');
  const lanInterface = interfaces.find(iface => iface?.role === 'lan');
  const wanIP = details.wan_ip || wanInterface?.ip || nodeData.ip;
  const lanGatewayIP = details.lan_gateway_ip || lanInterface?.ip;
  const lanSubnet = details.lan_subnet || lanInterface?.subnet;
  const isDualHomedGateway = !!(natEnabled || routingEnabled) && !!lanGatewayIP;
  // A router has no address mode: its address is the gateway of its network.
  const addressLabel =
    isNetworkNode(nodeData.type) && nodeData.type !== 'router'
      ? addressModeLabel(addressModeOf(details))
      : null;

  // While a proposal is reviewed the node shows the state of the build as proposed.
  const validationIssues = useBuilderStore(
    s => s.proposalPreview?.validationIssues ?? s.validationIssues,
  );
  const nodeIssues = validationIssues.filter(issue => issue.node_id === id);
  const hasIpError = nodeIssues.some(issue => issue.type === 'error');
  const hasIpWarning = nodeIssues.some(issue => issue.type === 'warning');

  // React flow handles dynamically
  const updateNodeInternals = useBatchedNodeInternals();
  const numPorts = nodeHasDynamicPorts(nodeData.type)
    ? Math.max(1, getNodePortCount(nodeData.type, nodeData.details?.ports))
    : 1;
  const networkPorts = hasNetworkPorts(nodeData.type);
  const isSource = isPowerSource(nodeData.type);
  const powerInputs = powerInputCount(nodeData.type, nodeData.details);
  const powerOutputs = powerOutputCount(nodeData.type, nodeData.details);
  // Simple mode draws no power handles; the cables on them are hidden too.
  const simpleMode = nodeData.simpleMode === true;
  const drawnPowerInputs = simpleMode ? 0 : powerInputs;
  const drawnPowerOutputs = simpleMode ? 0 : powerOutputs;
  const powerLoad = isSource ? details.power_load : undefined;
  const poeBudget = Number(details.poe_budget_w) || 0;
  const poeLoad = poeBudget > 0 ? details.poe_load : undefined;
  const upsRuntime = nodeData.type === 'ups' ? powerLoad?.runtime_min : null;
  const powerOverloaded =
    !!powerLoad && powerLoad.capacity_w !== null && powerLoad.load_w > powerLoad.capacity_w;

  // Router and firewall ports take the colour of their role, switch ports the
  // colour of their untagged VLAN.
  const hasPortSettings =
    nodeData.type === 'router' || nodeData.type === 'firewall' || nodeData.type === 'switch';
  const portConfig = hasPortSettings ? readPortConfig(details) : {};
  const vlanColors =
    nodeData.type === 'switch'
      ? new Map(readVlans(details).map(vlan => [vlan.id, vlan.color]))
      : undefined;
  // The downlink ports that supply PoE: every one not set to off (a port without a setting supplies 802.3at).
  let poePorts = 0;
  if (poeBudget > 0) {
    for (let port = 0; port < numPorts; port++) if (portConfig[`eth${port}`]?.poe !== 'off') poePorts++;
  }
  const secondary = secondaryHandles(nodeData.type, details);
  const secondaryKey = secondary.join();
  const portStyle = (handle: string): React.CSSProperties | undefined => {
    const settings = portConfig[handle];
    if (!settings) return undefined;
    const color = vlanColors
      ? settings.untagged_vlan !== undefined
        ? vlanColors.get(settings.untagged_vlan)
        : undefined
      : ROLE_COLORS[settings.role ?? defaultRole(handle)];
    return color ? ({ '--node-accent': color } as React.CSSProperties) : undefined;
  };
  const portTitle = (handle: string) => {
    const settings = portConfig[handle];
    if (!settings) return handle;
    const parts = [handle];
    if (!vlanColors) parts.push((settings.role ?? defaultRole(handle)).toUpperCase());
    if (settings.address) parts.push(settings.address);
    if (settings.untagged_vlan !== undefined) parts.push(`VLAN ${settings.untagged_vlan}`);
    if (settings.tagged_vlans?.length) parts.push(`tagged ${settings.tagged_vlans.join(', ')}`);
    if (settings.comment) parts.push(settings.comment);
    return parts.join(' · ');
  };

  // A router's services run on what the router has: only compute hosts carry a load.
  const {
    usedCpu,
    usedRamMb: usedRam,
    totalCpu,
    totalRamMb: totalRamMB,
    usedStorageGb,
    totalStorageGb,
    cpuWarning,
    ramWarning,
    storageWarning,
  } = getHostLoad(nodeData.details, isCompute ? vms : [], components);
  const hasResourceWarning = cpuWarning || ramWarning || storageWarning;

  const cpuUsageRatio = totalCpu > 0 ? usedCpu / totalCpu : 0;
  const ramUsageRatio = totalRamMB > 0 ? usedRam / totalRamMB : 0;
  const storageUsageRatio = totalStorageGb > 0 ? usedStorageGb / totalStorageGb : 0;
  const maxResourceUsage = Math.max(cpuUsageRatio, ramUsageRatio);

  const hasWarning = hasResourceWarning || maxResourceUsage >= 0.8 || hasIpError || hasIpWarning;

  // The light says the state by its colour and stands still: a light that
  // pulses on every loaded host keeps the whole canvas drawing (pitfall 41).
  let lightColor = 'bg-green-500';

  if (nodeData.status === 'offline') {
    lightColor = 'bg-gray-500';
  } else if (maxResourceUsage >= 1 || hasResourceWarning || hasIpError) {
    lightColor = 'bg-red-500';
  } else if (maxResourceUsage >= 0.8 || hasIpWarning || nodeData.status === 'warning') {
    lightColor = 'bg-orange-500';
  } else if (maxResourceUsage >= 0.6) {
    lightColor = 'bg-yellow-500';
  }

  let tooltipLabel = '';
  if (hasResourceWarning || maxResourceUsage >= 0.8) {
    tooltipLabel += `${hasResourceWarning ? 'Resource limit exceeded!' : 'High resource usage'}\nCPU: ${usedCpu}/${totalCpu}\nRAM: ${Math.round(usedRam / 1024)}GB/${Math.round(totalRamMB / 1024)}GB\n`;
    if (totalStorageGb > 0) tooltipLabel += `Disk: ${usedStorageGb}/${totalStorageGb} GB\n`;
  }
  if (nodeIssues.length > 0) {
    tooltipLabel += nodeIssues.map(issue => `${issue.type.toUpperCase()}: ${issue.message}`).join('\n');
  }

  // Count edges connected to this node so updateNodeInternals re-fires when
  // a new connection is made (otherwise new edges render at center-bottom).
  const connectedEdgeCount = useBuilderStore(s => connectionCount(s.proposalPreview?.edges ?? s.edges, id));
  // The line row shows while this node is the WAN device and its line has a speed.
  const isLine = nodeData.isLine === true && Boolean(lineDown || lineUp);

  // Double-rAF defers the call past ReactFlow's own internal render cycle.
  // useLayoutEffect fires before ReactFlow re-processes its node graph, so it
  // reads stale handle positions on the first change. By waiting two frames
  // we guarantee ReactFlow has settled and getBoundingClientRect is correct.
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => updateNodeInternals(id));
    });
    return () => cancelAnimationFrame(frame);
  }, [
    id,
    numPorts,
    secondaryKey,
    drawnPowerInputs,
    drawnPowerOutputs,
    connectedEdgeCount,
    updateNodeInternals,
    hasVMs,
    hasComponents,
    hasWarning,
    collapsed,
  ]);

  // Container pool range hint
  const poolBaseIP = isDualHomedGateway && lanGatewayIP ? lanGatewayIP : nodeData.ip;
  const containerRangeHint =
    isCompute && poolBaseIP && POOL_HINT_NODE_TYPES.includes(nodeData.type)
      ? (() => {
          const parts = poolBaseIP.split('.');
          const last = parseInt(parts[3] ?? '0', 10);
          const prefix = parts.slice(0, 3).join('.');
          return `${prefix}.${last + 1}-${last + CONTAINER_STEP - 1}`;
        })()
      : null;

  // A pool with no addresses in it has nothing to show.
  const dhcpPool = nodeData.details?.dhcp_pool;
  const dhcpPoolLabel =
    dhcpPool?.start && dhcpPool.end
      ? `.${dhcpPool.start.split('.').pop()}-.${dhcpPool.end.split('.').pop()}`
      : '';
  // In a rack a device takes the units it is mounted in, so it never covers the next one.
  const rackUnits = parentId ? rackUnitsOf({ type: nodeData.type, details }) : 0;

  // Calculate dynamic width for high-port-count switches/routers/etc
  const dynamicMinWidth =
    (nodeHasDynamicPorts(nodeData.type) ? numPorts * 16 : 0) + (isSource ? powerOutputs * 16 : 0);
  const shouldShowBody =
    isCompute ||
    nodeData.details?.model ||
    !isNetworkNode(nodeData.type) ||
    hasComponents ||
    hasVMs ||
    nodeData.details?.cpu ||
    nodeData.details?.ram ||
    nodeData.details?.storage ||
    nodeData.details?.notes ||
    Number(nodeData.details?.poe_budget_w) > 0 ||
    nodeData.details?.poe_powered === true ||
    isLine ||
    (isNetworkNode(nodeData.type) && (!!nodeData.ip || !!addressLabel));

  const hasSpecs = !!(
    nodeData.details?.cpu ||
    nodeData.details?.ram ||
    nodeData.details?.storage ||
    nodeData.details?.ports
  );
  const showResourceBars = isCompute && hasVMs && (totalCpu > 0 || totalRamMB > 0 || totalStorageGb > 0);
  const cpuPercent = clampPercent(cpuUsageRatio);
  const ramPercent = clampPercent(ramUsageRatio);

  const handles = (
    <>
      {networkPorts && (
        <>
          {/* Target Port (Top, for incoming cables); the Internet has none */}
          {nodeData.type !== 'internet' && (
            <Handle
              type="target"
              position={Position.Top}
              id="target-0"
              style={portStyle('target-0')}
              className="node-flow-handle node-flow-handle-target bg-muted-foreground! w-3 h-1.5 border! border-background! rounded-sm! hover:scale-125 transition-all"
              title={portTitle('target-0')}
            />
          )}
          {/* A host's extra NICs and management port, on top beside the uplink */}
          {secondary.map(handle => (
            <Handle
              key={handle}
              type="target"
              position={Position.Top}
              id={handle}
              style={{ left: `${topHandleLeft(handle)}%`, ...portStyle(handle) }}
              className={`node-flow-handle node-flow-handle-target${handle === 'bmc' ? ' node-flow-handle-bmc' : ''} bg-muted-foreground! w-3 h-1.5 border! border-background! rounded-sm! hover:scale-125 transition-all`}
              title={handle === 'bmc' ? 'BMC (management)' : interfaceName(handle)}
            />
          ))}
  
          {/* Source Ports (Bottom, for outgoing cables) */}
          {nodeHasDynamicPorts(nodeData.type) ? (
            (() => {
              const portSpacing = 100 / (numPorts + 1);
              return Array.from({ length: numPorts }).map((_, i) => (
                <Handle
                  key={`port-eth${i}`}
                  id={`eth${i}`}
                  type="source"
                  position={Position.Bottom}
                  style={{ left: `${portSpacing * (i + 1)}%`, ...portStyle(`eth${i}`) }}
                  className="node-flow-handle bg-muted-foreground! size-2 border! border-background! rounded-sm! hover:scale-125 transition-all"
                  title={portTitle(`eth${i}`)}
                />
              ));
            })()
          ) : (
            // 1 Port for all other components (servers, PCs, HBA, GPU)
            <Handle
              id="eth0"
              type="source"
              position={Position.Bottom}
              style={portStyle('eth0')}
              className="node-flow-handle bg-muted-foreground! size-3 border-2! border-background! rounded-sm! hover:scale-125 transition-all"
              title={portTitle('eth0')}
            />
          )}
        </>
      )}
  
      {/* Power inputs (Top), one per power supply */}
      {Array.from({ length: drawnPowerInputs }).map((_, i) => (
        <Handle
          key={`pwr-in-${i}`}
          id={`${POWER_IN_PREFIX}${i}`}
          type="target"
          position={Position.Top}
          style={
            {
              left: `${powerInputLeft(i, powerInputs, networkPorts)}%`,
              '--node-accent': POWER_COLOR,
            } as React.CSSProperties
          }
          className="node-flow-handle node-power-handle"
          title={`PSU ${i + 1}`}
        />
      ))}
  
      {/* Sockets (Bottom) of a UPS, PDU or power outlet */}
      {Array.from({ length: drawnPowerOutputs }).map((_, i) => (
        <Handle
          key={`pwr-out-${i}`}
          id={`${POWER_OUT_PREFIX}${i}`}
          type="source"
          position={Position.Bottom}
          style={
            {
              left: `${powerOutputLeft(i, powerOutputs)}%`,
              '--node-accent': POWER_COLOR,
            } as React.CSSProperties
          }
          className="node-flow-handle node-power-handle"
          title={`Socket ${i + 1}`}
        />
      ))}
    </>
  );

  if (far) {
    const size =
      measuredWidth && measuredHeight
        ? { width: measuredWidth, height: measuredHeight }
        : estimateNodeSize({
            id,
            name: nodeData.label,
            type: nodeData.type,
            ip: nodeData.ip,
            details,
            vms,
            internal_components: components,
          } as HardwareNodeType);
    return (
      <div
        className="hardware-node-shell hardware-node-far relative"
        style={{ '--node-accent': cfg.color, width: size.width, height: size.height } as React.CSSProperties}
      >
        <div
          className={cn(
            'hardware-node-far-card',
            hasResourceWarning || hasIpError
              ? 'border-destructive'
              : maxResourceUsage >= 0.8 || hasIpWarning
                ? 'border-orange-500'
                : '',
            selected ? 'hardware-node-far-selected' : '',
          )}
        >
          <div className="node-accent-rail" />
          <span className="hardware-node-far-label">{displayLabel}</span>
        </div>
        {handles}
      </div>
    );
  }

  return (
    <div
      className="hardware-node-shell relative group"
      style={{ '--node-accent': cfg.color } as React.CSSProperties}
    >
      {/* Animated ring on selection - uses device accent color */}
      {selected && (
        <div
          className="absolute -inset-1 -z-10 rounded-xl pointer-events-none node-selected-ring"
          style={{ '--node-accent': cfg.color } as React.CSSProperties}
        />
      )}

      <Card
        className={cn(
          'hardware-node-card transition-[border-color,box-shadow,background-color,transform,opacity] duration-200 ease-out overflow-hidden',
          !collapsed && (hasVMs || hasComponents) ? 'w-[15.25rem]' : 'w-[13.75rem]',
          hasResourceWarning || hasIpError
            ? 'hardware-node-danger border-destructive'
            : maxResourceUsage >= 0.8 || hasIpWarning
              ? 'hardware-node-warning border-orange-500'
              : '',
          rackUnits > 0 ? 'hardware-node-racked' : '',
          selected ? 'scale-[1.015]' : '',
          natEnabled ? 'hardware-node-nat' : '',
          firewallEnabled ? 'hardware-node-firewall' : '',
          nodeData.type === 'vps' ? 'hardware-node-cloud' : '',
        )}
        style={
          {
            '--node-accent': cfg.color,
            ...(dynamicMinWidth > 192 ? { minWidth: `${dynamicMinWidth}px` } : {}),
            ...(rackUnits > 0 ? { maxHeight: rackUnits * RACK_U_HEIGHT_PX - RACK_DEVICE_GAP_PX } : {}),
          } as React.CSSProperties
        }
      >
        <div className="node-accent-rail" />

        {/* Header */}
        <div
          className={cn(
            'node-header px-3 py-2.5 flex items-center gap-2.5 border-b border-border/70',
            hasResourceWarning || hasIpError ? 'node-header-danger' : '',
            maxResourceUsage >= 0.8 || hasIpWarning ? 'node-header-warning' : '',
          )}
        >
          <div className="node-icon-plate">
            <BrandIcon
              icon={details.icon}
              className="size-4 shrink-0"
              fallback={<Icon className={cn('size-4 shrink-0', cfg.iconColor)} />}
            />
          </div>
          <div className="min-w-0 flex-1">
            <span
              className="font-semibold text-sm line-clamp-2 break-words leading-tight"
              title={displayLabel}
            >
              {displayLabel}
            </span>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 pt-0.5">
              <span className="node-type-pill">{TYPE_LABEL[nodeData.type] ?? nodeData.type}</span>
              {isLegacyServer && <span className="node-legacy-pill">Legacy</span>}
              {details.inventory_item_id && (
                <span
                  className="node-owned-pill"
                  title={
                    details.inventory_label
                      ? `From the inventory: ${details.inventory_label}`
                      : 'A machine from the inventory'
                  }
                >
                  Owned
                </span>
              )}
              {nodeHasDynamicPorts(nodeData.type) && (
                <span className="node-port-count">{numPorts} ports</span>
              )}
            </div>
          </div>

          {hasWarning && (
            <div title={tooltipLabel.trim()}>
              <AlertTriangle
                className={cn(
                  'size-3.5 shrink-0 cursor-help',
                  hasResourceWarning || hasIpError ? 'text-destructive' : 'text-orange-500',
                )}
              />
            </div>
          )}

          <span
            className={cn('inline-flex shrink-0 rounded-full size-2.5 node-status-led', lightColor)}
            title={nodeData.status ?? 'online'}
          />
          <button
            type="button"
            className="nodrag nopan inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${displayLabel}`}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand node' : 'Collapse node'}
            onClick={event => {
              event.stopPropagation();
              setCollapsed(value => !value);
            }}
          >
            <ChevronDown className={cn('size-4 transition-transform', collapsed ? '-rotate-90' : '')} />
          </button>
        </div>

        {nodeTags.length > 0 && (
          <div className="flex flex-wrap gap-1 border-b border-border/70 px-3 py-2">
            {nodeTags.map((tag: BuilderTag) => (
              <span
                key={tag.id}
                className="rounded-full px-2 py-0.5 text-[9px] font-medium leading-tight text-white"
                style={{ backgroundColor: tag.color }}
              >
                {tag.name}
              </span>
            ))}
          </div>
        )}

        {/* Body */}
        {!collapsed && shouldShowBody && (
          <div className="node-body p-3 space-y-2.5">
            {/* Model subtitle */}
            {nodeData.details?.model && (
              <p className="node-model text-[10px] text-muted-foreground/80 truncate -mt-0.5">
                {nodeData.details.model}
              </p>
            )}

            {nodeData.details?.notes?.trim() && (
              <p className="whitespace-pre-wrap break-words text-[10px] leading-snug text-muted-foreground">
                {nodeData.details.notes}
              </p>
            )}

            {nodeData.type === 'lan_table' && (
              <div className="node-telemetry-grid">
                <div className="node-telemetry-cell">
                  <span className="node-telemetry-label">Seats:</span>
                  <span className="node-telemetry-value font-mono text-foreground">
                    {tableSeats(nodeData.details)}
                  </span>
                </div>
                <div className="node-telemetry-cell">
                  <span className="node-telemetry-label">Switch:</span>
                  <span className="node-telemetry-value font-mono truncate">
                    {tableSwitchPorts(nodeData.details)}-port{' '}
                    {nodeData.details?.switch_speed || '1 GbE'}
                  </span>
                </div>
                <div className="node-telemetry-cell">
                  <span className="node-telemetry-label">IP:</span>
                  <span className="node-telemetry-value italic text-muted-foreground">DHCP</span>
                </div>
              </div>
            )}

            {isSource && (
              <div className="node-telemetry-grid">
                <div className="node-telemetry-cell">
                  <span className="node-telemetry-label">Load:</span>
                  <span
                    className={cn(
                      'node-telemetry-value font-mono',
                      powerOverloaded ? 'text-destructive' : 'text-foreground',
                    )}
                  >
                    {powerLoad
                      ? powerLoad.capacity_w !== null
                        ? `${powerLoad.load_w}/${powerLoad.capacity_w} W`
                        : `${powerLoad.load_w} W`
                      : '—'}
                  </span>
                </div>
                <div className="node-telemetry-cell">
                  <span className="node-telemetry-label">Sockets:</span>
                  <span className="node-telemetry-value font-mono text-foreground">
                    {powerLoad ? `${powerLoad.sockets_used}/${powerLoad.sockets}` : `—/${powerOutputs}`}
                  </span>
                </div>
              </div>
            )}

            {(poeBudget > 0 || upsRuntime != null || details.poe_powered === true) && (
              <div className="node-telemetry-grid">
                {poeBudget > 0 && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">PoE:</span>
                    <span
                      className={cn(
                        'node-telemetry-value font-mono',
                        poeLoad && poeLoad.load_w > poeBudget ? 'text-destructive' : 'text-foreground',
                      )}
                    >
                      {`${poeLoad ? poeLoad.load_w : '—'}/${poeBudget} W`}
                    </span>
                  </div>
                )}
                {poeBudget > 0 && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">PoE ports:</span>
                    <span className="node-telemetry-value font-mono text-foreground">
                      {poePorts} of {numPorts}
                    </span>
                  </div>
                )}
                {upsRuntime != null && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">Runtime:</span>
                    <span className="node-telemetry-value font-mono text-foreground">~{upsRuntime} min</span>
                  </div>
                )}
                {details.poe_powered === true && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">Power:</span>
                    <span className="node-telemetry-value text-foreground">PoE</span>
                  </div>
                )}
              </div>
            )}

            {isLine && (
              <div className="node-telemetry-grid">
                <div className="node-telemetry-cell">
                  <span className="node-telemetry-label">Line:</span>
                  <span className="node-telemetry-value font-mono text-foreground">
                    {lineDown || '?'}/{lineUp || '?'} Mbps
                  </span>
                </div>
              </div>
            )}

            {((isNetworkNode(nodeData.type) && nodeData.type !== 'internet') || containerRangeHint) && (
              <div className="node-telemetry-grid">
                {isNetworkNode(nodeData.type) && nodeData.type !== 'internet' && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">
                      {isDualHomedGateway ? 'WAN:' : 'IP:'}
                    </span>
                    <span
                      className={cn(
                        'node-telemetry-value font-mono',
                        addressLabel
                          ? 'text-muted-foreground'
                          : wanIP
                            ? 'text-foreground'
                            : 'italic opacity-45 text-muted-foreground',
                      )}
                    >
                      {addressLabel ?? (wanIP || 'unassigned')}
                    </span>
                  </div>
                )}

                {isNetworkNode(nodeData.type) && nodeData.details?.ipv6 && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">IPv6:</span>
                    <span className="node-telemetry-value font-mono text-foreground" title={nodeData.details.ipv6}>
                      {nodeData.details.ipv6}
                    </span>
                  </div>
                )}

                {isDualHomedGateway && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">LAN GW:</span>
                    <span className="node-telemetry-value font-mono text-foreground truncate">
                      {lanGatewayIP}
                    </span>
                  </div>
                )}

                {isDualHomedGateway && lanSubnet && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label">LAN:</span>
                    <span className="node-telemetry-value font-mono text-foreground truncate">
                      {lanSubnet}
                    </span>
                  </div>
                )}

                {containerRangeHint && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label flex items-center gap-1">
                      <Container className="size-2.5" /> Pool:
                    </span>
                    <span className="node-telemetry-value font-mono text-foreground truncate">
                      {containerRangeHint}
                    </span>
                  </div>
                )}

                {dhcpPoolLabel && dhcpPool && (
                  <div
                    className="node-telemetry-cell"
                    title={`${plural(dhcpPool.size, 'address', 'addresses')}, ${dhcpPool.clients} expected`}
                  >
                    <span className="node-telemetry-label">DHCP:</span>
                    <span className="node-telemetry-value font-mono text-foreground truncate">
                      {dhcpPoolLabel}
                    </span>
                  </div>
                )}
                {(natEnabled || firewallEnabled || routingEnabled || networkZone) && (
                  <div className="node-telemetry-cell node-net-role-cell">
                    <span className="node-telemetry-label flex items-center gap-1">
                      <Network className="size-2.5" /> Role:
                    </span>
                    <span className="node-telemetry-value node-role-list">
                      {networkZone && <span>{String(networkZone).toUpperCase()}</span>}
                      {natEnabled && <span>NAT</span>}
                      {firewallEnabled && <span>FW</span>}
                      {routingEnabled && <span>ROUTE</span>}
                    </span>
                  </div>
                )}
                {nodeData.type === 'vps' && (details.public_ip || details.provider) && (
                  <div className="node-telemetry-cell">
                    <span className="node-telemetry-label flex items-center gap-1">
                      <Cloud className="size-2.5" /> Cloud:
                    </span>
                    <span className="node-telemetry-value font-mono text-foreground truncate">
                      {details.public_ip ||
                        `${details.provider ?? 'cloud'} ${details.region ?? ''}`.trim()}
                    </span>
                  </div>
                )}
              </div>
            )}

            {isNewServer && (
              <div className="node-capability-strip">
                {details.hypervisor_enabled && <span>Hypervisor</span>}
                {details.app_host_enabled && <span>Apps</span>}
                {details.storage_enabled && <span>Storage</span>}
                {routingEnabled && <span>Router</span>}
                {natEnabled && <span>NAT</span>}
                {firewallEnabled && <span>Firewall</span>}
              </div>
            )}

            {/* Spec chips */}
            {hasSpecs && (
              <div className="node-spec-grid">
                {details.cpu && (
                  <span className="node-spec-chip" title={`${details.cpu} Cores`}>
                    <Cpu className="size-2.5" />
                    {details.cpu} Core{Number(details.cpu) !== 1 ? 's' : ''}
                  </span>
                )}
                {details.ram && (
                  <span className="node-spec-chip" title={`${details.ram} GB RAM`}>
                    <Layers className="size-2.5" />
                    {formatCapacity(details.ram)} {nodeData.type === 'gpu' ? 'VRAM' : 'RAM'}
                  </span>
                )}
                {details.storage && (
                  <span className="node-spec-chip" title={`${details.storage} GB Storage`}>
                    <HardDrive className="size-2.5" />
                    {formatCapacity(details.storage)} Disk
                  </span>
                )}
                {details.ports && (
                  <span className="node-spec-chip" title={`${details.ports} ports`}>
                    <Plug className="size-2.5" />
                    {details.ports} Ports
                  </span>
                )}
              </div>
            )}

            {showResourceBars && (
              <div className="node-resource-panel">
                {totalCpu > 0 && (
                  <div className="node-resource-row">
                    <div className="flex items-center justify-between">
                      <span>CPU</span>
                      <span className={cpuWarning ? 'text-destructive' : ''}>
                        {usedCpu}/{totalCpu} - {formatPercent(cpuUsageRatio)}
                      </span>
                    </div>
                    <div className="node-resource-track">
                      <div
                        className={cn('node-resource-bar', cpuWarning ? 'node-resource-over' : '')}
                        style={{ width: `${cpuPercent}%` }}
                      />
                    </div>
                  </div>
                )}
                {totalRamMB > 0 && (
                  <div className="node-resource-row">
                    <div className="flex items-center justify-between">
                      <span>RAM</span>
                      <span className={ramWarning ? 'text-destructive' : ''}>
                        {Math.round(usedRam / 1024)}GB/{Math.round(totalRamMB / 1024)}GB -{' '}
                        {formatPercent(ramUsageRatio)}
                      </span>
                    </div>
                    <div className="node-resource-track">
                      <div
                        className={cn('node-resource-bar', ramWarning ? 'node-resource-over' : '')}
                        style={{ width: `${ramPercent}%` }}
                      />
                    </div>
                  </div>
                )}
                {totalStorageGb > 0 && (
                  <div className="node-resource-row">
                    <div className="flex items-center justify-between">
                      <span>Disk</span>
                      <span className={storageWarning ? 'text-destructive' : ''}>
                        {usedStorageGb}/{totalStorageGb} GB - {formatPercent(storageUsageRatio)}
                      </span>
                    </div>
                    <div className="node-resource-track">
                      <div
                        className={cn('node-resource-bar', storageWarning ? 'node-resource-over' : '')}
                        style={{ width: `${clampPercent(storageUsageRatio)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {hasComponents && (
              <div className="node-section space-y-1.5 pt-2 border-t border-border/70">
                <p className="node-section-title">Components</p>
                <div className="space-y-1">
                  {components.map(comp => (
                    <ComponentChip key={comp.id} component={comp} />
                  ))}
                </div>
              </div>
            )}

            {isCompute && nodeData.onOpenVirtualNetwork && (
              <button
                type="button"
                className="nodrag nopan flex w-full items-center gap-2 rounded-md border border-border px-2 py-2 text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary"
                aria-label={`Open virtual network for ${nodeData.label}`}
                onClick={event => {
                  event.stopPropagation();
                  nodeData.onOpenVirtualNetwork?.();
                }}
              >
                <Network className="h-4 w-4" />
                <span>Virtual network</span>
              </button>
            )}
            {/* The guests, counted by kind once */}
            {hasVMs && (
              <div className="node-section space-y-1.5 pt-2 border-t border-border/70">
                <p className="node-section-title">{guestSummary(vms, nodeData.type)}</p>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {vms.map(vm => (
                    <VmChip key={vm.id} vm={vm} />
                  ))}
                </div>
              </div>
            )}

            {/* Empty compute hint */}
            {isCompute && !hasVMs && !hasComponents && (
              <p className="node-empty-hint text-[9px] text-muted-foreground italic text-center py-1">
                Drop components here
              </p>
            )}
          </div>
        )}
      </Card>

      {handles}
    </div>
  );
  // React Flow also hands a node its position and whether it is being dragged.
  // The card shows neither, so a card that is only moved is not rendered again.
}, (previous, next) =>
  previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);

HardwareNode.displayName = 'HardwareNode';
