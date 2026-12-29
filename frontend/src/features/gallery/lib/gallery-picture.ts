import type { HardwareSpec, HardwareType } from '../../../types';
import { mountRect, rackBox, rackSpecOf, type Rect } from '../../builder/lib/rack/geometry';
import { placeUnplaced, rackContents } from '../../builder/lib/rack/occupancy';
import { pictureOf, type LayoutPicture } from '../../builder/lib/layout';
import { buildLayoutGraph } from '../../builder/lib/layout/from-flow';
import type { GalleryCard, GalleryNode } from '../api/gallery';

/** The rack keys of a mounted device, rebuilt from what the list carries. */
function mountDetails(mount: NonNullable<GalleryNode['mount']>): HardwareSpec {
  return {
    ...(mount.slot !== null ? { rack_position: mount.slot } : {}),
    rack_units: mount.units,
    rack_face: mount.face,
    ...(mount.half ? { rack_half: mount.half } : {}),
    ...(mount.side ? { rack_mount: 'side', rack_side: mount.side } : {}),
  };
}

/**
 * Each rack's frame and where each device in it is drawn, by the same rules
 * as the canvas: a device without a unit takes the gap the canvas gives it,
 * and one that fits nowhere is left out.
 */
function rackGeometry(nodes: GalleryNode[]) {
  const frames = new Map<string, { details: HardwareSpec; box: { width: number; height: number } }>();
  const panels = new Map<string, Rect>();
  for (const rack of nodes) {
    if (rack.type !== 'rack') continue;
    const faces = rack.rack?.faces ?? ['front'];
    const details: HardwareSpec = {
      rack_size: rack.rack?.size,
      rack_width: rack.rack?.width,
      rack_show_rear: faces.includes('rear'),
    };
    const spec = rackSpecOf(details);
    frames.set(rack.id, { details, box: rackBox(spec, faces) });
    const devices = nodes.flatMap(node =>
      node.parent_id === rack.id && node.mount
        ? [{ id: node.id, name: '', type: node.type, details: mountDetails(node.mount) }]
        : [],
    );
    const contents = rackContents(spec, devices);
    const placed = placeUnplaced(spec, contents);
    for (const device of devices) {
      const mount = contents.mounts.get(device.id)!;
      const rect = mountRect(spec, faces, { ...mount, slot: mount.slot ?? placed.get(device.id) ?? null });
      if (rect) panels.set(device.id, rect);
    }
  }
  return { frames, panels };
}

/** The miniature of a gallery entry, drawn from the positions and cables the list carries. */
export function galleryPicture(card: Pick<GalleryCard, 'nodes' | 'edges'>): LayoutPicture | null {
  const nodes = card.nodes ?? [];
  if (nodes.length === 0) return null;
  const { frames, panels } = rackGeometry(nodes);
  const graph = buildLayoutGraph(
    nodes.flatMap(node => {
      const frame = frames.get(node.id);
      const panel = panels.get(node.id);
      // A device in a rack is drawn only where the rack has room for it.
      if (node.parent_id && !panel) return [];
      return [
        {
          hardware: {
            id: node.id,
            type: node.type as HardwareType,
            name: '',
            x: panel?.x ?? node.x,
            y: panel?.y ?? node.y,
            details: frame?.details ?? (node.mount ? mountDetails(node.mount) : undefined),
            parent_id: node.parent_id,
          },
          x: panel?.x ?? node.x,
          y: panel?.y ?? node.y,
          measured: frame?.box ?? (panel ? { width: panel.width, height: panel.height } : undefined),
          parentId: node.parent_id,
        },
      ];
    }),
    (card.edges ?? []).map((edge, index) => ({
      id: `e${index}`,
      source: edge.source,
      target: edge.target,
      type: edge.type,
    })),
  );
  return pictureOf(graph);
}
