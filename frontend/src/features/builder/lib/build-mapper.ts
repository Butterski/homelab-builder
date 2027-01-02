import type { Edge, Node } from '@xyflow/react';
import type { HardwareNode, HardwareSpec, HardwareType } from '../../../types';
import type { Build } from '../api/builds';
import { flowNodesOf, repairClashes, settleRacks } from './rack/canvas';

export type FlowBuild = {
  hardwareNodes: HardwareNode[];
  nodes: Node[];
  edges: Edge[];
};

/** Details as the API stores them: an object, or the same as a JSON string. */
export function parseDetails(details: unknown): HardwareSpec {
  if (!details) return {};
  if (typeof details === 'string') {
    try {
      const parsed: unknown = JSON.parse(details);
      return parsed && typeof parsed === 'object' ? (parsed as HardwareSpec) : {};
    } catch {
      return {};
    }
  }
  return typeof details === 'object' ? (details as HardwareSpec) : {};
}

/**
 * Converts a build as the API returns it (relational nodes and edges) into the
 * canvas representation: the hardware list plus React Flow nodes and edges.
 */
/**
 * `repair` also repairs what a save would refuse in racks (repairClashes); the
 * builder leaves it out and repairs after the load, so the repair is saved.
 */
export function mapBuildToFlow(build: Build, options: { repair?: boolean } = {}): FlowBuild {
  const serverNodes = build.nodes || [];
  const serverEdges = build.edges || [];

  // A mounted device without a unit gets one, and stands on its units (settleRacks).
  const settled: HardwareNode[] = settleRacks(
    serverNodes.map(n => ({
      id: n.id,
      type: n.type as HardwareType,
      name: n.name,
      ip: n.ip,
      mac_address: n.mac_address,
      power_draw: n.power_draw || undefined,
      x: n.x || 0,
      y: n.y || 0,
      vms: n.virtual_machines || [],
      internal_components: n.internal_components || [],
      details: parseDetails(n.details),
      parent_id: n.parent_id || undefined,
    })),
  );

  const hardwareNodes = options.repair === false ? settled : repairClashes(settled);
  const nodes: Node[] = flowNodesOf(hardwareNodes);

  const edges: Edge[] = serverEdges.map(e => ({
    id: String(e.id || `${e.source_node_id}-${e.target_node_id}`),
    source: String(e.source_node_id),
    sourceHandle: e.source_handle || undefined,
    target: String(e.target_node_id),
    targetHandle: e.target_handle || undefined,
    type: 'custom',
    data: {
      ...(e.type === 'power'
        ? { connection_type: 'power' }
        : {
            connection_type: e.type || 'ethernet',
            speed: e.speed || '1 GbE',
            subnet: e.subnet || '',
            wireless_standard: e.wireless_standard || 'Wi-Fi 6',
            direction: e.direction || 'auto',
          }),
      ...(e.bends?.length ? { bends: e.bends } : {}),
    },
  }));

  return { hardwareNodes, nodes, edges };
}
