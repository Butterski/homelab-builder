import { POWER_COLOR } from '../device-look';
import { handleName, panelGeometry } from '../rack-art-data';
import {
  RACK_EQUIPMENT_PX,
  elevationWidth,
  equipmentLeft,
  faceLeft,
  type HandleSide,
  type RackFace,
  type RackSpec,
  type Rect,
} from '../../lib/rack/geometry';
import type { ElevationThing } from './rack-view-model';
import type { CableEnd } from './selected-cables-data';

// The cables of the selected device, drawn over the elevation: to a device in
// the same rack (on a face shown) as a stepped line between the two ports, to
// anything else as a stub out to the edge of the rack with the other end's
// name: "→ Edge router eth0". Drawn only while a device is selected; nothing
// moves.

/** How far a cable leaves its port straight before it turns. */
const LEAD_PX = 8;

interface Point {
  x: number;
  y: number;
}

type Route =
  | { kind: 'line'; key: string; power: boolean; points: Point[] }
  | { kind: 'stub'; key: string; power: boolean; points: Point[]; label: string; side: 'left' | 'right' };

const lead = (point: Point, side: HandleSide): Point =>
  side === 'bottom'
    ? { x: point.x, y: point.y + LEAD_PX }
    : side === 'top'
      ? { x: point.x, y: point.y - LEAD_PX }
      : side === 'left'
        ? { x: point.x - LEAD_PX, y: point.y }
        : { x: point.x + LEAD_PX, y: point.y };

/** Where each handle of a mounted device is, in rack-card px, and which way it faces. */
function handlesOf(thing: Extract<ElevationThing, { kind: 'device' }>, spec: RackSpec, rect: Rect) {
  const handles = new Map<string, { point: Point; side: HandleSide }>();
  for (const handle of panelGeometry(thing.node.type, thing.node.details, spec.width).handles) {
    handles.set(handle.id, { point: { x: rect.x + handle.x, y: rect.y + handle.y }, side: handle.side });
  }
  return handles;
}

function routesOf(
  spec: RackSpec,
  faces: readonly RackFace[],
  things: readonly ElevationThing[],
  device: Extract<ElevationThing, { kind: 'device' }>,
  cables: readonly CableEnd[],
): Route[] {
  const own = handlesOf(device, spec, device.rect);
  const face = device.mount.face;
  const left = faceLeft(spec, faces, face);
  const middle = equipmentLeft(spec, faces, face) + RACK_EQUIPMENT_PX[spec.width] / 2;
  const routes: Route[] = [];
  cables.forEach((cable, i) => {
    const start = own.get(cable.handle);
    if (!start) return;
    const a = start.point;
    const a1 = lead(a, start.side);
    const key = `${cable.handle}-${cable.peerId}-${i}`;
    const peer = things.find((thing): thing is Extract<ElevationThing, { kind: 'device' }> => thing.kind === 'device' && thing.id === cable.peerId);
    const end = peer && cable.peerHandle ? handlesOf(peer, spec, peer.rect).get(cable.peerHandle) : undefined;
    if (end) {
      const b = end.point;
      const b1 = lead(b, end.side);
      const mid = (a1.y + b1.y) / 2;
      routes.push({ kind: 'line', key, power: cable.power, points: [a, a1, { x: a1.x, y: mid }, { x: b1.x, y: mid }, b1, b] });
      return;
    }
    const side = a.x < middle ? 'left' : 'right';
    const edge = side === 'left' ? left + 2 : left + elevationWidth(spec.width) - 2;
    const arrow = cable.handle.startsWith('pwr-in') ? '←' : '→';
    const peerPort = cable.peerHandle ? ` ${handleName(cable.peerType, cable.peerHandle)}` : '';
    routes.push({
      kind: 'stub',
      key,
      power: cable.power,
      points: [a, a1, { x: edge, y: a1.y }],
      label: `${arrow} ${cable.peerName}${peerPort}`,
      side,
    });
  });
  return routes;
}

interface CablesProps {
  spec: RackSpec;
  faces: readonly RackFace[];
  zoom: number;
  things: readonly ElevationThing[];
  device: Extract<ElevationThing, { kind: 'device' }>;
  cables: readonly CableEnd[];
}

const pathOf = (points: Point[]) => points.map((point, i) => `${i === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');

/** The lines, in rack-card px inside the scaled stage; they keep 2 screen px at any zoom. */
export function SelectedCables({ spec, faces, zoom, things, device, cables }: CablesProps) {
  const routes = routesOf(spec, faces, things, device, cables);
  if (routes.length === 0) return null;
  return (
    <svg className="rack-view-cables" aria-hidden>
      {routes.map(route => (
        <g key={route.key} className={route.power ? 'is-power' : undefined} style={route.power ? { color: POWER_COLOR } : undefined}>
          <path d={pathOf(route.points)} strokeWidth={2 / zoom} />
          <circle cx={route.points[0].x} cy={route.points[0].y} r={3 / zoom} />
          {route.kind === 'line' && <circle cx={route.points.at(-1)!.x} cy={route.points.at(-1)!.y} r={3 / zoom} />}
        </g>
      ))}
    </svg>
  );
}

/** The names at the ends of the stubs, unscaled so they read at any zoom, in the area's px. */
export function SelectedCableLabels({ spec, faces, zoom, crop, things, device, cables }: CablesProps & { crop: Pick<Rect, 'x' | 'y'> }) {
  const routes = routesOf(spec, faces, things, device, cables);
  return routes.map(route => {
    if (route.kind !== 'stub') return null;
    const end = route.points.at(-1)!;
    const x = (end.x - crop.x) * zoom;
    const y = (end.y - crop.y) * zoom;
    return (
      <span
        key={route.key}
        className="rack-view-cable-label"
        data-power={route.power || undefined}
        style={route.side === 'left' ? { left: x + 4, top: y } : { right: `calc(100% - ${x - 4}px)`, top: y }}
      >
        {route.label}
      </span>
    );
  });
}
