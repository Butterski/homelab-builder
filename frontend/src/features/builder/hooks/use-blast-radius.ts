import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTrafficReport } from '../../traffic/api/traffic';
import { useBuilderStore } from '../store/builder-store';
import { blastRadius, dnsServersFrom, type BlastResult } from '../lib/resilience/blast-radius';

/**
 * What fails with the device chosen under "What if this fails?"; null while
 * none is chosen, and while a proposal or a version comparison is reviewed:
 * the canvas then shows another graph than the one the failure is about.
 */
export function useBlastRadius(): BlastResult | null {
  const { chosen, hardwareNodes, edges, reviewing } = useBuilderStore(
    useShallow(state => ({
      chosen: state.blastRadius,
      hardwareNodes: state.hardwareNodes,
      edges: state.edges,
      reviewing: state.proposalPreview !== null,
    })),
  );
  const failure = reviewing ? null : chosen;
  const report = useTrafficReport(failure !== null).data;
  return useMemo(() => {
    if (!failure || !hardwareNodes.some(node => node.id === failure.nodeId)) return null;
    return blastRadius({ nodes: hardwareNodes, edges, dnsServers: dnsServersFrom(report) }, failure.nodeId);
  }, [failure, hardwareNodes, edges, report]);
}
