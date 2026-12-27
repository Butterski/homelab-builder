import type { HardwareNode, HardwareType } from '../../../types';
import { canNodeConnectToAny, isWifiAssociation } from '../../../lib/hardware-config';
import { isPowerHandle, normalizePowerConnection } from './power-ports';
import { isSecondaryHandle } from './interface-handles';

// The rules for drawing a link on the canvas. The backend applies the same
// rules on save (build_service.go: validateEdgeEndpoints).

export interface LinkEnd {
  source: string | null;
  target: string | null;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

/** The devices that may connect to the Internet node (build_service.go mirrors it). */
const INTERNET_PEERS = new Set<HardwareType>(['modem', 'router', 'firewall', 'vps', 'server_v2']);

type ConnectionCheck = { ok: true } | { ok: false; message?: string };

/**
 * The connection type a link between two device types must have, or null when
 * the user may choose. A Wi-Fi client is always wireless; a LAN table is cabled.
 */
export function requiredConnectionType(
  a: HardwareType | undefined,
  b: HardwareType | undefined,
): 'wireless' | 'ethernet' | null {
  if (!a || !b) return null;
  if (isWifiAssociation(a, b)) return 'wireless';
  if (a === 'lan_table' || b === 'lan_table') return 'ethernet';
  if (a === 'internet' || b === 'internet') return 'ethernet';
  return null;
}

/** Decides whether a new link may be drawn. A missing message means "refuse silently". */
export function checkConnection(
  connection: LinkEnd,
  nodes: HardwareNode[],
  edges: LinkEnd[],
  options: { ignoreLoops?: boolean } = {},
): ConnectionCheck {
  if (!connection.source || !connection.target || connection.source === connection.target) {
    return { ok: false };
  }
  const types = new Map(nodes.map(node => [node.id, node.type]));
  const sourceType = types.get(connection.source);
  const targetType = types.get(connection.target);
  if (!sourceType || !targetType) return { ok: false };

  const power = isPowerHandle(connection.sourceHandle) || isPowerHandle(connection.targetHandle);
  if (power) return checkPowerConnection(connection, edges);

  if (sourceType === 'internet' || targetType === 'internet') {
    const other = sourceType === 'internet' ? targetType : sourceType;
    if (!INTERNET_PEERS.has(other)) {
      return { ok: false, message: 'Connect the Internet to a modem, router, firewall or VPS.' };
    }
  }

  const wifiClient = isWifiAssociation(sourceType, targetType);

  // An existing power cable never takes a network port, and a Wi-Fi client
  // never takes the access point's port: it carries the uplink.
  const takesPort = (edge: LinkEnd, nodeId: string) => {
    if (isPowerEdge(edge)) return false;
    const a = edge.source ? types.get(edge.source) : undefined;
    const b = edge.target ? types.get(edge.target) : undefined;
    if (!a || !b) return true;
    return !(types.get(nodeId) === 'access_point' && isWifiAssociation(a, b));
  };
  const handleInUse = (nodeId: string, handle: string | null | undefined) =>
    edges.some(
      edge =>
        takesPort(edge, nodeId) &&
        ((edge.source === nodeId && edge.sourceHandle === handle) ||
          (edge.target === nodeId && edge.targetHandle === handle)),
    );

  // Each physical port carries one cable. Wi-Fi clients all hang off the
  // access point's one port.
  const skipSource = wifiClient && sourceType === 'access_point';
  const skipTarget = wifiClient && targetType === 'access_point';
  if (!skipSource && handleInUse(connection.source, connection.sourceHandle)) {
    return { ok: false, message: 'Source port is already in use.' };
  }
  if (!skipTarget && handleInUse(connection.target, connection.targetHandle)) {
    return { ok: false, message: 'Target port is already in use.' };
  }

  for (const [nodeId, type] of [
    [connection.source, sourceType],
    [connection.target, targetType],
  ] as const) {
    if (type !== 'lan_table') continue;
    const hasUplink = edges.some(
      edge => !isPowerEdge(edge) && (edge.source === nodeId || edge.target === nodeId),
    );
    if (hasUplink) {
      return { ok: false, message: 'A LAN table has one uplink. Remove the existing one first.' };
    }
  }

  // A host's extra NIC or BMC port joins another network, or the same switch a
  // second time: neither closes a switching loop.
  const secondary = isSecondaryHandle(connection.sourceHandle) || isSecondaryHandle(connection.targetHandle);
  if (!options.ignoreLoops && !secondary) {
    const adjacency = new Map<string, Set<string>>();
    for (const edge of edges) {
      if (!edge.source || !edge.target || isPowerEdge(edge) || isSecondaryEdge(edge)) continue;
      // The Internet is not a LAN: two lines or a VPN between sites close no loop through it.
      if (types.get(edge.source) === 'internet' || types.get(edge.target) === 'internet') continue;
      if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set());
      if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set());
      adjacency.get(edge.source)!.add(edge.target);
      adjacency.get(edge.target)!.add(edge.source);
    }
    const visited = new Set<string>([connection.source]);
    const queue = [connection.source];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === connection.target) {
        return { ok: false, message: 'Connection would create a loop.' };
      }
      for (const neighbor of adjacency.get(current) ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
  }

  // Devices connect through a hub (switch, router, modem, ...). A client on an
  // access point's Wi-Fi is the one exception.
  if (!wifiClient && !canNodeConnectToAny(sourceType) && !canNodeConnectToAny(targetType)) {
    const table = sourceType === 'lan_table' || targetType === 'lan_table';
    return {
      ok: false,
      message: table
        ? 'A LAN table plugs into a switch or router.'
        : 'Devices generally must connect through a network hub (Switch, Router, Modem, etc).',
    };
  }

  return { ok: true };
}

const isPowerEdge = (edge: LinkEnd) =>
  isPowerHandle(edge.sourceHandle) || isPowerHandle(edge.targetHandle);

const isSecondaryEdge = (edge: LinkEnd) =>
  isSecondaryHandle(edge.sourceHandle) || isSecondaryHandle(edge.targetHandle);

/**
 * A power cable runs from a free socket to a free power input, and power
 * never flows back into the device it came from.
 */
function checkPowerConnection(connection: LinkEnd, edges: LinkEnd[]): ConnectionCheck {
  const cable = normalizePowerConnection({
    source: connection.source!,
    target: connection.target!,
    sourceHandle: connection.sourceHandle ?? null,
    targetHandle: connection.targetHandle ?? null,
  });
  if (!cable) return { ok: false, message: 'A power cable runs from a socket to a power input.' };

  const feeds = edges.filter(isPowerEdge);
  if (feeds.some(e => e.source === cable.source && e.sourceHandle === cable.sourceHandle)) {
    return { ok: false, message: 'That socket is already in use.' };
  }
  if (feeds.some(e => e.target === cable.target && e.targetHandle === cable.targetHandle)) {
    return { ok: false, message: 'That power input is already plugged in.' };
  }

  // Follow the power downstream from the device being fed; reaching the
  // socket's own device closes a loop.
  const visited = new Set<string>([cable.target]);
  const queue = [cable.target];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === cable.source) {
      return { ok: false, message: 'That power cable would loop back into itself.' };
    }
    for (const edge of feeds) {
      if (edge.source === current && edge.target && !visited.has(edge.target)) {
        visited.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return { ok: true };
}
