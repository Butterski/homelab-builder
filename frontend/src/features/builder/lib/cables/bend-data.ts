import type { Edge } from '@xyflow/react';
import type { Point } from '../layout/types';

// Reading and changing the corners stored with a cable. A leaf: the builder
// store needs it, and that rides in the script every page loads.

/** The corners stored with a cable, if it has any. */
export function bendsOfEdge(edge: Edge): readonly Point[] | undefined {
  const bends = edge.data?.bends as Point[] | undefined;
  return bends && bends.length > 0 ? bends : undefined;
}

/** A cable with these corners stored, or with none. */
export function withBends(edge: Edge, bends: readonly Point[] | null): Edge {
  const data = { ...edge.data };
  if (bends && bends.length > 0) data.bends = bends;
  else delete data.bends;
  return { ...edge, data };
}
