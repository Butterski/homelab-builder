import type { HardwareType } from '../../../../types';
import type { PlacedMount } from '../rack/cables';
import type { PanelHandle, RackFace, RackSpec } from '../rack/geometry';

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** How a link is carried. A power feed runs from a socket of a UPS, PDU or outlet to a power input. */
export type Medium = 'ethernet' | 'wireless' | 'vpn' | 'power';

/**
 * Which edge a cable is attached to: on a card the uplink handle is on top and
 * the ports below; a cable to a device in a rack leaves the rack on its left or
 * right edge.
 */
export type Side = 'top' | 'bottom' | 'left' | 'right';

export type LayoutStyle = 'hierarchy' | 'compact';

/** A card or a rack as the layout sees it. Positions are canvas coordinates. */
export interface LayoutNode {
  id: string;
  type: HardwareType;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** True when the size is a guess because the card has not been measured yet. */
  estimated: boolean;
  /** The rack this device sits in. Its x and y are then relative to the rack. */
  parentId?: string;
  /** Number of ports along the bottom edge; 1 for devices with a single port. */
  ports: number;
  /** Hubs spread their ports along the edge; other devices have one in the middle. */
  spreadPorts: boolean;
  /** Everything behind this device is drawn inside one zone outline (NAT, firewall). */
  zoneRoot: boolean;
  /** Power inputs on the top edge, one per power supply. Default 0. */
  powerInputs?: number;
  /** Sockets on the bottom edge of a UPS, PDU or outlet. Default 0. */
  powerOutputs?: number;
  /** Whether the card has the uplink and ethernet ports; power sources do not. Default true. */
  networkPorts?: boolean;
  /** A rack: its settings and the faces it is drawn with. Its size is `rackBox` of them. */
  rack?: { spec: RackSpec; faces: RackFace[] };
  /**
   * A device mounted in its rack: where, and its handles relative to the panel.
   * Its x, y, width and height are then `mountRect` of that mount.
   */
  panel?: { mount: PlacedMount; handles: PanelHandle[] };
}

export interface LayoutEdge {
  id: string;
  source: string;
  target: string;
  /** Handle ids as React Flow stores them: `target-0` is the top, `ethN` a port, `pwr-in-N`/`pwr-out-N` power. */
  sourceHandle: string;
  targetHandle: string;
  medium: Medium;
}

export interface LayoutGraph {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
}

/**
 * How the canvas draws cables, as far as the layout has to leave room for it:
 * `lanes` side by side, `bundles` as one thick cable where they run together,
 * `tags` as labels that hang from both ports, `direct` as lines that may share
 * their way.
 */
export type CableMode = 'lanes' | 'bundles' | 'direct' | 'tags';

export interface LayoutOptions {
  style: LayoutStyle;
  /** Default `direct`. */
  cables?: CableMode;
}

/** What a layout looks like in numbers. All of it is computed from the routes the canvas draws. */
export interface LayoutMetrics {
  /** Pairs of cards or racks that overlap. */
  overlaps: number;
  /** Places where two cables of the tree cross each other. The layout keeps this at zero. */
  treeCrossings: number;
  /**
   * Crossings no arrangement of the cards settles: those of a secondary link (a
   * UPS feed, a second uplink, a tunnel, a cable that closes a loop), and those
   * inside a rack between cables of that rack.
   */
  otherCrossings: number;
  /** Cards a tree cable runs over. The layout keeps this at zero. */
  treeCableHits: number;
  /** Cards a secondary link runs over. */
  otherCableHits: number;
  /** Cables React Flow has to route around a card because their ends are too close or reversed. */
  wrappedCables: number;
  bounds: Rect;
  /** Total length of all cables, in pixels. */
  cableLength: number;
}

export interface LayoutResult {
  /** New positions of top-level nodes. Devices in a rack keep their place in it. */
  positions: Array<{ id: string; x: number; y: number }>;
  metrics: LayoutMetrics;
  /** True when a size was guessed; running the layout again after the first paint is exact. */
  usedEstimates: boolean;
}
