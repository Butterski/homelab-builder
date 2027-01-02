import type { Position } from '@xyflow/react';
import type { ThemeSettings } from '../lib/theme-registry';
import type { AddressMode } from '../lib/address-mode';

export interface ServiceRequirement {
  id: string;
  service_id: string;
  min_ram_mb: number;
  recommended_ram_mb: number;
  min_cpu_cores: number;
  recommended_cpu_cores: number;
  min_storage_gb: number;
  recommended_storage_gb: number;
}

export interface Service {
  id: string;
  user_id?: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  official_website: string;
  docs_url?: string;
  github_url?: string;
  tags?: string;
  docker_support: boolean;
  is_active: boolean;
  visibility?: 'public' | 'private' | 'pending';
  requirements: ServiceRequirement | null;
  /** Set by the backend for game servers and gaming tools. */
  game?: GameProfile;
  created_at: string;
}

// ─── Gaming builds ───────────────────────────────────────────────────────────
// Mirrors backend/internal/gaming.

export type BuildKind = 'homelab' | 'lan_party' | 'game_server';

export interface PowerCircuit {
  id: string;
  label: string;
  breaker_amps: number;
}

/** What the owner tells us that the canvas cannot show. Zero and '' mean "not filled in". */
export interface GamingPlan {
  uplink: { cgnat: '' | 'yes' | 'no'; public_host: string };
  power: { mains_voltage: number; circuits: PowerCircuit[] };
  event: { date: string; hours: number };
}

export interface GamePort {
  name: string;
  port: number;
  proto: 'tcp' | 'udp';
  /** A player outside the LAN needs this port to join. */
  forward: boolean;
  env?: string;
}

export interface GameProfile {
  slug: string;
  service_id: string;
  name: string;
  role: 'game' | 'tool';
  default_players: number;
  max_players: number;
  base_ram_mb: number;
  ram_mb_per_player: number;
  base_cpu_cores: number;
  cpu_cores_per_player: number;
  storage_gb: number;
  upload_kbps_per_player: number;
  single_thread: boolean;
  ports: GamePort[];
  image: string;
  notes: string;
}

export type GameExposure = 'lan' | 'port_forward' | 'vpn' | 'relay';

/** Stored in a guest's details under `game`. */
export interface GameInstance {
  profile: string;
  players: number;
  exposure: GameExposure;
  port_offset: number;
}

/** A part of a card on the canvas that can be left out. */
export type CardRow = 'address' | 'model' | 'load' | 'notes' | 'guests' | 'ports';

/** How the canvas is drawn. Saved to the account, not with the build. */
export interface EdgePreferences {
  /** A device as its front panel, or as the larger card of the versions up to 1.7.0. */
  cards: 'panel' | 'classic';
  /** What front panels leave out. */
  hiddenCardRows: CardRow[];
  /** Side by side in lanes, tied together in bundles, each on its own from port to port, or named by tags at both ends. */
  cables: 'lanes' | 'bundles' | 'direct' | 'tags';
  /** Where a direct cable ends: at the nearest side of a card, or at its port. */
  connectionStyle: 'floating' | 'strict';
  /** The line of a direct cable. */
  lineStyle: 'bezier' | 'step' | 'straight';
  /** In the simple interface power cables are never drawn. */
  showPowerCables: boolean;
  ignoreNetworkLoops: boolean;
  showNetworkZones: boolean;
  showLanZones: boolean;
  showNatZones: boolean;
  showSiteZones: boolean;
  zoneOpacity: number;
}

/** Stored on the account as JSON; older accounts may lack any of these. */
export interface UserPreferences {
  /** Theme id from before themeSettings existed; read only when themeSettings is missing. */
  theme?: string;
  themeSettings?: ThemeSettings;
  edgePreferences?: Partial<EdgePreferences>;
  /** Electricity rate per kWh and its ISO currency code, for the power costs. */
  energy?: { rate: number; currency: string };
  /** Simple hides the advanced controls; new accounts start in it. Absent means full. */
  interface_mode?: 'simple' | 'full';
}

export interface User {
  id: string;
  email: string;
  name: string;
  avatar_url?: string;
  is_admin?: boolean;
  preferences?: UserPreferences;
}

