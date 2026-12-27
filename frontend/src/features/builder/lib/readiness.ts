import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../types';
import { isComputeNode, isNetworkNode, isPowerSource } from '../../../lib/hardware-config';
import { addressModeLabel, addressModeOf } from '../../../lib/address-mode';
import type { BackupReport } from '../../backups/api/backups';
import { getVmResourceUsage, hostStorageGb } from './resource-usage';
import { networkHasLoop } from './network-loop';
import { isGatewayNode } from './gateways';
import { isPowerEdge, poeFeeds } from './poe-feeds';
import { POWER_IN_PREFIX, powerHandleIndex, powerInputCount } from './power-ports';
import type { Spof } from './resilience/blast-radius';

export type ReadinessSectionId = 'topology' | 'addressing' | 'capacity' | 'power' | 'resilience' | 'deployment';

export type ReportSection = {
  id: ReadinessSectionId;
  label: string;
  score: number;
  message: string;
};

export type ActionItem = {
  label: string;
  tone: 'critical' | 'warning' | 'info' | 'success';
  nodeId?: string;
  /** The action is about a single point of failure: "What if it fails?" shows it on the canvas. */
  failure?: true;
};

export type ReportStats = {
  totalNodes: number;
  networkNodes: number;
  computeNodes: number;
  vmCount: number;
  edgeCount: number;
  totalPowerWatts: number;
  cpuCapacity: number;
  usedCpu: number;
  ramCapacityMb: number;
  usedRamMb: number;
  storageCapacityGb: number;
  usedStorageGb: number;
  missingIPCount: number;
  orphanCount: number;
  validationErrorCount: number;
  validationWarningCount: number;
};

export type ReadinessReport = {
  score: number;
  grade: string;
  tone: 'success' | 'warning' | 'critical';
  headline: string;
  sections: ReportSection[];
  actions: ActionItem[];
  stats: ReportStats;
};

export type ReadinessInput = {
  hardwareNodes: HardwareNode[];
  edges: Edge[];
  validationIssues: HardwareNodeValidationIssue[];
  spofs: Spof[];
  /** The backup report; null when none was loaded, 'failed' when the request failed. */
  backups: BackupReport | 'failed' | null;
  /**
   * Simple mode: the account sees no power cables and no backup plan, so the
   * report neither scores nor asks for them.
   */
  simple?: boolean;
};

const MAX_ACTIONS = 8;

const isAddressIssue = (issue: HardwareNodeValidationIssue) => !issue.code || issue.code.startsWith('address');
const isPowerIssue = (issue: HardwareNodeValidationIssue) =>
  !!issue.code && /^(power_|poe_|ups_)/.test(issue.code);

/** The readiness section a validation issue belongs to, by its code. */
export function issueSection(issue: HardwareNodeValidationIssue): ReadinessSectionId {
  const code = issue.code ?? '';
  if (code.startsWith('address')) return 'addressing';
  if (/^(power_|poe_|ups_)/.test(code)) return 'power';
  if (code.startsWith('backup_') || code.startsWith('pool_')) return 'resilience';
  return 'topology';
}

function parseSpecNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string') return 0;
  const match = value.match(/\d+(\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function normalizeRamMb(value: unknown): number {
  const numeric = parseSpecNumber(value);
  if (numeric === 0) return 0;
  return numeric < 1024 ? numeric * 1024 : numeric;
}

function reachableFromGateways(gatewayIds: string[], nodeIds: Set<string>, edges: Edge[]) {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    (adjacency.get(edge.source) ?? adjacency.set(edge.source, []).get(edge.source)!).push(edge.target);
    (adjacency.get(edge.target) ?? adjacency.set(edge.target, []).get(edge.target)!).push(edge.source);
  }
  const reachable = new Set<string>(gatewayIds);
  const queue = [...gatewayIds];
  for (let i = 0; i < queue.length; i++) {
    for (const next of adjacency.get(queue[i]) ?? []) {
      if (reachable.has(next)) continue;
      reachable.add(next);
      queue.push(next);
    }
  }
  return reachable;
}

function clampScore(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function summarizeResourceUsage(used: number, capacity: number) {
  if (capacity <= 0) return 0;
  return Math.round((used / capacity) * 100);
}

const connectionType = (edge: Edge) => (edge.data as { connection_type?: string } | undefined)?.connection_type;

/**
 * Who powers each device: the sources its plugged inputs end on, and the PSE of a
 * PoE device (PoEFeeds of backend/internal/wiring/poe.go).
 */
function powerFeeds(nodes: HardwareNode[], edges: Edge[]) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const plugged = new Map<string, string[]>();
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target) || !isPowerEdge(edge)) continue;
    const targetIsInput = powerHandleIndex(edge.targetHandle, POWER_IN_PREFIX) >= 0;
    const [consumer, feeder] = targetIsInput ? [edge.target, edge.source] : [edge.source, edge.target];
    const list = plugged.get(consumer) ?? [];
    list.push(feeder);
    plugged.set(consumer, list);
  }
  return { byId, plugged, pse: poeFeeds(nodes, edges) };
}

