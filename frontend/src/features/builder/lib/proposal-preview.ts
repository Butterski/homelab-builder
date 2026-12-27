import type { CSSProperties } from 'react';
import type { Edge, Node } from '@xyflow/react';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../types';
import type { ConnectionDiff, Proposal, ValidationReport } from '../api/proposals';
import { mapBuildToFlow, type FlowBuild } from './build-mapper';

export type DiffStatus = 'added' | 'changed' | 'removed';

export type ProposalPreviewGraph = FlowBuild & {
  validationIssues: HardwareNodeValidationIssue[];
  /** Nodes the proposal touches, in the order they should be brought into view. */
  changedNodeIds: string[];
};

/**
 * Cables are identified by their node pair; edge ids change on every save. Two
 * power cables can join the same pair (a dual PSU on one PDU), so a power
 * cable adds the input it feeds. The backend builds the same key
 * (topology_diff.go: connectionKey).
 */
function connectionKey(
  source: string,
  target: string,
  type: unknown,
  targetHandle: string | null | undefined,
): string {
  const pair = source < target ? `${source}|${target}` : `${target}|${source}`;
  return type === 'power' ? `${pair}|power|${target}:${targetHandle ?? ''}` : pair;
}

export function validationToIssues(
  validation: Partial<ValidationReport> | undefined | null,
): HardwareNodeValidationIssue[] {
  if (!validation) return [];
  const withType = (issues: ValidationReport['errors'] | undefined, type: 'error' | 'warning') =>
    (issues || []).map(issue => ({
      node_id: issue.node_id ?? '',
      message: issue.message,
      type,
      ...(issue.code ? { code: issue.code } : {}),
    }));
  return [...withType(validation.errors, 'error'), ...withType(validation.warnings, 'warning')];
}

/** Changes appear one after another: what goes first, then what changes, then what is new. */
const REVEAL_ORDER: Record<DiffStatus, number> = { removed: 0, changed: 1, added: 2 };

/**
 * Builds the canvas for reviewing a proposal: the build as it would look, with
 * added and changed elements marked, plus "ghosts" of everything the proposal
 * removes, taken from the live canvas. It is shown in place of the live graph,
 * on the same React Flow, so the camera and the cards that stay do not move.
 */
