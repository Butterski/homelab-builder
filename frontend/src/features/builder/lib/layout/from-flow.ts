import type { Edge, Node } from '@xyflow/react';
import {
  hasNetworkPorts,
  isComputeNode,
  isNetworkNode,
  isPowerSource,
  nodeHasDynamicPorts,
} from '../../../../lib/hardware-config';
import { addressModeLabel, addressModeOf } from '../../../../lib/address-mode';
import type { HardwareNode } from '../../../../types';
import { RACK_WIDTH_PX, rackHeightPx } from '../../components/rack-node-constants';
import { getNodePortCount } from '../port-count';
import { powerInputCount, powerOutputCount } from '../power-ports';
import type { LayoutEdge, LayoutGraph, LayoutNode, Medium } from './types';
import { TOP_HANDLE } from './units';

/** A card on the canvas, with what the layout needs to know about it. */
interface CanvasCard {
  hardware: HardwareNode;
  x: number;
  y: number;
  /** What React Flow measured, when it has. */
  measured?: { width?: number; height?: number };
  parentId?: string;
}

/** A cable on the canvas. */
interface CanvasCable {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  /** ethernet, wireless, vpn or power. */
  type?: string;
}

const CARD_WIDTH = 220;
const CARD_WIDTH_WITH_GUESTS = 244;
/** A hub's card grows with its ports from this width on. */
const PORTS_WIDEN_FROM = 192;
const PORT_PITCH = 16;

function portCount(node: HardwareNode): number {
  if (!nodeHasDynamicPorts(node.type)) return 1;
  return Math.max(1, getNodePortCount(node.type, node.details?.ports));
}

/**
 * The size a card will have, for when React Flow has not measured it: a plan
 * that is not on screen yet, or the moment before the first paint. It follows
 * the blocks `hardware-node.tsx` renders and errs on the tall side, because a
 * guess that is too small makes cards overlap.
 */
export function estimateNodeSize(node: HardwareNode): { width: number; height: number } {
  if (node.type === 'rack') {
    return { width: RACK_WIDTH_PX, height: rackHeightPx(Number(node.details?.rack_size)) };
  }

  const details = node.details ?? {};
  const guests = node.vms?.length ?? 0;
  const components = node.internal_components?.length ?? 0;
  const base = guests > 0 || components > 0 ? CARD_WIDTH_WITH_GUESTS : CARD_WIDTH;
  const source = isPowerSource(node.type);
  const byPorts =
    (nodeHasDynamicPorts(node.type) ? portCount(node) * PORT_PITCH : 0) +
    (source ? powerOutputCount(node.type, details) * PORT_PITCH : 0);
  const width = byPorts > PORTS_WIDEN_FROM ? Math.max(base, byPorts) : base;

  const networked = isNetworkNode(node.type);
  // A router hosts services but is no compute host: no pool, load, virtual network or drop hint.
  const compute = isComputeNode(node.type);
  // The card names a mode that has no address (DHCP, None) where an address would stand.
  const addressLabel =
    networked && node.type !== 'router' ? addressModeLabel(addressModeOf(details)) : null;
  const hasBody =
    compute ||
    !networked ||
    !!details.model ||
    components > 0 ||
    guests > 0 ||
    !!details.cpu ||
    !!details.ram ||
    !!details.storage ||
    !!node.ip ||
    !!addressLabel;

  let height = 58; // header: name, type pill, status light
  if (hasBody) {
    const blocks: number[] = [];
    if (details.model) blocks.push(14);
    if (node.type === 'lan_table') blocks.push(78);
    if (source) blocks.push(52); // load and sockets
    if (networked) {
      let cells = 1; // address
      if (details.lan_gateway_ip) cells += details.lan_subnet ? 2 : 1;
      if (compute && node.ip) cells += 1; // container pool
      if (details.dhcp_pool) cells += 1;
      if (
        details.nat_enabled ||
        details.firewall_enabled ||
        details.routing_enabled ||
        details.network_zone
      ) {
        cells += 1;
      }
      if (node.type === 'vps') cells += 1;
      blocks.push(cells * 26);
    }
    if (node.type === 'server_v2') blocks.push(24);
    const specs = [details.cpu, details.ram, details.storage, details.ports].filter(Boolean).length;
    if (specs > 0) blocks.push(Math.ceil(specs / 2) * 28);
    if (compute && guests > 0) {
      const resources = (details.cpu || details.ram ? 68 : 0) + (details.storage ? 34 : 0);
      if (resources > 0) blocks.push(resources);
    }
    if (components > 0) blocks.push(32 + components * 42);
    if (compute) blocks.push(40); // virtual network button
    if (guests > 0) blocks.push(34 + Math.min(guests * 42, 144));
    if (compute && guests === 0 && components === 0) blocks.push(20);
    height += 24 + blocks.reduce((sum, block) => sum + block, 0) + Math.max(0, blocks.length - 1) * 10;
  }
  return { width, height: Math.ceil(height / 10) * 10 };
}

