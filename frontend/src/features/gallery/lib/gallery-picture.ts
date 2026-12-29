import type { HardwareSpec, HardwareType } from '../../../types';
import { classicSlotAt, mountRect, rackBox, rackSpecOf, type RackFace, type Rect } from '../../builder/lib/rack/geometry';
import { placeUnplaced, rackContents } from '../../builder/lib/rack/occupancy';
import { pictureOf, type LayoutPicture } from '../../builder/lib/layout';
import { buildLayoutGraph } from '../../builder/lib/layout/from-flow';
import type { GalleryCard, GalleryNode } from '../api/gallery';

/** The rack keys of a mounted device, rebuilt from what the list carries. */
function mountDetails(mount: NonNullable<GalleryNode['mount']>, slot: number | null): HardwareSpec {
  return {
    ...(slot !== null ? { rack_position: slot } : {}),
    rack_units: mount.units,
    rack_face: mount.face,
    ...(mount.half ? { rack_half: mount.half } : {}),
    ...(mount.side ? { rack_mount: 'side', rack_side: mount.side } : {}),
  };
}

/** A rack or a device in one, as the canvas draws it. */
interface Drawn {
  details: HardwareSpec;
  rect: Rect;
}

/**
 * Each rack's frame and where each device in it is drawn, by the same rules
 * as the canvas: in a rack drawn to scale a device without a unit takes the
 * gap the canvas gives it, and one that fits nowhere is left out; in a
 * classic rack a card without a row stands in the row of its stored y.
 */
function rackGeometry(nodes: GalleryNode[]): Map<string, Drawn> {
  const drawn = new Map<string, Drawn>();
  for (const rack of nodes) {
    if (rack.type !== 'rack') continue;
    const classic = rack.rack?.style === 'classic';
    const faces: RackFace[] = classic ? ['front'] : (rack.rack?.faces ?? ['front']);
    const details: HardwareSpec = classic
      ? { rack_size: rack.rack?.size, rack_style: 'classic' }
      : { rack_size: rack.rack?.size, rack_width: rack.rack?.width, rack_show_rear: faces.includes('rear') };
    const spec = rackSpecOf(details);
    drawn.set(rack.id, { details, rect: { x: rack.x, y: rack.y, ...rackBox(spec, faces) } });
    const devices = nodes.flatMap(node =>
      node.parent_id === rack.id && node.mount
        ? [{ id: node.id, name: '', type: node.type, y: node.y, mount: node.mount, details: mountDetails(node.mount, node.mount.slot) }]
        : [],
    );
    const contents = rackContents(spec, devices);
    const placed = classic ? new Map<string, number>() : placeUnplaced(spec, contents);
    for (const device of devices) {
      const mount = contents.mounts.get(device.id)!;
      const slot = mount.slot ?? (classic ? classicSlotAt(device.y) : (placed.get(device.id) ?? null));
      const rect = mountRect(spec, faces, { ...mount, slot });
      if (rect) drawn.set(device.id, { details: mountDetails(device.mount, slot), rect });
    }
  }
  return drawn;
}

/** The miniature of a gallery entry, drawn from the positions and cables the list carries. */
export function galleryPicture(card: Pick<GalleryCard, 'nodes' | 'edges'>): LayoutPicture | null {
  const nodes = card.nodes ?? [];
  if (nodes.length === 0) return null;
  const racks = rackGeometry(nodes);
  const graph = buildLayoutGraph(
    nodes.flatMap(node => {
      const drawn = racks.get(node.id);
      // A device in a rack is drawn only where the rack has room for it.
      if (node.parent_id && !drawn) return [];
      const x = drawn?.rect.x ?? node.x;
      const y = drawn?.rect.y ?? node.y;
      return [
        {
          hardware: {
            id: node.id,
            type: node.type as HardwareType,
            name: '',
            x,
            y,
            details: drawn?.details,
            parent_id: node.parent_id,
          },
          x,
          y,
          measured: drawn ? { width: drawn.rect.width, height: drawn.rect.height } : undefined,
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