export function buildProposalPreview(proposal: Proposal, live: FlowBuild): ProposalPreviewGraph {
  const proposed = proposal.preview?.build
    ? mapBuildToFlow(proposal.preview.build)
    : { hardwareNodes: [], nodes: [], edges: [] };
  const diff = proposal.diff;

  const nodeStatus = new Map<string, DiffStatus>();
  for (const node of diff.nodes.changed) nodeStatus.set(node.id, 'changed');
  // A host whose services or components change is shown as changed too.
  for (const guest of [...diff.vms.added, ...diff.vms.changed, ...diff.vms.removed]) {
    nodeStatus.set(guest.host_id, 'changed');
  }
  for (const component of [...diff.components.added, ...diff.components.removed]) {
    nodeStatus.set(component.host_id, 'changed');
  }
  for (const node of diff.nodes.added) nodeStatus.set(node.id, 'added');

  const proposedIds = new Set(proposed.nodes.map(node => node.id));
  const removedIds = new Set(diff.nodes.removed.map(node => node.id));
  const liveById = new Map(live.nodes.map(node => [node.id, node]));

  const mark = (node: Node, status: DiffStatus | undefined): Node => ({
    ...node,
    // A card that is on the canvas already keeps its measured size. Without
    // it React Flow hides the card until it has measured it again.
    ...(liveById.get(node.id)?.measured ? { measured: liveById.get(node.id)?.measured } : {}),
    selected: false,
    draggable: false,
    selectable: false,
    connectable: false,
    deletable: false,
    className: status ? `proposal-diff proposal-diff-${status}` : undefined,
    data: { ...node.data, proposalDiff: status },
  });

  const nodes: Node[] = proposed.nodes.map(node => mark(node, nodeStatus.get(node.id)));

  const ghostIds = new Set<string>();
  for (const node of live.nodes) {
    if (!removedIds.has(node.id) || proposedIds.has(node.id)) continue;
    ghostIds.add(node.id);
  }
  for (const node of live.nodes) {
    if (!ghostIds.has(node.id)) continue;
    const ghost = mark(node, 'removed');
    // A ghost whose rack is neither kept nor a ghost itself floats at its old spot.
    if (ghost.parentId && !proposedIds.has(ghost.parentId) && !ghostIds.has(ghost.parentId)) {
      const rack = liveById.get(ghost.parentId);
      ghost.position = {
        x: (rack?.position.x ?? 0) + ghost.position.x,
        y: (rack?.position.y ?? 0) + ghost.position.y,
      };
      delete ghost.parentId;
      delete ghost.extent;
    }
    nodes.push(ghost);
  }
  // React Flow needs a parent before its children.
  nodes.sort((a, b) => (a.type === 'rack' ? 0 : 1) - (b.type === 'rack' ? 0 : 1));

  const linkKey = (link: ConnectionDiff) =>
    connectionKey(link.source, link.target, link.type, link.target_handle);
  const edgeStatus = new Map<string, DiffStatus>();
  for (const link of diff.connections.added) edgeStatus.set(linkKey(link), 'added');
  for (const link of diff.connections.changed) edgeStatus.set(linkKey(link), 'changed');
  const removedLinks = new Set(diff.connections.removed.map(linkKey));

  const previewEdge = (edge: Edge, status: DiffStatus | undefined): Edge => ({
    ...edge,
    type: 'proposal',
    // The canvas animates its cables by default; here the line itself says
    // what happens to a cable, and a new one draws itself once.
    animated: false,
    selected: false,
    selectable: false,
    deletable: false,
    focusable: false,
    data: { ...edge.data, proposalDiff: status },
  });

  const edgeKey = (edge: Edge) =>
    connectionKey(edge.source, edge.target, edge.data?.connection_type, edge.targetHandle);
  const visibleIds = new Set(nodes.map(node => node.id));
  const edges: Edge[] = proposed.edges
    .filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target))
    .map(edge => previewEdge(edge, edgeStatus.get(edgeKey(edge))));
  for (const edge of live.edges) {
    if (!removedLinks.has(edgeKey(edge))) continue;
    if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) continue;
    edges.push(previewEdge({ ...edge, id: `removed-${edge.id}` }, 'removed'));
  }

  const hardwareNodes: HardwareNode[] = [
    ...proposed.hardwareNodes,
    ...live.hardwareNodes.filter(node => ghostIds.has(node.id)),
  ];

  // The order changes are revealed in, and stepped through: removed, changed,
  // new; within each, top to bottom and left to right as they stand.
  const statusOf = (node: Node) => (node.data as { proposalDiff?: DiffStatus }).proposalDiff;
  const place = (node: Node) => {
    const rack = node.parentId ? nodes.find(entry => entry.id === node.parentId) : undefined;
    return { x: node.position.x + (rack?.position.x ?? 0), y: node.position.y + (rack?.position.y ?? 0) };
  };
  const changedNodes = nodes
    .filter(node => statusOf(node))
    .sort((a, b) => {
      const order = REVEAL_ORDER[statusOf(a) as DiffStatus] - REVEAL_ORDER[statusOf(b) as DiffStatus];
      return order || place(a).y - place(b).y || place(a).x - place(b).x || a.id.localeCompare(b.id);
    });
  const revealIndex = new Map(changedNodes.map((node, index) => [node.id, index]));
  const revealed = nodes.map(node =>
    revealIndex.has(node.id)
      ? { ...node, style: { ...node.style, '--reveal-index': revealIndex.get(node.id) } as CSSProperties }
      : node,
  );
  // A cable appears with the later of its two ends.
  const revealedEdges = edges.map(edge =>
    (edge.data as { proposalDiff?: DiffStatus }).proposalDiff
      ? {
          ...edge,
          data: {
            ...edge.data,
            revealIndex: Math.max(revealIndex.get(edge.source) ?? 0, revealIndex.get(edge.target) ?? 0) + 1,
          },
        }
      : edge,
  );

  const changedNodeIds = changedNodes.map(node => node.id);
  // A changed cable brings both of its ends into view.
  for (const edge of edges) {
    if (!(edge.data as { proposalDiff?: DiffStatus }).proposalDiff) continue;
    for (const id of [edge.source, edge.target]) {
      if (!changedNodeIds.includes(id)) changedNodeIds.push(id);
    }
  }

  return {
    hardwareNodes,
    nodes: revealed,
    edges: revealedEdges,
    validationIssues: validationToIssues(proposal.preview?.validation),
    changedNodeIds,
  };
}
