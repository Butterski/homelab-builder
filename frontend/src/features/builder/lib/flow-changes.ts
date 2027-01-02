/*
 * What the changesets of @xyflow/react 13 do to nodes and edges, and its
 * addEdge (MIT License, Copyright (c) 2019-2026 webkid GmbH).
 *
 * The builder store needs these three functions on every page, because the
 * sidebar reads the store. Importing them from @xyflow/react pulled the whole
 * library and d3 (about 170 KB) into the bundle every page loads, since that
 * package cannot be tree-shaken. flow-changes.test.ts runs these against the
 * installed library, so an upgrade that changes them fails a test.
 */
import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';

type Element = { id: string; data?: unknown };
/** The fields of every kind of change; which of them one carries follows from its type. */
type Change = {
  type: string;
  id: string;
  item?: unknown;
  data?: object;
  replace?: boolean;
  selected?: boolean;
  position?: unknown;
  dragging?: boolean;
  dimensions?: { width: number; height: number };
  setAttributes?: boolean | 'width' | 'height';
  resizing?: boolean;
};

function applyChanges<T extends Element>(changes: readonly Change[], elements: T[]): T[] {
  const queued = new Map<string, Change[]>();
  const added = new Map<string, T>();
  for (const change of changes) {
    if (change.type === 'add') {
      added.set(change.id, change.item as T);
      continue;
    }
    const list = queued.get(change.id);
    if (list) list.push(change);
    else queued.set(change.id, [change]);
  }
  const updated: T[] = [];
  const take = (element: T) => {
    const list = queued.get(element.id);
    if (!list) {
      updated.push(element);
      return;
    }
    if (list.some(change => change.type === 'remove')) return;
    // One shallow copy per element; its changes are applied to that copy.
    let copy: T = { ...element };
    for (const change of list) {
      if (change.type === 'replace') copy = { ...(change.item as T) };
      else applyChange(change, copy as Record<string, unknown>);
    }
    updated.push(copy);
  };
  for (const element of elements) {
    added.delete(element.id);
    take(element);
  }
  for (const element of added.values()) take(element);
  return updated;
}

function applyChange(change: Change, element: Record<string, unknown>) {
  switch (change.type) {
    case 'select':
      element.selected = change.selected;
      break;
    case 'position':
      if (change.position !== undefined) element.position = change.position;
      if (change.dragging !== undefined) element.dragging = change.dragging;
      break;
    case 'dimensions': {
      const { dimensions, setAttributes } = change;
      if (dimensions) {
        element.measured = { ...dimensions };
        if (setAttributes === true || setAttributes === 'width') element.width = dimensions.width;
        if (setAttributes === true || setAttributes === 'height') element.height = dimensions.height;
      }
      if (typeof change.resizing === 'boolean') element.resizing = change.resizing;
      break;
    }
    case 'update':
      Object.assign(element, change.item);
      break;
    case 'data':
      element.data = change.replace ? change.data : { ...(element.data as object | undefined), ...change.data };
      break;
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
