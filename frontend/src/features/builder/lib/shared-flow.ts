import type { Edge, Node } from '@xyflow/react';
import type { Build } from '../api/builds';
import { mapBuildToFlow } from './build-mapper';

/** A build as a canvas outside the builder draws it; racks sit behind the devices mounted in them. */
export function flowOfBuild(build: Build): { nodes: Node[]; edges: Edge[] } {
  const { nodes, edges } = mapBuildToFlow(build);
  return { nodes: nodes.map(node => (node.type === 'rack' ? { ...node, zIndex: -1 } : node)), edges };
}
