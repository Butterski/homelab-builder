import type { HardwareType } from '../../../types';
import {
  DEFAULT_DEVICE_U,
  RACK_HEADER_PX,
  RACK_U_HEIGHT_PX,
} from '../../builder/components/rack-node-constants';
import { pictureOf, type LayoutPicture } from '../../builder/lib/layout';
import { buildLayoutGraph } from '../../builder/lib/layout/from-flow';
import type { GalleryCard, GalleryNode } from '../api/gallery';

/**
 * The height in units of each rack of the list, read off the devices in it:
 * the list carries no rack size, and a rack drawn at the default 24 units
 * would stand far taller than everything else in the miniature.
 */
function rackUnits(nodes: GalleryNode[]): Map<string, number> {
  const units = new Map<string, number>();
  for (const node of nodes) {
    if (node.type === 'rack') units.set(node.id, units.get(node.id) ?? 1);
  }
  for (const node of nodes) {
    if (!node.parent_id || !units.has(node.parent_id)) continue;
    const top = Math.max(0, node.y - RACK_HEADER_PX);
    const bottom = Math.round(top / RACK_U_HEIGHT_PX) + (DEFAULT_DEVICE_U[node.type] ?? 1);
    units.set(node.parent_id, Math.max(units.get(node.parent_id) ?? 1, bottom));
  }
  return units;
}

/** The miniature of a gallery entry, drawn from the positions and cables the list carries. */
export function galleryPicture(card: Pick<GalleryCard, 'nodes' | 'edges'>): LayoutPicture | null {
  const nodes = card.nodes ?? [];
  if (nodes.length === 0) return null;
  const racks = rackUnits(nodes);
  const graph = buildLayoutGraph(
    nodes.map(node => ({
      hardware: {
        id: node.id,
        type: node.type as HardwareType,
        name: '',
        x: node.x,
        y: node.y,
        details: racks.has(node.id) ? { rack_size: racks.get(node.id) } : undefined,
      },
      x: node.x,
      y: node.y,
      parentId: node.parent_id,
    })),
    (card.edges ?? []).map((edge, index) => ({
      id: `e${index}`,
      source: edge.source,
      target: edge.target,
      type: edge.type,
    })),
  );
  return pictureOf(graph);
}
