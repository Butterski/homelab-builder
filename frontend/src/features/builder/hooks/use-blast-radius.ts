import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTrafficReport } from '../../traffic/api/traffic';
import { useBuilderStore } from '../store/builder-store';
import { blastRadius, dnsServersFrom, type BlastResult } from '../lib/resilience/blast-radius';

/** What fails with the device chosen under "What if this fails?"; null while none is chosen. */
export function useBlastRadius(): BlastResult | null {
  const { failure, hardwareNodes, edges } = useBuilderStore(
    useShallow(state => ({ failure: state.blastRadius, hardwareNodes: state.hardwareNodes, edges: state.edges })),
  );
  const report = useTrafficReport(failure !== null).data;
  return useMemo(() => {
    if (!failure || !hardwareNodes.some(node => node.id === failure.nodeId)) return null;
    return blastRadius({ nodes: hardwareNodes, edges, dnsServers: dnsServersFrom(report) }, failure.nodeId);
  }, [failure, hardwareNodes, edges, report]);
}
