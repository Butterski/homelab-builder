import { useBuilderStore } from '@/features/builder/store/builder-store';
import { readPortConfig } from '@/features/builder/lib/port-config';
import { addressModeOf, type AddressMode } from '@/lib/address-mode';
import { defaultIPv6Mode } from '@/lib/ipv6';
import type { HardwareNode, HardwareSpec, HostInterface, IPv6Mode, NetworkPlan, PortSettings } from '@/types';
import { prunePlan } from './plan-rules';
import type { IPv6Settings } from '@/features/builder/api/builds';

// Every edit of the address plan goes through the builder store, and the
// builder's autosave persists it. Each write reads the device from the store
// as it is now, so an edit made elsewhere a moment ago is not overwritten.
// Nothing derived (`dhcp_pool`, `port_networks`) is written here.

/** The device as the store holds it now, or null when it may not be changed. */
function editableNode(nodeId: string): HardwareNode | null {
  const state = useBuilderStore.getState();
  // A review never touches the live graph (AGENTS.md pitfall 23), and a build
  // that is not loaded is not saved.
  if (state.proposalPreview || state.buildStatus !== 'ready') return null;
  return state.hardwareNodes.find(node => node.id === nodeId) ?? null;
}

/**
 * Sets how a device gets its address. Static keeps the address it has unless
 * another is given; leaving static changes the mode and nothing else. Absent
 * is auto, so auto removes the key. Routers have no mode.
 */
export function setNodeMode(nodeId: string, mode: AddressMode, ip?: string): void {
  const node = editableNode(nodeId);
  if (!node || node.type === 'router') return;
  const details: HardwareSpec = { ...node.details };
  if (mode === 'auto') delete details.address_mode;
  else details.address_mode = mode;
  const updates: Partial<HardwareNode> = { details };
  if (mode === 'static' && ip !== undefined) updates.ip = ip.trim();
  useBuilderStore.getState().updateHardware(nodeId, updates);
}

/**
 * Sets how a guest gets its address. A static guest keeps its address in
 * `static_ip`, mirrored in `ip`; the other modes drop `static_ip`, which would
 * otherwise read as static again.
 */
export function setGuestMode(hostId: string, vmId: string, mode: AddressMode, ip?: string): void {
  const vm = editableNode(hostId)?.vms?.find(guest => guest.id === vmId);
  if (!vm) return;
  const details: Record<string, unknown> = { ...vm.details };
  delete details.static_ip;
  delete details.address_mode;
  if (mode === 'static') {
    const address = (ip ?? vm.ip ?? '').trim();
    details.address_mode = 'static';
    details.static_ip = address;
    useBuilderStore.getState().updateVM(hostId, vmId, { ip: address, details });
    return;
  }
  if (mode !== 'auto') details.address_mode = mode;
  useBuilderStore.getState().updateVM(hostId, vmId, { details });
}

/**
 * Writes `ipv6_mode` and `ipv6_address` into a copy of `target`. A mode equal
 * to the default removes the key; the address is kept only with static, and
 * an empty address removes it (the plan's mirrored address applies).
 */
function withIPv6<T extends { ipv6_mode?: IPv6Mode; ipv6_address?: string }>(
  target: T,
  fallback: IPv6Mode,
  mode: IPv6Mode,
  address?: string,
): T {
  const next = { ...target };
  const kept = (address ?? next.ipv6_address ?? '').trim();
  delete next.ipv6_mode;
  delete next.ipv6_address;
  if (mode !== fallback) next.ipv6_mode = mode;
  if (mode === 'static' && kept) next.ipv6_address = kept;
  return next;
}

/** Sets how a device gets its IPv6 address, and its own address for static. */
export function setNodeIPv6(nodeId: string, mode: IPv6Mode, address?: string): void {
  const node = editableNode(nodeId);
  if (!node || node.type === 'router') return;
  const details = withIPv6({ ...node.details }, defaultIPv6Mode(addressModeOf(node.details)), mode, address);
  useBuilderStore.getState().updateHardware(nodeId, { details });
}

/** Sets how a guest gets its IPv6 address, and its own address for static. */
export function setGuestIPv6(hostId: string, vmId: string, mode: IPv6Mode, address?: string): void {
  const vm = editableNode(hostId)?.vms?.find(guest => guest.id === vmId);
  if (!vm) return;
  const onHostPorts = vm.type === 'container' && vm.details?.container_network !== 'macvlan';
  const details = withIPv6(
    { ...vm.details } as Record<string, unknown> & { ipv6_mode?: IPv6Mode; ipv6_address?: string },
    defaultIPv6Mode(addressModeOf(vm.details), onHostPorts),
    mode,
    address,
  );
  useBuilderStore.getState().updateVM(hostId, vmId, { details });
}