export type HardwareType =
  | 'router'
  | 'switch'
  | 'nas'
  | 'server'
  | 'server_v2'
  | 'firewall'
  | 'vps'
  | 'pc'
  | 'access_point'
  | 'disk'
  | 'gpu'
  | 'cpu'
  | 'hba'
  | 'pcie'
  | 'ups'
  | 'pdu'
  | 'power_outlet'
  | 'sbc'
  | 'minipc'
  | 'iot'
  | 'modem'
  | 'rack'
  | 'console'
  | 'lan_table'
  | 'device'
  | 'internet';

export interface HardwareSpec {
  /** Stable ID of a locally bundled brand icon; absent keeps the device-type icon. */
  icon?: string;
  /** IDs of the custom builder tags assigned to this device. */
  tags?: string[];
  /** Whether the device holds data that needs a backup; unset falls back to its type. */
  holds_data?: boolean;
  notes?: string;
  virtual_network?: VirtualNetwork;
  model?: string;
  cpu?: string | number;
  cpu_cores?: number;
  ram?: string | number;
  storage?: string | number;
  ports?: number | string;
  price_est?: number;
  currency?: string;
  url?: string;
  blueprint_id?: string;
  blueprint_visibility?: string;
  dhcp_enabled?: boolean;
  /** How the device gets its address; absent is auto. Routers have none. */
  address_mode?: AddressMode;
  /** Gateways only: the owner's plan per network, keyed by "lan" or a port handle. */
  address_plan?: Record<string, NetworkPlan>;
  // A rack's own settings (features/builder/lib/rack/geometry.ts reads them).
  /** Units of a rack, 1..60; 24 when absent. */
  rack_size?: number;
  /** 19 or 10 inches; 19 when absent. */
  rack_width?: 19 | 10;
  /** 'top' puts U1 at the top; absent or 'bottom' puts it at the bottom. */
  rack_numbering?: 'top' | 'bottom';
  /** Show the rear elevation even when nothing is mounted there. */
  rack_show_rear?: boolean;
  /** The accessories of a rack: they take units but are not devices. */
  rack_items?: RackItemSpec[];
  /** A rack that existed before the elevation and keeps its old look until switched (geometry.ts, "Classic racks"). */
  rack_style?: 'classic';
  // How a device sits in its rack (parent_id is the rack).
  /** Height in units; the length of a vertical strip. */
  rack_units?: number;
  /** The top unit row it takes, 0-based from the TOP, whatever the numbering. */
  rack_position?: number;
  rack_face?: 'front' | 'rear';
  /** Half the width, on that side. */
  rack_half?: 'left' | 'right';
  /** Full depth takes the units on both faces; the default depends on the type. */
  rack_depth?: 'full' | 'half';
  /** PDUs only: a vertical strip in a side channel that takes no units. */
  rack_mount?: 'side';
  /** The side channel of a vertical strip. */
  rack_side?: 'left' | 'right';
  server_profile?: string;
  hypervisor_enabled?: boolean;
  app_host_enabled?: boolean;
  storage_enabled?: boolean;
  routing_enabled?: boolean;
  nat_enabled?: boolean;
  firewall_enabled?: boolean;
  network_zone?: 'wan' | 'lan' | 'dmz' | 'cloud';
  public_ip?: string;
  provider?: string;
  region?: string;
  wan_ip?: string;
  lan_gateway_ip?: string;
  lan_subnet?: string;
  interfaces?: Array<{
    name?: string;
    role?: 'wan' | 'lan' | 'dmz' | 'vpn' | string;
    ip?: string;
    subnet?: string;
    dhcp_enabled?: boolean;
  }>;
  /** Device: what kind of device it is (camera, tv, ...). */
  category?: string;
  /** WAN device: speed of the provider's line. */
  uplink_down_mbps?: number;
  uplink_up_mbps?: number;
  uplink_kind?: 'fiber' | 'cable' | 'dsl' | 'cellular' | 'satellite' | 'fixed_wireless' | 'other';
  /** Site anchor: the name of its site. */
  site_name?: string;
  // Gaming builds
  seats?: number; // LAN table: players seated at it
  seat_watts?: number; // LAN table: power per seat
  switch_ports?: number; // LAN table: ports of the switch on the table
  switch_speed?: string; // LAN table: '1 GbE' | '2.5 GbE' | '10 GbE'
  platform?: string; // Console: playstation | xbox | switch | handheld | other
  wifi_clients?: number; // Access point: devices expected on its Wi-Fi
  circuit?: string; // Id of the power circuit in the gaming plan
  /** Derived by IPAM on gateways that hand out leases. */
  dhcp_pool?: { start: string; end: string; size: number; clients: number };
  // Inventory: the physical asset a node or component stands for
  inventory_item_id?: string; // Id of the item in the owner's inventory
  inventory_label?: string; // Its name, kept for where the inventory cannot be read
  inventory_quantity?: number; // Component: how many units of the item it is
  ram_type?: string; // What memory the machine takes, e.g. "DDR4 SODIMM"
  proxmox_node?: string; // The Proxmox host this device is
  // Power wiring
  psu_count?: number; // Power inputs of a device, one per power supply (0..4)
  outlets?: number; // Sockets of a UPS, PDU or power outlet (1..48)
  capacity_w?: number; // UPS: output in watts
  capacity_va?: number; // UPS: output in volt-amperes, used when capacity_w is not set
  amps?: number; // PDU: current rating
  breaker_amps?: number; // Power outlet: rating of its breaker
  voltage?: number; // Power outlet: mains voltage
  /** Derived on save for a UPS, PDU or power outlet. */
  power_load?: PowerLoad;
  poe_budget_w?: number; // Switch, router, firewall: PoE budget; above 0 makes it a PSE
  poe_powered?: boolean; // Draws its power over its network cable
  battery_wh?: number; // UPS: battery size
  /** Derived on save for a PSE: the PoE it supplies. */
  poe_load?: PoELoad;
  /** Hosts with disks: the pools of their disk components. */
  storage_pools?: StoragePool[];
  // Port settings of routers, firewalls and switches
  port_config?: Record<string, PortSettings>; // Keyed by handle: target-0 or ethN
  vlans?: VlanDef[]; // Switch: the VLANs its ports may carry
  /** Derived by IPAM on routers and firewalls for every port that is a gateway. */
  port_networks?: Record<string, PortNetwork>;
  /** Servers, NAS, PCs, mini PCs and SBCs: data NICs, 1-4. NIC 1 is target-0; NIC k is handle nic-(k-1). */
  nic_count?: number;
  /** Adds the management port (handle `bmc`). */
  bmc?: boolean;
  /** Settings of the secondary interfaces, keyed by handle (`nic-N` or `bmc`). */
  host_ifaces?: Record<string, HostInterface>;
  bonds?: HostBond[];
  /** Derived on save: the address of each cabled secondary interface. */
  iface_addresses?: Record<string, { ip: string; network_id: string; ipv6?: string }>;
  /** How the device gets its IPv6 address; absent is the default of its IPv4 mode. */
  ipv6_mode?: IPv6Mode;
  /** The owner's IPv6 address, used only with ipv6_mode static. */
  ipv6_address?: string;
  /** Derived on save: the IPv6 address the plan gives the device. */
  ipv6?: string;
}