function powerSummary(nodes: HardwareNode[], edges: Edge[]) {
  const { byId, plugged, pse } = powerFeeds(nodes, edges);
  const memo = new Map<string, boolean>();
  // Whether a device's power reaches a UPS: up through its sockets' owners (PDUs), or its PSE's chain.
  const onUps = (id: string, seen: Set<string>): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return false;
    seen.add(id);
    const feeders = [...(plugged.get(id) ?? [])];
    const feeder = pse.get(id);
    if (feeder) feeders.push(feeder);
    const result = feeders.some(f => byId.get(f)?.type === 'ups' || onUps(f, seen));
    memo.set(id, result);
    return result;
  };
  const needs = nodes.filter(
    node =>
      !isPowerSource(node.type) &&
      node.type !== 'internet' &&
      (powerInputCount(node.type, node.details) > 0 || node.details?.poe_powered === true),
  );
  const fed = needs.filter(node => (plugged.get(node.id)?.length ?? 0) > 0 || pse.has(node.id));
  const protectedCount = fed.filter(node => onUps(node.id, new Set())).length;
  return { needs: needs.length, fed: fed.length, protected: protectedCount };
}

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

export function computeReadinessReport({
  hardwareNodes,
  edges,
  validationIssues,
  spofs,
  backups,
  simple = false,
}: ReadinessInput): ReadinessReport {
  const totalNodes = hardwareNodes.length;
  const networkNodes = hardwareNodes.filter(node => isNetworkNode(node.type));
  const computeNodes = hardwareNodes.filter(node => isComputeNode(node.type));
  const gateways = networkNodes.filter(isGatewayNode);
  const gatewayIds = gateways.map(node => node.id);
  const gatewaySet = new Set(gatewayIds);
  const networkNodeIds = new Set(networkNodes.map(node => node.id));
  // Power cables carry no network; a VPN is not a cable that can close a loop.
  const cables = edges.filter(edge => !isPowerEdge(edge));
  const loopEdges = cables.filter(edge => connectionType(edge) !== 'vpn');
  const reachable = reachableFromGateways(gatewayIds, networkNodeIds, cables);
  const orphanNodes = networkNodes.filter(
    node => node.type !== 'internet' && !gatewaySet.has(node.id) && !reachable.has(node.id),
  );
  // A device on DHCP or without an address is not waiting for one.
  const missingIPNodes = networkNodes.filter(
    node =>
      !node.ip &&
      node.type !== 'internet' &&
      (node.type === 'router' || addressModeLabel(addressModeOf(node.details)) === null),
  );
  const hasCycle = networkHasLoop(networkNodes, loopEdges);
  const vmCount = hardwareNodes.reduce((count, node) => count + (node.vms?.length || 0), 0);

  let cpuCapacity = 0;
  let ramCapacityMb = 0;
  let storageCapacityGb = 0;
  let usedCpu = 0;
  let usedRamMb = 0;
  let usedStorageGb = 0;
  let totalPowerWatts = 0;
  let computeNodesWithSpecs = 0;

  hardwareNodes.forEach(node => {
    totalPowerWatts += node.power_draw || 0;
    node.internal_components?.forEach(component => {
      totalPowerWatts += component.power_draw || 0;
    });

    if (!isComputeNode(node.type)) return;

    const nodeCpu = parseSpecNumber(node.details?.cpu);
    const nodeRam = normalizeRamMb(node.details?.ram);
    const nodeStorage = hostStorageGb(node.details, node.internal_components);

    cpuCapacity += nodeCpu;
    ramCapacityMb += nodeRam;
    storageCapacityGb += nodeStorage;
    if (nodeCpu > 0 || nodeRam > 0 || nodeStorage > 0) computeNodesWithSpecs += 1;

    const usage = getVmResourceUsage(node.vms);
    usedCpu += usage.cpu;
    usedRamMb += usage.ramMb;
    usedStorageGb += usage.storageGb;
  });

  const errors = validationIssues.filter(issue => issue.type === 'error');
  const validationErrorCount = errors.length;
  const validationWarningCount = validationIssues.length - validationErrorCount;
  const addressErrors = errors.filter(isAddressIssue).length;
  const addressWarnings = validationIssues.filter(issue => issue.type === 'warning' && isAddressIssue(issue)).length;
  const powerIssues = validationIssues.filter(isPowerIssue);
  const maxResourceUsage = Math.max(
    summarizeResourceUsage(usedCpu, cpuCapacity),
    summarizeResourceUsage(usedRamMb, ramCapacityMb),
    summarizeResourceUsage(usedStorageGb, storageCapacityGb),
  );

  const topologyScore = clampScore(
    (totalNodes > 0 ? 15 : 0) +
      (gateways.length > 0 ? 30 : 0) +
      (cables.length > 0 || totalNodes <= 1 ? 15 : 0) +
      (orphanNodes.length === 0 ? 25 : Math.max(0, 25 - orphanNodes.length * 8)) +
      (!hasCycle ? 15 : 5),
  );

  const addressingScore = clampScore(
    (networkNodes.length > 0 ? 20 : 0) +
      (gateways.some(node => !!node.ip || !!node.details?.lan_gateway_ip) ? 25 : 0) +
      (networkNodes.length > 0
        ? Math.round(((networkNodes.length - missingIPNodes.length) / networkNodes.length) * 35)
        : 0) +
      (addressErrors === 0 ? 15 : 0) +
      (addressWarnings === 0 ? 5 : 0),
  );

  const capacityScore = clampScore(
    (computeNodes.length > 0 ? 25 : 0) +
      (vmCount > 0 ? 20 : 0) +
      (computeNodes.length > 0 ? Math.round((computeNodesWithSpecs / computeNodes.length) * 25) : 0) +
      (maxResourceUsage === 0 ? 10 : maxResourceUsage <= 75 ? 30 : maxResourceUsage <= 90 ? 18 : 5),
  );

  const power = powerSummary(hardwareNodes, edges);
  const powerScore =
    power.needs === 0
      ? 50
      : clampScore(
          (40 * power.fed) / power.needs +
            (40 * power.protected) / power.needs +
            Math.max(0, 20 - 5 * powerIssues.length),
        );

  // Backups count only when the account can plan them and the report loaded.
  const backupState = simple ? 'hidden' : backups === 'failed' ? 'failed' : backups?.enabled ? 'on' : 'off';
  const holders = backups && backups !== 'failed' ? backups.holders : [];
  const safeHolders = holders.filter(holder => holder.copies >= 2 && holder.offsite).length;
  let resilienceRaw = Math.max(20, 100 - 12 * spofs.length);
  if (backupState === 'off') resilienceRaw -= 25;
  else if (backupState === 'on') {
    resilienceRaw -= Math.round(30 * (1 - (holders.length > 0 ? safeHolders / holders.length : 1)));
  }
  const resilienceScore = clampScore(resilienceRaw);

  const deploymentScore = clampScore(
    (vmCount > 0 ? 35 : 0) +
      (missingIPNodes.length === 0 && networkNodes.length > 0 ? 25 : 0) +
      (validationErrorCount === 0 ? 20 : 0) +
      (computeNodes.length > 0 && gateways.length > 0 ? 20 : 0),
  );

  const spofText = `${spofs.length} ${plural(spofs.length, 'single point')} of failure`;
  const sections: ReportSection[] = [
    {
      id: 'topology',
      label: 'Topology',
      score: topologyScore,
      message:
        gateways.length === 0
          ? 'No gateway or routing node is defined.'
          : orphanNodes.length > 0
            ? `${orphanNodes.length} network ${plural(orphanNodes.length, 'node')} cannot reach a gateway.`
            : hasCycle
              ? 'Core path is connected, with loop risk present.'
              : 'Core network path is connected.',
    },
    {
      id: 'addressing',
      label: 'Addresses',
      score: addressingScore,
      message:
        missingIPNodes.length > 0
          ? `${missingIPNodes.length} network ${plural(missingIPNodes.length, 'node')} still need IPs.`
          : addressErrors > 0
            ? `${addressErrors} address ${plural(addressErrors, 'error')} found.`
            : 'IP coverage is ready for this graph.',
    },
    {
      id: 'capacity',
      label: 'Capacity',
      score: capacityScore,
      message:
        computeNodes.length === 0
          ? 'No compute host is available for services.'
          : maxResourceUsage > 90
            ? 'One or more resources are over committed.'
            : vmCount === 0
              ? 'Compute is present, but no workloads are placed.'
              : 'Workloads fit the declared hardware envelope.',
    },
    ...(simple
      ? []
      : [
          {
            id: 'power' as const,
            label: 'Power',
            score: powerScore,
            message:
              power.needs === 0
                ? 'No device that needs power is planned.'
                : `${power.fed} of ${power.needs} devices have a power cable; ${power.protected} are on a UPS.`,
          },
        ]),
    {
      id: 'resilience',
      label: 'Resilience',
      score: resilienceScore,
      message:
        backupState === 'on'
          ? `${spofText}; ${safeHolders} of ${holders.length} holders of data have an off-site copy.`
          : backupState === 'off'
            ? `${spofText}; backups are not planned.`
            : backupState === 'failed'
              ? `${spofText}; backups could not be checked.`
              : `${spofText}.`,
    },
    {
      id: 'deployment',
      label: 'Deployment',
      score: deploymentScore,
      message:
        vmCount === 0
          ? 'Add containers or VMs before generating deployment files.'
          : missingIPNodes.length > 0
            ? 'Deployment files need a complete IP plan.'
            : 'Config generation has enough topology context.',
    },
  ];

  const score = clampScore(sections.reduce((sum, section) => sum + section.score, 0) / sections.length);
  const tone = score >= 80 ? 'success' : score >= 55 ? 'warning' : 'critical';
  const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F';
  const headline =
    tone === 'success'
      ? 'This build is close to deployable.'
      : tone === 'warning'
        ? 'This build is promising, but has gaps.'
        : 'This build needs core planning work.';

  const withNode = (issue: HardwareNodeValidationIssue, tone: ActionItem['tone']): ActionItem => ({
    label: issue.message,
    tone,
    ...(issue.node_id ? { nodeId: issue.node_id } : {}),
  });
  const actions: ActionItem[] = [];
  errors.slice(0, 3).forEach(issue => actions.push(withNode(issue, 'critical')));
  if (orphanNodes.length > 0) {
    actions.push({
      label: `Connect ${orphanNodes.length} ${plural(orphanNodes.length, 'network device that reaches', 'network devices that reach')} no gateway.`,
      tone: 'critical',
    });
  }
  spofs.slice(0, 3).forEach(spof =>
    actions.push({
      label: `${spof.name} is a single point of failure: ${spof.impact} devices or guests depend on it.`,
      tone: 'warning',
      nodeId: spof.nodeId,
      failure: true,
    }),
  );
  const warnings = validationIssues.filter(issue => issue.type !== 'error');
  if (!simple) {
    warnings.filter(issue => issue.code?.startsWith('backup_')).slice(0, 2).forEach(issue => actions.push(withNode(issue, 'warning')));
    warnings.filter(isPowerIssue).slice(0, 2).forEach(issue => actions.push(withNode(issue, 'warning')));
  }
  if (maxResourceUsage > 90) {
    actions.push({
      label: 'The guests need more than 90% of the planned CPU, memory or storage: add resources or move guests.',
      tone: 'critical',
    });
  }
  if (!simple && power.protected === 0 && power.needs > 0) {
    actions.push({ label: 'Plug the core devices into a UPS.', tone: 'info' });
  }
  if (actions.length === 0) {
    actions.push({ label: 'Generate configs and export the diagram for the deployment runbook.', tone: 'success' });
  }

  return {
    score,
    grade,
    tone,
    headline,
    sections,
    actions: actions.slice(0, MAX_ACTIONS),
    stats: {
      totalNodes,
      networkNodes: networkNodes.length,
      computeNodes: computeNodes.length,
      vmCount,
      edgeCount: cables.length,
      totalPowerWatts,
      cpuCapacity,
      usedCpu,
      ramCapacityMb,
      usedRamMb,
      storageCapacityGb,
      usedStorageGb,
      missingIPCount: missingIPNodes.length,
      orphanCount: orphanNodes.length,
      validationErrorCount,
      validationWarningCount,
    },
  };
}
