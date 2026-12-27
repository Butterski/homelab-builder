import type { HardwareType } from '../../../types';
import { pictureOf, type LayoutPicture } from '../../builder/lib/layout';
import { buildLayoutGraph } from '../../builder/lib/layout/from-flow';
import type { GalleryCard } from '../api/gallery';

/** The miniature of a gallery entry, drawn from the positions and cables the list carries. */
export function galleryPicture(card: Pick<GalleryCard, 'nodes' | 'edges'>): LayoutPicture | null {
  const nodes = card.nodes ?? [];
  if (nodes.length === 0) return null;
  const graph = buildLayoutGraph(
    nodes.map(node => ({
      hardware: { id: node.id, type: node.type as HardwareType, name: '', x: node.x, y: node.y },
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