export type IPv6Mode = 'static' | 'slaac' | 'dhcpv6' | 'none';

export type InterfaceRole = 'data' | 'storage' | 'mgmt';

export interface HostInterface {
  mode?: 'auto' | 'static' | 'dhcp' | 'none';
  ipv6_mode?: IPv6Mode;
  ipv6_address?: string;
  ip?: string;
  mac?: string;
  role?: InterfaceRole;
  comment?: string;
}

export type BondMode = '802.3ad' | 'active-backup' | 'balance-alb';

export interface HostBond {
  name: string;
  mode: BondMode;
  /** `target-0` and `nic-N` handles. */
  members: string[];
}

export type StoragePoolLayout = 'single' | 'stripe' | 'mirror' | 'raidz1' | 'raidz2' | 'raidz3' | 'raid10';

/** A pool of a host's disk components. A guest names its pool in `details.pool`. */
export interface StoragePool {
  id: string;
  name: string;
  layout: StoragePoolLayout;
  /** Ids of the host's disk components. */
  disks: string[];
}

/** Offsets from the network address, inclusive; an end of 0 is open-ended. */
export interface RoleRange {
  start: number;
  end: number;
}

/** An address the owner keeps free for something outside the build. */
export interface AddressReservation {
  ip: string;
  label: string;
}