/** Sets how a host's extra NIC or BMC port gets its IPv6 address, in `host_ifaces[handle]`. */
export function setInterfaceIPv6(nodeId: string, handle: string, mode: IPv6Mode, address?: string): void {
  const node = editableNode(nodeId);
  if (!node) return;
  const current: HostInterface = { ...node.details?.host_ifaces?.[handle] };
  const iface = withIPv6(current, defaultIPv6Mode(current.mode ?? 'auto'), mode, address);
  const ifaces = { ...node.details?.host_ifaces };
  if (Object.keys(iface).length > 0) ifaces[handle] = iface;
  else delete ifaces[handle];
  const details: HardwareSpec = { ...node.details };
  if (Object.keys(ifaces).length > 0) details.host_ifaces = ifaces;
  else delete details.host_ifaces;
  useBuilderStore.getState().updateHardware(nodeId, { details });
}

/** Replaces the owner's plan of one network; an empty plan removes its entry. */
export function updateNetworkPlan(
  nodeId: string,
  key: string,
  change: (plan: NetworkPlan) => NetworkPlan,
): void {
  const node = editableNode(nodeId);
  if (!node) return;
  const plans = { ...node.details?.address_plan };
  const next = prunePlan(change({ ...plans[key] }));
  if (next) plans[key] = next;
  else delete plans[key];
  const details: HardwareSpec = { ...node.details };
  if (Object.keys(plans).length > 0) details.address_plan = plans;
  else delete details.address_plan;
  useBuilderStore.getState().updateHardware(nodeId, { details });
}

/** The gateway address and mask of a router's own LAN. */
export function setRouterLan(nodeId: string, ip: string, mask: string): void {
  const node = editableNode(nodeId);
  if (!node) return;
  // The server reads the mask from the details; a mask typed in the device's
  // form is sent beside them and replaces it on save, so both are kept equal.
  const details: HardwareSpec & { subnet_mask?: string } = { ...node.details, subnet_mask: mask };
  const updates: Partial<HardwareNode> = { ip, details };
  if (node.subnet_mask) updates.subnet_mask = mask;
  useBuilderStore.getState().updateHardware(nodeId, updates);
}

/** Switches DHCP of a router's or a NAT gateway's LAN. */
export function setLanDhcp(nodeId: string, enabled: boolean): void {
  const node = editableNode(nodeId);
  if (!node) return;
  useBuilderStore.getState().updateHardware(nodeId, {
    details: { ...node.details, dhcp_enabled: enabled },
  });
}

/** Changes the settings of one port of a router or firewall, keeping the others. */
export function updatePort(nodeId: string, handle: string, patch: Partial<PortSettings>): void {
  const node = editableNode(nodeId);
  if (!node) return;
  const settings: PortSettings = { ...readPortConfig(node.details)[handle], ...patch };
  if (!settings.dhcp) delete settings.dhcp;
  useBuilderStore.getState().updateHardware(nodeId, {
    details: {
      ...node.details,
      port_config: { ...node.details?.port_config, [handle]: settings },
    },
  });
}

/**
 * Sets how a host's extra NIC or BMC port gets its address, in
 * `details.host_ifaces[handle]`. Auto removes the mode and the address; an
 * entry left empty is removed. False when the write was refused.
 */
export function setInterfaceMode(nodeId: string, handle: string, mode: AddressMode, ip?: string): boolean {
  const node = editableNode(nodeId);
  if (!node) return false;
  const iface: HostInterface = { ...node.details?.host_ifaces?.[handle] };
  delete iface.mode;
  delete iface.ip;
  if (mode !== 'auto') iface.mode = mode;
  const address = (ip ?? node.details?.host_ifaces?.[handle]?.ip ?? '').trim();
  if (mode === 'static' && address) iface.ip = address;
  const ifaces = { ...node.details?.host_ifaces };
  if (Object.keys(iface).length > 0) ifaces[handle] = iface;
  else delete ifaces[handle];
  const details: HardwareSpec = { ...node.details };
  if (Object.keys(ifaces).length > 0) details.host_ifaces = ifaces;
  else delete details.host_ifaces;
  useBuilderStore.getState().updateHardware(nodeId, { details });
  return true;
}

/** The IPv6 settings without subnet ids of networks the address plan no longer has. */
export function withLiveSubnets(settings: IPv6Settings, networkIds: readonly string[]): IPv6Settings {
  if (!settings.subnets) return settings;
  const live = new Set(networkIds);
  const subnets = Object.fromEntries(Object.entries(settings.subnets).filter(([id]) => live.has(id)));
  const next: IPv6Settings = { ...settings, subnets };
  if (Object.keys(subnets).length === 0) delete next.subnets;
  return next;
}
