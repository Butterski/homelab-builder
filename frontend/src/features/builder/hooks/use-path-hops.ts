import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBuilderStore } from '../store/builder-store';
import { findPath } from '../lib/path';

const NO_HOPS: ReadonlySet<string> = new Set();

/**
 * The ids of the hops of the open path, for the canvas marks; none while a
 * proposal or a version comparison is reviewed, as the canvas then shows another graph.
 */
export function usePathHopIds(): ReadonlySet<string> {
  const { pathTool, hardwareNodes, edges, reviewing } = useBuilderStore(
    useShallow(state => ({
      pathTool: state.pathTool,
      hardwareNodes: state.hardwareNodes,
      edges: state.edges,
      reviewing: state.proposalPreview !== null,
    })),
  );
  return useMemo(() => {
    if (reviewing || !pathTool?.toId) return NO_HOPS;
    const result = findPath(hardwareNodes, edges, pathTool.fromId, pathTool.toId);
    return new Set(result?.hops.map(hop => hop.nodeId) ?? []);
  }, [pathTool, hardwareNodes, edges, reviewing]);
}