/** The owner's settings for one network; anything absent keeps the default. */
export interface NetworkPlan {
  ranges?: Record<string, RoleRange>;
  host_start?: number;
  host_block?: number;
  dhcp_start?: string;
  dhcp_end?: string;
  reservations?: AddressReservation[];
}

/** What a port of a router or firewall is for. */
export type PortRole = 'wan' | 'lan' | 'dmz' | 'vpn' | 'unused';

/** The settings of one port. Address, DHCP and role apply to routers and firewalls, tagged VLANs to switches. */
export interface PortSettings {
  role?: PortRole;
  address?: string; // IPv4 CIDR of the port, e.g. "192.168.10.1/24"
  dhcp?: boolean;
  untagged_vlan?: number;
  tagged_vlans?: number[];
  comment?: string;
  poe?: PoEClass; // PSE ethN ports: the PoE class supplied; unset means at
}

/** The PoE class a port of a PSE supplies. */
export type PoEClass = 'off' | 'af' | 'at' | 'bt';

/** The PoE a PSE supplies. A null budget is unknown. */
export interface PoELoad {
  load_w: number;
  budget_w: number | null;
  ports: number;
}

/** A VLAN defined on a switch. */
export interface VlanDef {
  id: number;
  name: string;
  color?: string; // "#rrggbb"
  subnet?: string; // IPv4 CIDR
}

/** The load on a UPS, PDU or power outlet. A null capacity is unknown. */
export interface PowerLoad {
  load_w: number;
  capacity_w: number | null;
  sockets_used: number;
  sockets: number;
  runtime_min?: number | null; // UPS: minutes on battery at this load; null when unknown
}

/** The network IPAM built behind a gateway port. */
export interface PortNetwork {
  ip: string;
  subnet: string;
  dhcp_pool?: { start: string; end: string; size: number; clients: number };
}

export type VMType = 'vm' | 'container' | 'lxc' | 'other';

export interface VirtualNetwork {
  switches: Array<{ id: string; name: string; x: number; y: number }>;
  positions: Record<string, { x: number; y: number }>;
  edges: Array<{ id: string; source: string; target: string }>;
}

export interface VirtualMachine {
  id: string;
  name: string;
  type: VMType;
  ip?: string;
  mac_address?: string;
  details?: Record<string, unknown>;
  os?: string; // e.g. "Ubuntu 22.04", "Alpine Linux"
  cpu_cores?: number;
  ram_mb?: number;
  status: 'running' | 'stopped' | 'paused';
}

/** What can sit inside a host. A memory module is a component only, never a node. */
export type ComponentType = HardwareType | 'ram';

export interface HardwareComponent {
  id: string;
  type: ComponentType;
  name: string;
  power_draw?: number;
  details?: HardwareSpec;
}

/** An accessory of a rack as it is stored. */
export interface RackItemSpec {
  id: string;
  kind: 'patch_panel' | 'blank' | 'shelf' | 'cable_manager' | 'brush';
  label?: string;
  /** The top unit row it takes, 0-based from the top. */
  position: number;
  units: number;
  face?: 'front' | 'rear';
  half?: 'left' | 'right';
  /** Patch panels only. */
  ports?: number;
}

export interface HardwareNode {
  id: string;
  type: HardwareType;
  name: string;
  ip?: string;
  mac_address?: string;
  subnet_mask?: string;
  gateway?: string;
  power_draw?: number;
  x: number;
  y: number;
  details?: HardwareSpec;
  vms?: VirtualMachine[]; // Nested VMs / Containers
  internal_components?: HardwareComponent[]; // Nested hardware (GPU, Disk, etc)
  parent_id?: string; // If inside a rack, the rack node's ID
}

/** A reusable, build-scoped label shown on devices in the canvas. */
export interface BuilderTag {
  id: string;
  name: string;
  color: string;
}

export type HardwareNodeValidationIssue = {
  node_id: string;
  message: string;
  type: 'error' | 'warning';
  /** What kind of finding: "address", "power_overloaded", "vlan_mismatch", ... */
  code?: string;
};

export type EdgeParams = {
  sourceX: number;
  sourceY: number;
  sourcePosition: Position;
  targetX: number;
  targetY: number;
  targetPosition: Position;
  borderRadius?: number;
  /** Where a step path runs sideways; React Flow picks the midpoint when left out. */
  centerY?: number;
};
