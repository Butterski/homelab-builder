import type { HardwareType } from '../types';

interface HardwareFeatures {
  hasCPU: boolean;
  hasRAM: boolean;
  hasStorage: boolean;
  canHostVMs: boolean;
  isCompute: boolean; // Acts as compute node in live dashboard & node visuals
  hasDynamicPorts: boolean; // Renders dynamic port handles (e.g. switches, routers)
  isNetworked: boolean; // Assigned IPs by IPAM
  canBeNested: boolean; // Can be dragged into other nodes as an internal component
  canHostNested: boolean; // Can host other nested components inside it
  canConnectToAny: boolean; // Can connect directly to any other node without needing a network hub
}

const HARDWARE_FEATURES: Record<HardwareType, HardwareFeatures> = {
  server:       { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: true, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: false },
  server_v2:    { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: true, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: true },
  firewall:     { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: false, isCompute: false, hasDynamicPorts: true, isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: true },
  vps:          { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: true, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: true },
  pc:           { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: false },
  minipc:       { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: false },
  sbc:          { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: false },
  iot:          { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: true },
  nas:          { hasCPU: true,  hasRAM: true,  hasStorage: true,  canHostVMs: true,  isCompute: true,  hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: true,  canConnectToAny: false },
  // A router hosts services (packages such as a VPN or an ad blocker) but is no compute host.
  router:       { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: true,  isCompute: false, hasDynamicPorts: true,  isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: true },
  switch:       { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: true,  isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: true },
  modem:        { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: true,  isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: true },
  ups:          { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: false, canHostNested: false, canConnectToAny: false },
  disk:         { hasCPU: false, hasRAM: false, hasStorage: true,  canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: true,  canHostNested: false, canConnectToAny: false },
  gpu:          { hasCPU: false, hasRAM: true,  hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: true,  canHostNested: false, canConnectToAny: false },
  cpu:          { hasCPU: true,  hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: true,  canHostNested: false, canConnectToAny: false },
  pdu:          { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: false, canHostNested: false, canConnectToAny: false },
  power_outlet: { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: false, canHostNested: false, canConnectToAny: false },
  access_point: { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: false },
  hba:          { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: true,  canHostNested: false, canConnectToAny: true },
  pcie:         { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: true,  canHostNested: false, canConnectToAny: false },
  rack:         { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: false, canHostNested: false, canConnectToAny: false },
  console:      { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: false },
  device:       { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: false },
  // The outside world: no address and no power; only WAN devices connect to it.
  internet:     { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: true , isNetworked: true,  canBeNested: false, canHostNested: false, canConnectToAny: true },
  // A LAN table has no address of its own: its seats take DHCP leases.
  lan_table:    { hasCPU: false, hasRAM: false, hasStorage: false, canHostVMs: false, isCompute: false, hasDynamicPorts: false, isNetworked: false, canBeNested: false, canHostNested: false, canConnectToAny: false },
};

export const nodeHasCPU = (type: HardwareType) => HARDWARE_FEATURES[type]?.hasCPU ?? false;
export const nodeHasRAM = (type: HardwareType) => HARDWARE_FEATURES[type]?.hasRAM ?? false;
export const nodeHasStorage = (type: HardwareType) => HARDWARE_FEATURES[type]?.hasStorage ?? false;
export const canNodeHostVMs = (type: HardwareType) => HARDWARE_FEATURES[type]?.canHostVMs ?? false;
export const isComputeNode = (type: HardwareType) => HARDWARE_FEATURES[type]?.isCompute ?? false;
export const nodeHasDynamicPorts = (type: HardwareType) => HARDWARE_FEATURES[type]?.hasDynamicPorts ?? false;
export const isNetworkNode = (type: HardwareType) => HARDWARE_FEATURES[type]?.isNetworked ?? false;
export const canNodeBeNested = (type: HardwareType) => HARDWARE_FEATURES[type]?.canBeNested ?? false;
export const canNodeHostNested = (type: HardwareType) => HARDWARE_FEATURES[type]?.canHostNested ?? false;
export const canNodeConnectToAny = (type: HardwareType) => HARDWARE_FEATURES[type]?.canConnectToAny ?? false;

// ─── Power wiring ───────────────────────────────────────────────────────────
// Mirrors backend/internal/wiring/power.go.

/** Devices that hand out power through sockets. They have no network port. */
const POWER_SOURCE_TYPES: Record<string, true> = { ups: true, pdu: true, power_outlet: true };

export const isPowerSource = (type: HardwareType | string | undefined | null) =>
  !!type && POWER_SOURCE_TYPES[type] === true;

/** Whether a device has an uplink and ethernet ports on its card. */
export const hasNetworkPorts = (type: HardwareType | string | undefined | null) => !isPowerSource(type);

// ─── Gaming build rules ─────────────────────────────────────────────────────
// Mirrors backend/internal/services/topology_gaming.go.

/** Devices that can join an access point's network without a cable. */
const WIFI_CLIENT_TYPES = new Set<HardwareType>(['pc', 'minipc', 'sbc', 'console', 'device']);

/** Devices that stand on a desk or the floor and cannot be mounted in a rack. */
const FLOOR_TYPES = new Set<HardwareType>(['console', 'lan_table', 'power_outlet', 'device', 'internet']);

export const isFloorNode = (type: HardwareType) => FLOOR_TYPES.has(type);

/**
 * A client joining an access point's Wi-Fi. It is keyed on the two device
 * types, not on the connection type, because an access point's own uplink is
 * drawn as wireless too. Such a link needs no hub and does not take the access
 * point's port.
 */
export const isWifiAssociation = (a: HardwareType, b: HardwareType) =>
  (a === 'access_point' && WIFI_CLIENT_TYPES.has(b)) ||
  (b === 'access_point' && WIFI_CLIENT_TYPES.has(a));
