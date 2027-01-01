import { cn } from '../../../../lib/utils';
import { POWER_COLOR } from '../device-look';
import { elevationWidth, faceLeft, type RackFace, type RackSpec, type Rect } from '../../lib/rack/geometry';
import type { Point } from '../../lib/rack/cables';
import type { CableDrawing } from './selected-cables-data';

// The cables of the selected device, drawn over the elevation with the
// canvas's own router (rackCableRoute): a cable to a device in the same rack
// runs in the seams and channels to it; a cable leaving the rack runs to where
// it leaves, and each side of the rack gets one label for all the cables
// leaving there ("6 cables → Edge router, UniFi Flex Mini, +4"), kept clear of
// the selected device's name. The cable list under the selection strip says
// what is in each port; hovering a row lights that cable here. Nothing moves.

const pathOf = (points: Point[]) => points.map((point, i) => `${i === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');

interface CablesProps {
  drawing: CableDrawing;
  zoom: number;
  /** The handle whose row in the cable list is hovered: that cable is lit, the others dimmed. */
  hot: string | null;
}

/** The lines, in rack-card px inside the scaled stage; they keep 2 screen px at any zoom. */
export function SelectedCables({ drawing, zoom, hot }: CablesProps) {
  if (drawing.routes.length === 0) return null;
  return (
    <svg className={cn('rack-view-cables', hot && 'has-hot')} aria-hidden>
      {drawing.routes.map(route => (
        <g
          key={route.key}
          className={cn(route.handle === hot && 'is-hot')}
          style={route.power ? { color: POWER_COLOR } : undefined}
        >
          <path d={pathOf(route.points)} strokeWidth={(route.handle === hot ? 3 : 2) / zoom} />
          <circle cx={route.points[0].x} cy={route.points[0].y} r={3 / zoom} />
          {route.peerRect && <circle cx={route.points.at(-1)!.x} cy={route.points.at(-1)!.y} r={3 / zoom} />}
          {route.peerRect && route.handle === hot && (
            <rect
              className="rack-view-cable-peer"
              x={route.peerRect.x - 2}
              y={route.peerRect.y - 2}
              width={route.peerRect.width + 4}
              height={route.peerRect.height + 4}
              rx={3}
              strokeWidth={2 / zoom}
            />
          )}
        </g>
      ))}
    </svg>
  );
}

/** The grouped labels at the edges of the rack, unscaled so they read at any zoom, in the area's px. */
export function SelectedCableLabels({
  drawing,
  spec,
  faces,
  zoom,
  crop,
  hot,
}: CablesProps & { spec: RackSpec; faces: readonly RackFace[]; crop: Pick<Rect, 'x' | 'y'> }) {
  return drawing.labels.map(label => {
    const left = faceLeft(spec, faces, label.face);
    const edge = label.side === 'left' ? left : left + elevationWidth(spec.width);
    const x = (edge - crop.x) * zoom;
    const y = (label.y - crop.y) * zoom;
    return (
      <span
        key={label.side}
        className={cn('rack-view-cable-label', hot && label.handles.includes(hot) && 'is-hot')}
        style={label.side === 'left' ? { left: x + 4, top: y } : { right: `calc(100% - ${x - 4}px)`, top: y }}
        title={label.text}
      >
        {label.text}
      </span>
    );
  });
}
