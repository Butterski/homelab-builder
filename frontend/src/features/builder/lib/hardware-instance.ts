import type { HardwareComponent, HardwareNode, HardwareSpec, HostInterface } from '../../../types';
import { remapVirtualEndpoints } from './virtual-network';
import { randomUUID } from '../../../lib/uuid';
import { withoutAssetLink } from '../../../lib/asset-link';
import { componentQuantity, storagePoolsOf } from './storage';

// Blueprint and copied nodes carry VM/component IDs that already exist elsewhere or
// are not UUIDs. The backend replaces non-UUID IDs on save, so the IPs it assigns
// could never be matched back onto local VMs. Every placed node gets its own IDs.
export function withFreshChildIds(node: HardwareNode): HardwareNode {
  const vmIds = new Map<string, string>();
  const vms = (node.vms ?? []).map(vm => {
    const id = randomUUID();
    if (!vmIds.has(vm.id)) vmIds.set(vm.id, id);
    return { ...vm, id };
  });
  const componentIds = new Map<string, string>();
  const internal_components = (node.internal_components ?? []).map(component => {
    const id = randomUUID();
    if (!componentIds.has(component.id)) componentIds.set(component.id, id);
    return { ...component, id };
  });
  const network = node.details?.virtual_network;
  const pools = storagePoolsOf(node);
  const details: HardwareSpec | undefined =
    network || pools.length > 0
      ? {
          ...node.details,
          ...(network ? { virtual_network: remapVirtualEndpoints(network, vmIds) } : {}),
          ...(pools.length > 0
            ? {
                storage_pools: pools.map(pool => ({
                  ...pool,
                  disks: pool.disks.map(id => componentIds.get(id) ?? id),
                })),
              }
            : {}),
        }
      : node.details;

  return { ...node, vms, internal_components, ...(details !== node.details ? { details } : {}) };
}

/**
 * A copy of a device as another device (pitfall 39): no link to the owner's
 * inventory, no MAC or fixed address on its interfaces. A pooled disk that stood
 * for N owned disks becomes N disks, so its pools keep their size and layout.
 */
export function asCopiedDevice(node: HardwareNode): HardwareNode {
  const pooled = new Set(storagePoolsOf(node).flatMap(pool => pool.disks));
  const split = new Map<string, string[]>();
  const internal_components: HardwareComponent[] = [];
  for (const component of node.internal_components ?? []) {
    const details = component.details ? withoutAssetLink(component.details) : component.details;
    const quantity = componentQuantity(component.details);
    if (component.type !== 'disk' || quantity === 1 || !pooled.has(component.id)) {
      internal_components.push({ ...component, details });
      continue;
    }
    // The stored draw is that of all the units: each copy carries its share.
    const draw = Number(component.power_draw) || 0;
    const ids: string[] = [];
    for (let i = 0; i < quantity; i++) {
      const id = randomUUID();
      ids.push(id);
      internal_components.push({ ...component, id, details, power_draw: draw / quantity });
    }
    split.set(component.id, ids);
  }

  const details: HardwareSpec = withoutAssetLink({ ...node.details });
  // The copy has no address of its own: a static mode without one is refused on save.
  if (details.address_mode === 'static') delete details.address_mode;
  delete details.ipv6_address;
  if (split.size > 0) {
    details.storage_pools = storagePoolsOf(node).map(pool => ({
      ...pool,
      disks: pool.disks.flatMap(id => split.get(id) ?? [id]),
    }));
  }
  if (details.host_ifaces) {
    const ifaces: Record<string, HostInterface> = {};
    for (const [handle, iface] of Object.entries(details.host_ifaces)) {
      const rest: HostInterface = { ...iface };
      delete rest.mac;
      delete rest.ip;
      delete rest.ipv6_address;
      if (rest.mode === 'static') delete rest.mode;
      if (Object.keys(rest).length > 0) ifaces[handle] = rest;
    }
    if (Object.keys(ifaces).length > 0) details.host_ifaces = ifaces;
    else delete details.host_ifaces;
  }
  return { ...node, ip: '', details, internal_components };
}
