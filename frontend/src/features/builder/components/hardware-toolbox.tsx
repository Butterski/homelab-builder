import React, { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import {
  HardDrive,
  Router,
  CircuitBoard,
  Plug,
  PlugZap,
  Layers,
  Package,
  Search,
  Server,
  ChevronDown,
  ExternalLink,
  Book,
  Heart,
  Monitor,
  Cpu,
  Wifi,
  Battery,
  LayoutGrid,
  AppWindow,
  Zap,
  Printer,
  Globe,
  BoxSelect,
  Shield,
  Cloud,
  Plus,
  Trash2,
  Tag as TagIcon,
  Gamepad2,
  Armchair,
  CircleDot,
  Earth,
} from 'lucide-react';
import { DEVICE_CATEGORIES } from '../lib/device-categories';
import { RACK_ITEM_KINDS, type RackItemKind } from '../lib/rack/geometry';
import { RACK_ITEM_DRAG, noteLibraryDrag } from '../lib/rack/library-drag';
import type { BuilderTag, HardwareNode, HardwareSpec, HardwareType } from '../../../types';
import { Card } from '../../../components/ui/card';
import { canNodeHostVMs } from '../../../lib/hardware-config';
import { useUserSelections } from '../../catalog/api/use-services';
import { useHardwareFavorites } from '../../catalog/api/use-hardware';
import { useHardwareBlueprints } from '../../catalog/api/use-hardware-blueprints';
import { useBuilderStore } from '../store/builder-store';
import { useLibraryPanel } from '../store/library-panel';
import { useShallow } from 'zustand/react/shallow';
import { Github } from '../../../components/icons/github';
import { PowerUsagePanel } from './power-usage-panel';
import { HardwareBlueprintCreator } from '../../catalog/components/hardware-blueprint-creator';
import { hardwareBlueprintToDragData, hardwareComponentToDragData } from '../lib/catalog-mapper';
import { newToolNode, VALID_HARDWARE_TYPES } from '../lib/toolbox-nodes';
import { newTableDetails } from '../../gaming/lib/table';
import { InventoryPanel } from '../../inventory/components/inventory-panel';
import { IntegrationsPanel } from '../../integrations/components/integrations-panel';
import { randomUUID } from '../../../lib/uuid';
import { HEADER_BOTTOM_VAR, useHeaderBottomPx } from '../hooks/use-header-bottom';
import { libraryPlace } from '../lib/library-place';

// ─── Basic component types ─────────────────────────────────────────────────────
const HARDWARE_TOOLS: {
  type: HardwareType;
  label: string;
  icon: React.ElementType;
  color: string;
}[] = [
  { type: 'router', label: 'Router', icon: Router, color: 'text-purple-500' },
  { type: 'switch', label: 'Switch', icon: CircuitBoard, color: 'text-blue-500' },
  { type: 'server_v2', label: 'Server', icon: Server, color: 'text-orange-500' },
  { type: 'firewall', label: 'Firewall', icon: Shield, color: 'text-red-500' },
  { type: 'vps', label: 'VPS', icon: Cloud, color: 'text-sky-500' },
  { type: 'pc', label: 'PC', icon: Monitor, color: 'text-cyan-500' },
  { type: 'minipc', label: 'Mini PC', icon: Monitor, color: 'text-sky-500' },
  { type: 'sbc', label: 'SBC', icon: Cpu, color: 'text-green-500' },
  { type: 'nas', label: 'NAS', icon: HardDrive, color: 'text-emerald-500' },
  { type: 'disk', label: 'Disk', icon: HardDrive, color: 'text-gray-400' },
  { type: 'access_point', label: 'AP', icon: Wifi, color: 'text-yellow-500' },
  { type: 'gpu', label: 'GPU', icon: Layers, color: 'text-pink-500' },
  { type: 'cpu', label: 'CPU', icon: Cpu, color: 'text-amber-500' },
  { type: 'pcie', label: 'PCIe', icon: CircuitBoard, color: 'text-violet-500' },
  { type: 'hba', label: 'HBA', icon: Plug, color: 'text-indigo-500' },
  { type: 'ups', label: 'UPS', icon: Battery, color: 'text-lime-500' },
  { type: 'pdu', label: 'PDU', icon: Plug, color: 'text-rose-500' },
  { type: 'power_outlet', label: 'Outlet', icon: PlugZap, color: 'text-red-500' },
  { type: 'iot', label: 'IoT', icon: Printer, color: 'text-yellow-600' },
  { type: 'modem', label: 'Modem', icon: Globe, color: 'text-blue-600' },
  { type: 'rack', label: 'Rack', icon: BoxSelect, color: 'text-violet-500' },
  { type: 'console', label: 'Console', icon: Gamepad2, color: 'text-fuchsia-500' },
  { type: 'lan_table', label: 'LAN Table', icon: Armchair, color: 'text-amber-500' },
  { type: 'device', label: 'Device', icon: CircleDot, color: 'text-teal-500' },
  { type: 'internet', label: 'Internet', icon: Earth, color: 'text-sky-500' },
];

type PresetItem = {
  label: string;
  type: HardwareType;
  icon: React.ElementType;
  sub: string;
  data: object;
  /** Set on an accessory: it goes into the units of a rack, it is no device. */
  rackItem?: { kind: RackItemKind; ports?: number };
};

const FAVORITE_ICONS: Partial<Record<HardwareType, React.ElementType>> = {
  router: Router,
  switch: CircuitBoard,
  server: Server,
  server_v2: Server,
  firewall: Shield,
  vps: Cloud,
  pc: Monitor,
  minipc: Monitor,
  sbc: Cpu,
  nas: HardDrive,
  disk: HardDrive,
  access_point: Wifi,
  gpu: Layers,
  cpu: Cpu,
  hba: Plug,
  pcie: Plug,
  ups: Battery,
  pdu: Battery,
  power_outlet: PlugZap,
  iot: Printer,
  modem: Globe,
  rack: BoxSelect,
  console: Gamepad2,
  device: CircleDot,
};

/** The set with `key` added, or taken out when it was in it. */
function toggled(set: Set<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

// ─── Preset library ────────────────────────────────────────────────────────────
/** One generic device per kind, except the catch-alls. */
const HOME_PRESETS: PresetItem[] = DEVICE_CATEGORIES.filter(
  category => category.id !== 'other' && category.id !== 'printer',
).map(category => ({
  label: category.label,
  type: 'device',
  icon: category.icon,
  sub: `~${category.watts} W`,
  data: {
    name: category.label,
    power_draw: category.watts,
    details:
      category.id === 'camera' || category.id === 'doorbell'
        ? { category: category.id, poe_powered: true }
        : { category: category.id },
  },
}));

/** The accessories of a rack: dropped onto one, they take its units. */
const ACCESSORY_PRESETS: PresetItem[] = [
  { kind: 'patch_panel' as const, label: 'Patch panel 24', ports: 24 },
  { kind: 'patch_panel' as const, label: 'Patch panel 48', ports: 48 },
  { kind: 'blank' as const, label: 'Blanking panel' },
  { kind: 'shelf' as const, label: 'Shelf' },
  { kind: 'cable_manager' as const, label: 'Cable manager' },
  { kind: 'brush' as const, label: 'Brush panel' },
].map(({ kind, label, ports }) => ({
  label,
  type: 'rack' as HardwareType,
  icon: LayoutGrid,
  sub: `Accessory · ${RACK_ITEM_KINDS[kind].units}U · drop onto a rack`,
  data: {},
  rackItem: { kind, ...(ports ? { ports } : {}) },
}));

/** Tiles and presets simple mode leaves out of the toolbox. */
const SIMPLE_MODE_HIDDEN_TYPES: Partial<Record<HardwareType, true>> = {
  pdu: true,
  power_outlet: true,
  lan_table: true,
};

const PRESETS: { category: string; items: PresetItem[] }[] = [
  {
    category: 'Single Board Computers',
    items: [
      {
        label: 'Raspberry Pi 5 8GB',
        type: 'sbc',
        icon: Cpu,
        sub: 'BCM2712 · 8GB · ~$90',
        data: {
          name: 'Raspberry Pi 5',
          details: { model: 'Raspberry Pi 5 (8GB BCM2712)', cpu: 4, ram: 8, price_est: 90 },
        },
      },
      {
        label: 'Raspberry Pi 4 4GB',
        type: 'sbc',
        icon: Cpu,
        sub: 'BCM2711 · 4GB · ~$55',
        data: {
          name: 'Raspberry Pi 4',
          details: { model: 'Raspberry Pi 4 (4GB BCM2711)', cpu: 4, ram: 4, price_est: 55 },
        },
      },
      {
        label: 'Orange Pi 5 Plus',
        type: 'sbc',
        icon: Cpu,
        sub: 'RK3588 · 16GB · ~$110',
        data: {
          name: 'Orange Pi 5 Plus',
          details: { model: 'Orange Pi 5 Plus (RK3588)', cpu: 8, ram: 16, price_est: 110 },
        },
      },
    ],
  },
  {
    category: 'Mini PCs',
    items: [
      {
        label: 'Intel NUC 13 i7',
        type: 'minipc',
        icon: Monitor,
        sub: 'i7-1360P · 32GB · ~$650',
        data: {
          name: 'Intel NUC 13',
          details: { model: 'NUC13ANHi7 (i7-1360P)', cpu: 12, ram: 32, price_est: 650 },
        },
      },
      {
        label: 'Beelink EQ12',
        type: 'minipc',
        icon: Monitor,
        sub: 'N100 · 16GB · ~$180',
        data: {
          name: 'Beelink EQ12',
          details: { model: 'EQ12 (Intel N100)', cpu: 4, ram: 16, price_est: 180 },
        },
      },
      {
        label: 'Minisforum MS-01',
        type: 'minipc',
        icon: Monitor,
        sub: 'i9-12900H · 64GB · ~$600',
        data: {
          name: 'Minisforum MS-01',
          details: { model: 'MS-01 (i9-12900H)', cpu: 14, ram: 64, price_est: 600 },
        },
      },
      {
        label: 'Beelink SER6 Pro',
        type: 'minipc',
        icon: Monitor,
        sub: 'R7-6800H · 32GB · ~$350',
        data: {
          name: 'Beelink SER6 Pro',
          details: { model: 'SER6 Pro (Ryzen 7 6800H)', cpu: 8, ram: 32, price_est: 350 },
        },
      },
    ],
  },
  {
    category: 'Servers',
    items: [
      {
        label: 'Dell PowerEdge R720',
        type: 'server_v2',
        icon: Server,
        sub: '2× E5-2670 · 128GB · ~$300',
        data: {
          name: 'Dell R720',
          details: {
            model: 'PowerEdge R720 (2× Xeon E5-2670)',
            form_factor: '2U rack',
            cpu: 16,
            ram: 128,
            ports: 4,
            server_profile: 'hypervisor',
            hypervisor_enabled: true,
            app_host_enabled: true,
            price_est: 300,
          },
        },
      },
      {
        label: 'HP ProLiant DL380 G9',
        type: 'server_v2',
        icon: Server,
        sub: '2× E5-2680v4 · 256GB · ~$500',
        data: {
          name: 'HP DL380 G9',
          details: {
            model: 'ProLiant DL380 G9 (2× Xeon E5-2680v4)',
            form_factor: '2U rack',
            cpu: 28,
            ram: 256,
            ports: 4,
            server_profile: 'hypervisor',
            hypervisor_enabled: true,
            app_host_enabled: true,
            price_est: 500,
          },
        },
      },
      {
        label: 'Supermicro X10SL7',
        type: 'server_v2',
        icon: Server,
        sub: 'E3-1245v3 · 32GB · ~$200',
        data: {
          name: 'Supermicro X10SL7',
          details: {
            model: 'X10SL7-F (Xeon E3-1245v3)',
            cpu: 4,
            ram: 32,
            ports: 2,
            server_profile: 'storage',
            storage_enabled: true,
            app_host_enabled: true,
            price_est: 200,
          },
        },
      },
    ],
  },
  {
    category: 'Firewall / Cloud',
    items: [
      {
        label: 'OPNsense Firewall',
        type: 'firewall',
        icon: Shield,
        sub: 'NAT - DHCP - 4-port',
        data: {
          name: 'OPNsense Firewall',
          details: {
            model: 'OPNsense / pfSense appliance',
            ports: 4,
            firewall_enabled: true,
            nat_enabled: true,
            routing_enabled: true,
            dhcp_enabled: true,
            subnet_mask: '255.255.255.0',
            network_zone: 'lan',
          },
        },
      },
      {
        label: 'Hetzner VPS',
        type: 'vps',
        icon: Cloud,
        sub: 'Cloud node - public IP',
        data: {
          name: 'Cloud VPS',
          details: {
            model: 'Hetzner CX',
            cpu: 2,
            ram: 4,
            storage: 40,
            ports: 2,
            provider: 'Hetzner',
            region: 'eu-central',
            network_zone: 'cloud',
          },
        },
      },
      {
        label: 'Server Gateway',
        type: 'server_v2',
        icon: Server,
        sub: 'Server as NAT/router',
        data: {
          name: 'Gateway Server',
          details: {
            model: 'Linux gateway host',
            cpu: 8,
            ram: 32,
            storage: 512,
            ports: 4,
            server_profile: 'gateway',
            routing_enabled: true,
            nat_enabled: true,
            firewall_enabled: true,
            dhcp_enabled: true,
            subnet_mask: '255.255.255.0',
          },
        },
      },
    ],
  },
  {
    category: 'NAS / Storage',
    items: [
      {
        label: 'Synology DS923+',
        type: 'nas',
        icon: HardDrive,
        sub: 'R1600 · 4GB · ~$550',
        data: {
          name: 'Synology DS923+',
          details: { model: 'DS923+ (Ryzen R1600)', cpu: 2, ram: 4, price_est: 550 },
        },
      },
      {
        label: 'Synology DS1522+',
        type: 'nas',
        icon: HardDrive,
        sub: 'R1600 · 8GB · ~$700',
        data: {
          name: 'Synology DS1522+',
          details: { model: 'DS1522+ (Ryzen R1600)', cpu: 2, ram: 8, price_est: 700 },
        },
      },
      {
        label: 'QNAP TS-464',
        type: 'nas',
        icon: HardDrive,
        sub: 'N5105 · 8GB · ~$500',
        data: {
          name: 'QNAP TS-464',
          details: { model: 'TS-464 (Intel N5105)', cpu: 4, ram: 8, price_est: 500 },
        },
      },
    ],
  },
  {
    category: 'Networking',
    items: [
      {
        label: 'Unifi UDM Pro',
        type: 'router',
        icon: Router,
        sub: 'Quad-core · 4GB · ~$380',
        data: {
          name: 'UDM Pro',
          details: { model: 'UniFi Dream Machine Pro', cpu: 4, ram: 4, price_est: 380 },
        },
      },
      {
        label: 'Cable Modem',
        type: 'modem',
        icon: Globe,
        sub: 'DOCSIS 3.1 · 1-port · ~$150',
        data: {
          name: 'Cable Modem',
          details: { model: 'Arris S33', ports: 1, price_est: 150 },
        },
      },
      {
        label: 'Unifi USW-24-PoE',
        type: 'switch',
        icon: CircuitBoard,
        sub: '24-port PoE · ~$300',
        data: {
          name: 'USW-24-PoE',
          details: { model: 'UniFi Switch 24 PoE', ports: 24, price_est: 300 },
        },
      },
      {
        label: 'TP-Link TL-SG108E',
        type: 'switch',
        icon: CircuitBoard,
        sub: '8-port managed · ~$30',
        data: {
          name: 'TL-SG108E',
          details: { model: 'TP-Link TL-SG108E', ports: 8, price_est: 30 },
        },
      },
    ],
  },
  {
    category: 'Add-in Cards',
    items: [
      {
        label: 'LSI 9300-8i HBA',
        type: 'hba',
        icon: Plug,
        sub: 'PCIe 3.0 · 8-port SAS/SATA · ~$80',
        data: {
          name: 'LSI 9300-8i',
          details: { model: 'LSI SAS 9300-8i', ports: 8, price_est: 80 },
        },
      },
      {
        label: 'NVIDIA RTX 3060',
        type: 'gpu',
        icon: Layers,
        sub: '12GB VRAM · ~$300',
        data: {
          name: 'RTX 3060',
          details: { model: 'NVIDIA GeForce RTX 3060', ram: 12, price_est: 300 },
        },
      },
      {
        label: 'Intel X550-T2 NIC',
        type: 'hba',
        icon: Plug,
        sub: '2× 10GbE · ~$120',
        data: {
          name: 'Intel X550-T2',
          details: { model: 'Intel X550-T2', ports: 2, price_est: 120 },
        },
      },
    ],
  },
  {
    category: 'Storage Drives',
    items: [
      {
        label: 'Seagate Exos 8TB',
        type: 'disk',
        icon: HardDrive,
        sub: 'HDD · SATA · ~$150',
        data: {
          name: 'Seagate Exos 8TB',
          details: { model: 'Seagate Exos X18 8TB', storage: 8000, price_est: 150 },
        },
      },
      {
        label: 'Samsung 870 EVO 2TB',
        type: 'disk',
        icon: HardDrive,
        sub: 'SSD · SATA · ~$130',
        data: {
          name: 'Samsung 870 EVO 2TB',
          details: { model: 'Samsung 870 EVO', storage: 2000, price_est: 130 },
        },
      },
      {
        label: 'WD Red Plus 4TB',
        type: 'disk',
        icon: HardDrive,
        sub: 'HDD · NAS-optimized · ~$90',
        data: {
          name: 'WD Red Plus 4TB',
          details: { model: 'WD Red Plus', storage: 4000, price_est: 90 },
        },
      },
    ],
  },
  {
    category: 'IoT & Peripherals',
    items: [
      {
        label: 'Network Printer',
        type: 'iot',
        icon: Printer,
        sub: 'Laser · Ethernet/Wi-Fi',
        data: {
          name: 'Printer',
          details: { model: 'Brother HL-L2390DW', price_est: 150 },
        },
      },
      {
        label: 'Smart Hub',
        type: 'iot',
        icon: Printer,
        sub: 'Zigbee/Z-Wave',
        data: {
          name: 'Home Assistant Hub',
          details: { model: 'Home Assistant Yellow', price_est: 120 },
        },
      },
    ],
  },
  {
    category: 'Rack',
    items: [
      ...[12, 24, 42].map(size => ({
        label: `Rack ${size}U`,
        type: 'rack' as HardwareType,
        icon: BoxSelect,
        sub: `19-inch · ${size}U`,
        data: { name: `${size}U rack`, details: { rack_size: size } },
      })),
      ...[8, 12].map(size => ({
        label: `Mini rack ${size}U`,
        type: 'rack' as HardwareType,
        icon: BoxSelect,
        sub: `10-inch · ${size}U`,
        data: { name: `${size}U mini rack`, details: { rack_size: size, rack_width: 10 } },
      })),
      ...ACCESSORY_PRESETS,
      {
        label: 'Vertical PDU (0U)',
        type: 'pdu',
        icon: Plug,
        sub: 'In a side channel, as long as the rack',
        data: { name: 'Vertical PDU', details: { rack_mount: 'side', outlets: 12 } },
      },
    ],
  },
  {
    category: 'Gaming',
    items: [
      {
        label: 'Gaming PC (mid range)',
        type: 'pc',
        icon: Monitor,
        sub: 'Ryzen 5 · RTX 4060 · ~300 W',
        data: {
          name: 'Gaming PC',
          power_draw: 300,
          details: { model: 'Ryzen 5 7600 + RTX 4060', cpu: 6, ram: 32, storage: 1000 },
        },
      },
      {
        label: 'Gaming PC (high end)',
        type: 'pc',
        icon: Monitor,
        sub: 'Ryzen 7 X3D · RTX 4070 Super · ~420 W',
        data: {
          name: 'Gaming PC',
          power_draw: 420,
          details: { model: 'Ryzen 7 7800X3D + RTX 4070 Super', cpu: 8, ram: 32, storage: 2000 },
        },
      },
      {
        label: 'PlayStation 5',
        type: 'console',
        icon: Gamepad2,
        sub: 'Wired or Wi-Fi 6 · ~200 W',
        data: {
          name: 'PlayStation 5',
          power_draw: 200,
          details: { model: 'PlayStation 5 (Slim)', platform: 'playstation' },
        },
      },
      {
        label: 'Xbox Series X',
        type: 'console',
        icon: Gamepad2,
        sub: 'Wired or Wi-Fi 5 · ~180 W',
        data: {
          name: 'Xbox Series X',
          power_draw: 180,
          details: { model: 'Xbox Series X', platform: 'xbox' },
        },
      },
      {
        label: 'Nintendo Switch 2',
        type: 'console',
        icon: Gamepad2,
        sub: 'Dock with LAN port · ~25 W',
        data: {
          name: 'Switch 2',
          power_draw: 25,
          details: { model: 'Nintendo Switch 2', platform: 'switch' },
        },
      },
      {
        label: 'Steam Deck',
        type: 'console',
        icon: Gamepad2,
        sub: 'Handheld · Wi-Fi 6E · ~25 W',
        data: {
          name: 'Steam Deck',
          power_draw: 25,
          details: { model: 'Steam Deck OLED', platform: 'handheld' },
        },
      },
      {
        label: 'LAN Table, 6 seats',
        type: 'lan_table',
        icon: Armchair,
        sub: '8-port switch · 2110 W',
        data: { name: 'LAN Table', ...newTableDetails(6) },
      },
      {
        label: 'LAN Table, 8 seats',
        type: 'lan_table',
        icon: Armchair,
        sub: '16-port switch · 2810 W',
        data: { name: 'LAN Table', ...newTableDetails(8) },
      },
    ],
  },
  { category: 'Home & security', items: HOME_PRESETS },
];

/** The size of the canvas the library floats over, followed as it changes; the window's until measured. */
function useCanvasSize(panel: RefObject<HTMLDivElement | null>): { width: number; height: number } {
  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useLayoutEffect(() => {
    const canvas = panel.current?.closest<HTMLElement>('.builder-canvas');
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize(previous => (previous.width === width && previous.height === height ? previous : { width, height }));
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [panel]);
  return size;
}

type HardwareToolboxProps = {
  /** The project open on the canvas. */
  buildId?: string;
  /** Called with a proposal an import made for that project. */
  onProposal?: (proposalId: string) => void;
};

export const HardwareToolbox = React.memo(function HardwareToolbox({
  buildId,
  onProposal,
}: HardwareToolboxProps) {
  const {
    availableServices,
    fetchServices,
    addHardware,
    addVM,
    selectedNodeId,
    hardwareNodes,
    buildKind,
    tags,
    addTag,
    deleteTag,
  } = useBuilderStore(
    useShallow(state => ({
      availableServices: state.availableServices,
      fetchServices: state.fetchServices,
      addHardware: state.addHardware,
      addVM: state.addVM,
      selectedNodeId: state.selectedNodeId,
      hardwareNodes: state.hardwareNodes,
      buildKind: state.buildKind,
      tags: state.tags,
      addTag: state.addTag,
      deleteTag: state.deleteTag,
    })),
  );
  const simpleMode = useBuilderStore(state => state.simpleMode);
  // A phone shows one panel at a time: the properties of the selected device win.
  const propertiesOpen = useBuilderStore(state => state.selectedNodeId !== null);
  // On a phone the library starts below the header; the variable is set on the library alone.
  const headerBottom = useHeaderBottomPx();
  const hasInternet = hardwareNodes.some(node => node.type === 'internet');
  const { data: selectionsData } = useUserSelections();
  const { data: favoritesData } = useHardwareFavorites();
  const { data: blueprintsData } = useHardwareBlueprints();

  React.useEffect(() => {
    // The catalog stays in the store for the session; it is asked for once.
    if (useBuilderStore.getState().availableServices.length === 0) void fetchServices();
  }, [fetchServices]);

  const [activeTab, setActiveTab] = useState<
    'components' | 'presets' | 'services' | 'power' | 'tags'
  >('components');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set(['My Blueprints', 'My Favorites', 'Single Board Computers', 'Mini PCs']),
  );
  const [collapsedServiceCats, setCollapsedServiceCats] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  // Folded by its owner, or by the rack view while the canvas beside it is narrow.
  const isMinimized = useLibraryPanel(state => state.minimized || state.makingRoom);
  const setMinimized = useLibraryPanel(state => state.setMinimized);
  // Where the owner put it; libraryPlace says where it is drawn.
  const [position, setPosition] = useState({ x: 16, y: 80 });
  const panelRef = useRef<HTMLDivElement>(null);
  const canvasSize = useCanvasSize(panelRef);
  const place = libraryPlace(position, canvasSize, headerBottom, isMinimized);
  // The drag reads the latest size, header and fold from here: its listeners are set once.
  const placeRef = useRef({ canvasSize, headerBottom, isMinimized });
  useLayoutEffect(() => {
    placeRef.current = { canvasSize, headerBottom, isMinimized };
  }, [canvasSize, headerBottom, isMinimized]);
  const [isDragging, setIsDragging] = useState(false);
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#3b82f6');
  // Ref for drag offset tracking
  const dragOffset = useRef({ x: 0, y: 0 });
  const isDraggingRef = useRef(false);

  const favorites = React.useMemo(() => favoritesData?.data || [], [favoritesData]);
  const blueprints = React.useMemo(() => blueprintsData?.data || [], [blueprintsData]);

  // Dynamic presets combining static presets + My Favorites!
  const dynamicPresets = React.useMemo(() => {
    const list = [...PRESETS];

    if (blueprints.length > 0) {
      list.unshift({
        category: 'My Blueprints',
        items: blueprints.map(blueprint => ({
          label: blueprint.name,
          type: blueprint.node_type,
          icon: Server,
          sub: `${blueprint.services?.length || 0} services - ${blueprint.visibility}`,
          data: hardwareBlueprintToDragData(blueprint),
        })),
      });
    }

    const favoriteItems: PresetItem[] = [];
    for (const fav of favorites) {
      const comp = fav.hardware_component;
      if (!comp) continue;

      const dragData = hardwareComponentToDragData(comp);
      const type = dragData.type;
      if (!VALID_HARDWARE_TYPES.has(type)) continue;

      const spec = comp.spec || {};
      const details: HardwareSpec = dragData.details || {};

      let rack_units = spec.rack_units;
      if (!rack_units && spec.form_factor && typeof spec.form_factor === 'string') {
        const uMatch = spec.form_factor.match(/(\d+)U/i);
        if (uMatch) {
          rack_units = parseInt(uMatch[1], 10);
        }
      }
      if (rack_units) details.rack_units = Number(rack_units);

      let rack_size = spec.units ? Number(spec.units) : undefined;
      if (spec.rack_size) {
        rack_size = Number(spec.rack_size);
      }
      if (rack_size) details.rack_size = rack_size;

      const name = `${comp.brand} ${comp.model}`;

      const icon = FAVORITE_ICONS[type] ?? Package;
      let sub = `${comp.brand} · ~${comp.price_est} ${comp.currency}`;
      if (comp.category === 'server' || comp.category === 'minipc' || comp.category === 'sbc') {
        const cpuStr = spec.cpu ? String(spec.cpu).split(' ')[0] : '';
        const ramStr = spec.ram ? String(spec.ram).split(' ')[0] : '';
        sub = `${cpuStr}${cpuStr && ramStr ? ' · ' : ''}${ramStr} · ~${comp.price_est} ${comp.currency}`;
      } else if (comp.category === 'router' || comp.category === 'switch') {
        const portsStr = spec.ports ? String(spec.ports) : '';
        sub = `${portsStr} · ~${comp.price_est} ${comp.currency}`;
      }

      favoriteItems.push({ label: name, type, icon, sub, data: dragData });
    }

    if (favoriteItems.length > 0) {
      list.unshift({
        category: 'My Favorites',
        items: favoriteItems,
      });
    }

    if (!simpleMode) return list;
    // Simple mode leaves out the power distribution and LAN table tiles and presets.
    return list
      .map(cat => ({ ...cat, items: cat.items.filter(item => !SIMPLE_MODE_HIDDEN_TYPES[item.type]) }))
      .filter(cat => cat.items.length > 0);
  }, [blueprints, favorites, simpleMode]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    setIsDragging(true);
    isDraggingRef.current = true;
    dragOffset.current.x = e.clientX - place.x;
    dragOffset.current.y = e.clientY - place.y;
  };

  // Global listeners for drag - stable refs pattern to avoid stale closures
  React.useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!isDraggingRef.current) return;
      const { canvasSize: canvas, headerBottom: header, isMinimized: folded } = placeRef.current;
      const next = libraryPlace(
        { x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y },
        canvas,
        header,
        folded,
      );
      setPosition({ x: next.x, y: next.y });
    };
    const onMouseUp = () => {
      setIsDragging(false);
      isDraggingRef.current = false;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  // The canvas draws the rack preview from what is noted here: a browser shows a drag's data only on drop.
  const onDragStart = (
    event: React.DragEvent,
    nodeType: HardwareType,
    data?: object,
    rackItem?: PresetItem['rackItem'],
  ) => {
    if (rackItem) {
      event.dataTransfer.setData(RACK_ITEM_DRAG, JSON.stringify(rackItem));
      event.dataTransfer.effectAllowed = 'move';
      noteLibraryDrag({ kind: 'item', itemKind: rackItem.kind, ...(rackItem.ports ? { ports: rackItem.ports } : {}) });
      return;
    }
    noteLibraryDrag({ kind: 'device', type: nodeType, details: (data as Partial<HardwareNode> | undefined)?.details });
    event.dataTransfer.setData('application/reactflow', nodeType);
    if (data) {
      event.dataTransfer.setData(
        'application/reactflow-data',
        JSON.stringify({ type: nodeType, ...data }),
      );
    }
    event.dataTransfer.effectAllowed = 'move';
  };

  const onDragEnd = () => {
    noteLibraryDrag(null);
    useBuilderStore.getState().setRackDrop(null);
  };

  // A clicked accessory goes into the selected rack, in its first free gap.
  const addAccessory = (rackItem: NonNullable<PresetItem['rackItem']>) => {
    const rack = hardwareNodes.find(node => node.id === selectedNodeId && node.type === 'rack');
    if (!rack) {
      toast.info('Select a rack, or drop an accessory onto a rack');
      return;
    }
    const error = useBuilderStore
      .getState()
      .addRackItem(rack.id, rackItem.kind, rackItem.ports ? { ports: rackItem.ports } : {});
    if (error) toast.error(error);
  };

  const addToolToCanvas = (nodeType: HardwareType, rawData: object = {}) => {
    const data = rawData as Partial<HardwareNode>;
    const index = hardwareNodes.length;
    addHardware(
      newToolNode(nodeType, rawData, {
        x: 180 + (index % 4) * 250,
        y: 160 + Math.floor(index / 4) * 190,
      }),
    );
    toast.success('Added ' + (data.name || nodeType.replace('_', ' ')) + ' to the canvas.');
  };

  const addServiceToSelectedHost = (service: (typeof availableServices)[number]) => {
    const host = hardwareNodes.find(node => node.id === selectedNodeId);
    if (!host || !canNodeHostVMs(host.type)) {
      toast.error('Select a compute node or a router on the canvas before adding a service.');
      return;
    }
    addVM(host.id, {
      id: randomUUID(),
      name: service.name,
      type: 'container',
      status: 'running',
      cpu_cores: service.requirements?.min_cpu_cores,
      ram_mb: service.requirements?.min_ram_mb,
      details: {
        catalog_service_id: service.id,
        catalog_service_name: service.name,
      },
    });
    toast.success('Added ' + service.name + ' to ' + host.name + '.');
  };

  const toggleCategory = (cat: string) => setExpandedCategories(prev => toggled(prev, cat));
  const toggleServiceCat = (cat: string) => setCollapsedServiceCats(prev => toggled(prev, cat));

  // Filter and group services
  const favServiceIds = new Set(selectionsData?.data?.map(s => s.service_id) || []);

  // Single iteration: combine filter + reduce for performance
  const servicesByCategory = availableServices.reduce(
    (acc, svc) => {
      const lowQ = searchQuery.toLowerCase();
      const matchesSearch =
        lowQ === '' ||
        svc.name.toLowerCase().includes(lowQ) ||
        svc.description.toLowerCase().includes(lowQ) ||
        svc.category.toLowerCase().includes(lowQ) ||
        (lowQ === 'favorites' && favServiceIds.has(svc.id));

      if (!matchesSearch) return acc;

      if (!acc[svc.category]) acc[svc.category] = [];
      acc[svc.category].push(svc);

      if (favServiceIds.has(svc.id)) {
        if (!acc['Favorites']) acc['Favorites'] = [];
        acc['Favorites'].push(svc);
      }

      return acc;
    },
    {} as Record<string, typeof availableServices>,
  );

  const sortedServiceCategories = Object.entries(servicesByCategory).sort((a, b) => {
    if (a[0] === 'Favorites') return -1;
    if (b[0] === 'Favorites') return 1;
    return a[0].localeCompare(b[0]);
  });

  return (
    <>
      <HardwareBlueprintCreator open={creatorOpen} onClose={() => setCreatorOpen(false)} />
      <Card
        ref={panelRef}
        // Drawn where libraryPlace puts it: below the canvas header, however many rows
        // its buttons wrap onto, with at least 12rem in view. On a narrow canvas
        // index.css keeps it at the left edge, and hides it while the properties are open.
        className="builder-floating-panel absolute z-50 flex flex-col overflow-hidden"
        data-properties-open={propertiesOpen}
        style={{
          left: place.x,
          top: place.y,
          width: isMinimized ? 'auto' : 'min(19rem, calc(100% - 2rem))',
          maxHeight: isMinimized ? 'auto' : place.maxHeight,
          cursor: isDragging ? 'grabbing' : 'auto',
          [HEADER_BOTTOM_VAR]: `${headerBottom}px`,
        } as React.CSSProperties}
      >
        {/* Header / Drag Handle */}
        <div
          className="flex cursor-grab select-none items-center justify-between border-b bg-muted/35 px-4 py-3 active:cursor-grabbing"
          onMouseDown={handleMouseDown}
          role="presentation"
        >
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold text-foreground">Library</h2>
          </div>
          <button
            type="button"
            onClick={() => setMinimized(!isMinimized)}
            className="size-4 flex items-center justify-center rounded hover:bg-background/50 text-muted-foreground"
            title={isMinimized ? 'Expand' : 'Minimize'}
            aria-label={isMinimized ? 'Expand library panel' : 'Minimize library panel'}
          >
            {isMinimized ? (
              <ChevronDown className="size-3 hover:cursor-pointer" />
            ) : (
              <ChevronDown className="size-3 hover:cursor-pointer rotate-180" />
            )}
          </button>
        </div>

        {!isMinimized && (
          <>
            {/* Tab bar */}
            <div className="grid grid-cols-5 border-b shrink-0 bg-card px-2 pt-2 gap-1">
              {(
                [
                  { id: 'components', label: 'Types', icon: LayoutGrid },
                  { id: 'presets', label: 'Presets', icon: Package },
                  { id: 'services', label: 'Services', icon: AppWindow },
                  { id: 'power', label: 'Power', icon: Zap },
                  { id: 'tags', label: 'Tags', icon: TagIcon },
                ] as const
              ).map(tab => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex flex-col items-center gap-1 rounded-t-md px-1 py-2 text-[11px] font-medium transition-colors ${tab.id === 'services' ? 'tour-toolbox-services' : ''} ${
                      activeTab === tab.id
                        ? 'bg-primary/10 text-primary shadow-[inset_0_-2px_0_var(--primary)]'
                        : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                    }`}
                  >
                    <Icon className="size-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* The panel is as tall as its contents, up to its limit. Past
                that the catalog gives way first (it scrolls anyway), down to
                three rows of devices, or to a row and a half in a short
                window; only then does the inventory list below. */}
            <div className="tour-toolbox min-h-28 shrink-[100] grow basis-auto overflow-y-auto p-4 [@media(min-height:860px)]:min-h-64">
              {/* ── Components tab ── */}
              {activeTab === 'components' && (
                <div className="space-y-3">
                  <p className="text-[11px] text-muted-foreground">
                    Drag any component onto the canvas
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {HARDWARE_TOOLS.filter(
                      // A LAN table only means something in a LAN party plan.
                      tool =>
                        (tool.type !== 'lan_table' || buildKind === 'lan_party') &&
                        !(simpleMode && SIMPLE_MODE_HIDDEN_TYPES[tool.type]),
                    ).map(tool => {
                      const Icon = tool.icon;
                      // A project has one Internet node.
                      const taken = tool.type === 'internet' && hasInternet;
                      return (
                        <button
                          type="button"
                          key={tool.type}
                          className="builder-tool-tile flex min-h-14 cursor-grab flex-col items-center justify-center p-2.5 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
                          onClick={() => addToolToCanvas(tool.type)}
                          aria-label={'Add ' + tool.label + ' to canvas'}
                          title={taken ? 'A project has one Internet node' : undefined}
                          disabled={taken}
                          onDragStart={e => onDragStart(e, tool.type)}
                          onDragEnd={onDragEnd}
                          draggable={!taken}
                        >
                          <Icon className={`size-4 mb-1.5 ${tool.color}`} />
                          <span className="text-[9px] font-medium text-center leading-tight">
                            {tool.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ── Presets tab ── */}
              {activeTab === 'presets' && (
                <div className="space-y-1">
                  <button
                    type="button"
                    className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium hover:bg-muted/60"
                    onClick={() => setCreatorOpen(true)}
                  >
                    <Plus className="size-3.5" />
                    New blueprint
                  </button>
                  {dynamicPresets.map(cat => {
                    const isOpen = expandedCategories.has(cat.category);
                    return (
                      <div key={cat.category} className="builder-surface overflow-hidden rounded-lg">
                        <button
                          type="button"
                          className="flex w-full items-center justify-between bg-muted/35 px-2.5 py-2 text-xs font-medium transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          onClick={() => toggleCategory(cat.category)}
                        >
                          {cat.category}
                          <ChevronDown
                            className={`size-3 transition-transform duration-200 hover:cursor-pointer ${isOpen ? 'rotate-180' : ''}`}
                          />
                        </button>
                        <div
                          className="grid transition-[grid-template-rows] duration-300 ease-in-out"
                          style={{ gridTemplateRows: isOpen ? '1fr' : '0fr' }}
                        >
                          <div className="overflow-hidden">
                            <div className="divide-y">
                              {cat.items.map(preset => {
                                const Icon = preset.icon;
                                return (
                                  <button
                                    type="button"
                                    key={preset.label}
                                    className="flex min-h-11 w-full cursor-grab items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-primary/5 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                                    onClick={() =>
                                      preset.rackItem
                                        ? addAccessory(preset.rackItem)
                                        : addToolToCanvas(preset.type, preset.data)
                                    }
                                    onDragStart={e => onDragStart(e, preset.type, preset.data, preset.rackItem)}
                                    onDragEnd={onDragEnd}
                                    draggable
                                  >
                                    <Icon className="size-3.5 text-primary shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-[10px] font-semibold truncate">
                                        {preset.label}
                                      </p>
                                      <p className="text-[9px] text-muted-foreground truncate">
                                        {preset.sub}
                                      </p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* ── Services tab ── */}
              {activeTab === 'services' && (
                <div className="space-y-2">
                  <p className="text-[10px] text-muted-foreground mb-2">
                    Drag a service onto a compute node or a router, or select one and use its add button
                  </p>

                  <div className="relative mb-3">
                    <Search className="absolute left-2 top-1.5 size-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      placeholder="Search services..."
                      value={searchQuery}
                      onChange={e => {
                        setSearchQuery(e.target.value);
                        // auto-expand all categories when searching
                        if (e.target.value.length > 0) {
                          setCollapsedServiceCats(new Set());
                        }
                      }}
                      className="pl-7 pr-3 py-1 text-xs w-full bg-background border rounded-md focus:outline-none focus:border-primary/50 transition-colors"
                    />
                  </div>

                  <div className="space-y-1">
                    {sortedServiceCategories.length === 0 && (
                      <div className="text-center py-6 space-y-2">
                        <p className="text-xs text-muted-foreground">No services found…</p>
                      </div>
                    )}

                    {sortedServiceCategories.map(([catName, svcs]) => {
                      // Auto-expand if searchQuery is active, else check if NOT in collapsed set
                      const isEffectivelyOpen =
                        searchQuery !== '' ? true : !collapsedServiceCats.has(catName);

                      return (
                        <div key={catName} className="builder-surface overflow-hidden rounded-lg">
                          <button
                            type="button"
                            className="flex w-full items-center justify-between bg-muted/35 px-2.5 py-2 text-xs font-medium transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                            onClick={() => toggleServiceCat(catName)}
                          >
                            <span className="flex items-center gap-1.5 focus:outline-none">
                              {catName === 'Favorites' && (
                                <Heart className="size-3 fill-red-500 text-red-500" />
                              )}
                              {catName}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[9px] text-muted-foreground px-1.5 py-0.5 bg-background rounded-full">
                                {svcs.length}
                              </span>
                              <ChevronDown
                                className={`size-3 transition-transform duration-200 hover:cursor-pointer ${isEffectivelyOpen ? 'rotate-180' : ''}`}
                              />
                            </div>
                          </button>

                          <div
                            className="grid transition-[grid-template-rows] duration-300 ease-in-out"
                            style={{ gridTemplateRows: isEffectivelyOpen ? '1fr' : '0fr' }}
                          >
                            <div className="overflow-hidden">
                              <div className="divide-y divide-border/50">
                                {svcs.map(svc => (
                                  <div
                                    key={svc.id}
                                    className="group flex cursor-grab items-center justify-between gap-2 bg-card px-2.5 py-2 transition-colors hover:bg-primary/5 active:cursor-grabbing"
                                    onDragStart={e => {
                                      noteLibraryDrag(null);
                                      e.dataTransfer.setData('application/reactflow', 'server_v2');
                                      e.dataTransfer.setData('service-drag', 'true');
                                      e.dataTransfer.setData(
                                        'application/reactflow-data',
                                        JSON.stringify({
                                          type: 'server_v2',
                                          name: svc.name,
                                          details: {
                                            model: svc.name,
                                            cpu: svc.requirements
                                              ? svc.requirements.min_cpu_cores
                                              : undefined,
                                            ram: svc.requirements
                                              ? svc.requirements.min_ram_mb
                                              : undefined,
                                          },
                                          serviceId: svc.id,
                                        }),
                                      );
                                      e.dataTransfer.effectAllowed = 'move';
                                    }}
                                    draggable
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <div className="size-6 rounded bg-primary/10 flex items-center justify-center shrink-0">
                                        {svc.icon ? (
                                          <Zap className="size-3 text-primary" />
                                        ) : (
                                          <Zap className="size-3 text-primary" />
                                        )}
                                      </div>
                                      <div className="min-w-0 flex flex-col">
                                        <p className="text-[10px] font-semibold truncate leading-tight group-hover:text-primary transition-colors">
                                          {svc.name}
                                        </p>
                                        {svc.requirements && (
                                          <p className="text-[9px] text-muted-foreground truncate leading-tight mt-0.5">
                                            {svc.requirements.min_cpu_cores}vCPU ·{' '}
                                            {svc.requirements.min_ram_mb >= 1024
                                              ? `${(svc.requirements.min_ram_mb / 1024).toFixed(1)}GB`
                                              : `${svc.requirements.min_ram_mb}MB`}{' '}
                                            RAM
                                          </p>
                                        )}
                                      </div>
                                    </div>

                                    {/* Metadata Link Buttons */}
                                    <div
                                      className="flex items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100"
                                      onMouseDown={e => {
                                        e.stopPropagation();
                                      }}
                                    >
                                      <button
                                        type="button"
                                        className="flex size-7 items-center justify-center rounded hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                        aria-label={`Add ${svc.name} to the selected host`}
                                        title="Add to the selected compute node or router"
                                        onClick={() => addServiceToSelectedHost(svc)}
                                      >
                                        <Plus className="size-3.5 text-primary" />
                                      </button>

                                      {svc.docs_url && (
                                        <a
                                          href={svc.docs_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-1 hover:bg-muted rounded"
                                          title="Documentation"
                                        >
                                          <Book className="size-3 text-emerald-500" />
                                        </a>
                                      )}
                                      {svc.github_url && (
                                        <a
                                          href={svc.github_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-1 hover:bg-muted rounded"
                                          title="GitHub Source"
                                        >
                                          <Github className="size-3 text-muted-foreground" />
                                        </a>
                                      )}
                                      {svc.official_website && !svc.github_url && !svc.docs_url && (
                                        <a
                                          href={svc.official_website}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="p-1 hover:bg-muted rounded"
                                          title="Official Website"
                                        >
                                          <ExternalLink className="size-3 text-blue-500" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ── Power tab ── */}
              {activeTab === 'power' && <PowerUsagePanel />}

              {/* ── Tags tab ── */}
              {activeTab === 'tags' && (
                <div className="space-y-3">
                  <p className="text-[11px] text-muted-foreground">
                    Create reusable tags, then assign them to a device in its properties.
                  </p>
                  <form
                    className="space-y-2 rounded-md border p-3"
                    onSubmit={event => {
                      event.preventDefault();
                      const name = newTagName.trim();
                      if (!name) return;
                      if (tags.some(tag => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
                        toast.error('A tag with that name already exists.');
                        return;
                      }
                      const tag: BuilderTag = { id: randomUUID(), name, color: newTagColor };
                      addTag(tag);
                      setNewTagName('');
                      toast.success(`Created tag “${name}”.`);
                    }}
                  >
                    <label className="block text-xs font-medium" htmlFor="library-tag-name">
                      Tag name
                    </label>
                    <input
                      id="library-tag-name"
                      value={newTagName}
                      onChange={event => setNewTagName(event.target.value)}
                      placeholder="e.g. Production"
                      maxLength={40}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <label className="flex-1 text-xs text-muted-foreground" htmlFor="library-tag-color">
                        Tag color
                      </label>
                      <input
                        id="library-tag-color"
                        aria-label="Tag color"
                        type="color"
                        value={newTagColor}
                        onChange={event => setNewTagColor(event.target.value)}
                        className="size-8 cursor-pointer rounded border bg-transparent p-0.5"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!newTagName.trim()}
                      className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2 text-xs font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Plus className="size-3.5" /> Create tag
                    </button>
                  </form>
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Tag library</p>
                    {tags.length === 0 ? (
                      <p className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">
                        No tags yet.
                      </p>
                    ) : tags.map(tag => (
                      <div key={tag.id} className="flex items-center justify-between rounded-md border px-2.5 py-2">
                        <span className="flex min-w-0 items-center gap-2 text-xs">
                          <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                          <span className="truncate">{tag.name}</span>
                        </span>
                        <button
                          type="button"
                          className="ml-2 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`Delete ${tag.name} tag from library and all devices`}
                          title="Delete tag from library and all devices"
                          onClick={() => deleteTag(tag.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* What the owner has, and what runs on it: always beside the canvas,
                whichever tab of the catalog is open above. */}
            <InventoryPanel />
            <IntegrationsPanel buildId={buildId} onProposal={onProposal} />

            <div className="shrink-0 border-t bg-muted/20 px-4 py-2.5">
              <p className="text-[11px] text-muted-foreground">
                Drag a device onto the canvas; cabled to a router, it gets an address.
              </p>
            </div>
          </>
        )}
      </Card>
    </>
  );
});
