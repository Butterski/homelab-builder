/*
 * applyNodeChanges, applyEdgeChanges and addEdge as @xyflow/react 12 has them
 * (MIT License, Copyright (c) 2019-2025 webkid GmbH).
 *
 * The builder store needs these three functions on every page, because the
 * sidebar reads the store. Importing them from @xyflow/react pulled the whole
 * library and d3 (about 170 KB) into the bundle every page loads, since that
 * package cannot be tree-shaken. flow-changes.test.ts runs these against the
 * installed library, so an upgrade that changes them fails a test.
 */
import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';

type Change = { type: string; id?: string; item?: unknown; index?: number };

function applyChanges<T extends { id: string }>(changes: Change[], elements: T[]): T[] {
  const updated: T[] = [];
  const byId = new Map<string, Change[]>();
  const added: Change[] = [];
  for (const change of changes) {
    if (change.type === 'add') {
      added.push(change);
    } else if (change.type === 'remove' || change.type === 'replace') {
      // A removal or a replacement makes every other change of that element moot.
      byId.set(change.id!, [change]);
    } else {
      const queued = byId.get(change.id!);
      if (queued) queued.push(change);
      else byId.set(change.id!, [change]);
    }
  }
  for (const element of elements) {
    const queued = byId.get(element.id);
    if (!queued) {
      updated.push(element);
      continue;
    }
    if (queued[0].type === 'remove') continue;
    if (queued[0].type === 'replace') {
      updated.push({ ...(queued[0].item as T) });
      continue;
    }
    // One shallow copy per element; its changes are applied to that copy.
    const copy = { ...element };
    for (const change of queued) applyChange(change, copy as Record<string, unknown>);
    updated.push(copy);
  }
  for (const change of added) {
    if (change.index !== undefined) updated.splice(change.index, 0, { ...(change.item as T) });
    else updated.push({ ...(change.item as T) });
  }
  return updated;
}

function applyChange(change: Change, element: Record<string, unknown>) {
  const value = change as Record<string, unknown>;
  switch (change.type) {
    case 'select':
      element.selected = value.selected;
      break;
    case 'position':
      if (typeof value.position !== 'undefined') element.position = value.position;
      if (typeof value.dragging !== 'undefined') element.dragging = value.dragging;
      break;
    case 'dimensions': {
      const dimensions = value.dimensions as { width: number; height: number } | undefined;
      if (typeof dimensions !== 'undefined') {
        element.measured = { ...dimensions };
        const attributes = value.setAttributes;
        if (attributes) {
          if (attributes === true || attributes === 'width') element.width = dimensions.width;
          if (attributes === true || attributes === 'height') element.height = dimensions.height;
        }
      }
      if (typeof value.resizing === 'boolean') element.resizing = value.resizing;
      break;
    }
  }
}

export function applyNodeChanges<NodeType extends Node = Node>(
  changes: NodeChange<NodeType>[],
  nodes: NodeType[],
): NodeType[] {
  return applyChanges(changes as Change[], nodes);
}

export function applyEdgeChanges<EdgeType extends Edge = Edge>(
  changes: EdgeChange<EdgeType>[],
  edges: EdgeType[],
): EdgeType[] {
  return applyChanges(changes as Change[], edges);
}

const isEdge = (element: unknown): element is Edge =>
  !!element && typeof element === 'object' && 'id' in element && 'source' in element && 'target' in element;

/** Adds a cable unless one with the same ends and handles is there already. */
export function addEdge<EdgeType extends Edge>(params: EdgeType | Connection, edges: EdgeType[]): EdgeType[] {
  if (!params.source || !params.target) return edges;
  const edge = (
    isEdge(params)
      ? { ...params }
      : { ...params, id: `xy-edge__${params.source}${params.sourceHandle || ''}-${params.target}${params.targetHandle || ''}` }
  ) as EdgeType & {
    sourceHandle?: string | null;
    targetHandle?: string | null;
  };
  const exists = edges.some(
    other =>
      other.source === edge.source &&
      other.target === edge.target &&
      (other.sourceHandle === edge.sourceHandle || (!other.sourceHandle && !edge.sourceHandle)) &&
      (other.targetHandle === edge.targetHandle || (!other.targetHandle && !edge.targetHandle)),
  );
  if (exists) return edges;
  if (edge.sourceHandle === null) delete edge.sourceHandle;
  if (edge.targetHandle === null) delete edge.targetHandle;
  return edges.concat(edge);
}