/** A device that puts everything behind it into its own address space: the canvas outlines that branch. */
function isZoneRoot(node: HardwareNode): boolean {
  const details = node.details ?? {};
  const routes =
    (node.type === 'server_v2' || node.type === 'vps' || node.type === 'firewall') &&
    !!details.dhcp_enabled &&
    !!details.routing_enabled;
  return !!details.nat_enabled || !!details.firewall_enabled || node.type === 'firewall' || routes;
}

function mediumOf(cable: CanvasCable): Medium {
  if (cable.type === 'wireless' || cable.type === 'vpn' || cable.type === 'power') return cable.type;
  return 'ethernet';
}

/** Describes a canvas to the layout engine. */
export function buildLayoutGraph(cards: CanvasCard[], cables: CanvasCable[]): LayoutGraph {
  const types = new Map(cards.map(card => [card.hardware.id, card.hardware.type]));
  const nodes: LayoutNode[] = cards.map(card => {
    const hardware = card.hardware;
    const guess = estimateNodeSize(hardware);
    const rack = hardware.type === 'rack';
    // A rack's size follows from its height in units; what was measured can be
    // older than the last edit of that field.
    const width = rack ? guess.width : card.measured?.width;
    const height = rack ? guess.height : card.measured?.height;
    return {
      id: hardware.id,
      type: hardware.type,
      name: hardware.name,
      x: card.x,
      y: card.y,
      width: width ?? guess.width,
      height: height ?? guess.height,
      estimated: !rack && !(card.measured?.width && card.measured?.height),
      parentId: card.parentId,
      ports: portCount(hardware),
      spreadPorts: nodeHasDynamicPorts(hardware.type),
      zoneRoot: isZoneRoot(hardware),
      powerInputs: powerInputCount(hardware.type, hardware.details),
      powerOutputs: powerOutputCount(hardware.type, hardware.details),
      networkPorts: hasNetworkPorts(hardware.type),
    };
  });
  const edges: LayoutEdge[] = cables
    .filter(cable => types.has(cable.source) && types.has(cable.target))
    .map(cable => ({
      id: cable.id,
      source: cable.source,
      target: cable.target,
      sourceHandle: cable.sourceHandle || 'eth0',
      targetHandle: cable.targetHandle || TOP_HANDLE,
      medium: mediumOf(cable),
    }));
  return { nodes, edges };
}

/** The live canvas, as React Flow and the builder store hold it. */
export function layoutGraphFromFlow(
  nodes: Node[],
  edges: Edge[],
  hardwareNodes: HardwareNode[],
): LayoutGraph {
  const hardware = new Map(hardwareNodes.map(node => [node.id, node]));
  const cards: CanvasCard[] = [];
  for (const node of nodes) {
    if (node.type !== 'hardware' && node.type !== 'rack') continue;
    const device = hardware.get(node.id) ?? (node.data as unknown as HardwareNode | undefined);
    if (!device?.type) continue;
    cards.push({
      hardware: { ...device, id: node.id },
      x: node.position.x,
      y: node.position.y,
      measured: node.measured,
      parentId: node.parentId,
    });
  }
  return buildLayoutGraph(
    cards,
    edges.map(edge => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      type: edge.data?.connection_type as string | undefined,
    })),
  );
}
