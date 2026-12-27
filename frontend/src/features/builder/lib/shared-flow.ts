import type { Edge, Node } from '@xyflow/react';
import type { Build } from '../api/builds';
import { mapBuildToFlow } from './build-mapper';
import { cableBadges, withCableBadges } from './cable-badges';
import { wanDevices } from './wan';
import { rackFills } from './rack-slots';

/**
 * A build as a canvas outside the builder draws it: racks sit behind the devices
 * mounted in them and show what is mounted, the device on the provider's line
 * shows it, and cables carry their line and bond badges, as on the builder's canvas.
 */
export function flowOfBuild(build: Build): { nodes: Node[]; edges: Edge[] } {
  const { hardwareNodes, nodes, edges } = mapBuildToFlow(build);
  const lines = new Set(wanDevices(hardwareNodes, edges).map(device => device.id));
  const racks = rackFills(hardwareNodes);
  return {
    nodes: nodes.map(node =>
      node.type === 'rack'
        ? { ...node, zIndex: -1, data: { ...node.data, usedU: 0, heatBtu: 0, ...racks.get(node.id) } }
        : lines.has(node.id)
          ? { ...node, data: { ...node.data, isLine: true } }
          : node,
    ),
    edges: withCableBadges(edges, cableBadges(hardwareNodes, edges)),
  };
}
