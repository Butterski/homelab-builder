import type { Edge, Node } from '@xyflow/react';
import {
  hasNetworkPorts,
  isComputeNode,
  isNetworkNode,
  isPowerSource,
  nodeHasDynamicPorts,
} from '../../../../lib/hardware-config';
import { addressModeLabel, addressModeOf } from '../../../../lib/address-mode';
import type { EdgePreferences, HardwareNode } from '../../../../types';
import { panelCard } from '../panel-card';
import { getNodePortCount } from '../port-count';
import {
  classicMountRect,
  classicSlotOf,
  mountOf,
  mountRect,
  panelHandles,
  rackBox,
  rackFaces,
  rackSpecOf,
} from '../rack/geometry';
import { facesOf, placeUnplaced, rackContents } from '../rack/occupancy';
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

let cardStyle: EdgePreferences['cards'] = 'panel';

/** Tells the guesses below which cards this account draws. The builder store calls it with its preferences. */
export function guessCardsAs(style: EdgePreferences['cards']): void {
  cardStyle = style;
}

/**
 * The size a card will have, for when React Flow has not measured it: a plan
 * that is not on screen yet, or the moment before the first paint. A front
 * panel says everything in the fewest rows when none is hidden, so that is
 * what a guess assumes.
 */
export function estimateNodeSize(node: HardwareNode): { width: number; height: number } {
  if (node.type === 'rack') {
    // Without its devices: the rear is drawn only when the owner asked for it.
    const spec = rackSpecOf(node.details);
    return rackBox(spec, rackFaces(spec, false));
  }
  if (cardStyle === 'classic') return classicCardSize(node);
  const { width, height } = panelCard(node, { isLine: true });
  return { width, height };
}

/**
 * The size of a classic card. It follows the blocks `classic-card.tsx` renders
 * and errs on the tall side, because a guess that is too small makes cards
 * overlap.
 */
export function classicCardSize(node: HardwareNode): { width: number; height: number } {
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

/**
 * Describes a canvas to the layout engine. A rack is as large as `rackBox` of
 * its settings and the faces its devices need; a device in it is its panel,
 * at `mountRect` of its mount, whatever was measured. A device that has no
 * unit takes the one the rack gives it (`placeUnplaced`); one that fits
 * nowhere is laid out as a card of its own. A classic rack is its column, and
 * a device in it its full card at its row (`classicMountRect`), no taller than
 * its units.
 */
export function buildLayoutGraph(cards: CanvasCard[], cables: CanvasCable[]): LayoutGraph {
  const types = new Map(cards.map(card => [card.hardware.id, card.hardware.type]));
  const racks = new Map<string, { card: CanvasCard; devices: CanvasCard[] }>();
  for (const card of cards) {
    if (card.hardware.type === 'rack') racks.set(card.hardware.id, { card, devices: [] });
  }
  for (const card of cards) {
    const rack = card.parentId ? racks.get(card.parentId) : undefined;
    rack?.devices.push(card);
  }
  /** What each rack and each of its devices is, as the canvas draws them. */
  const racked = new Map<string, Pick<LayoutNode, 'x' | 'y' | 'width' | 'height' | 'rack' | 'panel'>>();
  /** Devices whose rack has no unit for them: free cards, where they are drawn now. */
  const loose = new Map<string, { x: number; y: number }>();
  /** Cards in a classic rack: where its rows put them, and how tall they may be drawn. */
  const classic = new Map<string, { x: number; y: number; maxHeight: number }>();
  for (const { card, devices } of racks.values()) {
    const spec = rackSpecOf(card.hardware.details);
    if (spec.style === 'classic') {
      // The classic column: its cards are full cards at their rows, as wide as
      // they are (a wide one sticks out), and its cables are card cables.
      racked.set(card.hardware.id, { x: card.x, y: card.y, ...rackBox(spec, ['front']) });
      for (const device of devices) {
        const { hardware } = device;
        const rect = classicMountRect(
          classicSlotOf(hardware.details, device.y),
          mountOf(hardware.type, hardware.details, 'classic').units,
        );
        classic.set(hardware.id, { x: rect.x, y: rect.y, maxHeight: rect.height });
      }
      continue;
    }
    const faces = facesOf(spec, devices.map(device => device.hardware));
    racked.set(card.hardware.id, { x: card.x, y: card.y, ...rackBox(spec, faces), rack: { spec, faces } });
    const contents = rackContents(
      spec,
      devices.map(device => ({ id: device.hardware.id, name: device.hardware.name, type: device.hardware.type, details: device.hardware.details })),
    );
    const given = placeUnplaced(spec, contents);
    for (const device of devices) {
      const id = device.hardware.id;
      const mount = contents.mounts.get(id);
      const slot = mount?.slot ?? given.get(id);
      if (!mount || slot === undefined) {
        loose.set(id, { x: card.x + device.x, y: card.y + device.y });
        continue;
      }
      const placed = { ...mount, slot };
      const rect = mountRect(spec, faces, placed);
      if (!rect) continue;
      racked.set(id, {
        ...rect,
        panel: { mount: placed, handles: panelHandles(device.hardware.type, device.hardware.details, placed, rect) },
      });
    }
  }

  const nodes: LayoutNode[] = cards.map(card => {
    const hardware = card.hardware;
    const guess = estimateNodeSize(hardware);
    const fixed = racked.get(hardware.id);
    const free = loose.get(hardware.id);
    const column = classic.get(hardware.id);
    const height = card.measured?.height ?? guess.height;
    return {
      id: hardware.id,
      type: hardware.type,
      name: hardware.name,
      x: column?.x ?? free?.x ?? card.x,
      y: column?.y ?? free?.y ?? card.y,
      width: card.measured?.width ?? guess.width,
      height: column ? Math.min(height, column.maxHeight) : height,
      estimated: !fixed && !(card.measured?.width && card.measured?.height),
      parentId: free ? undefined : card.parentId,
      ports: portCount(hardware),
      spreadPorts: nodeHasDynamicPorts(hardware.type),
      zoneRoot: isZoneRoot(hardware),
      powerInputs: powerInputCount(hardware.type, hardware.details),
      powerOutputs: powerOutputCount(hardware.type, hardware.details),
      networkPorts: hasNetworkPorts(hardware.type),
      ...fixed,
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
