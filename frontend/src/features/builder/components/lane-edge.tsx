import { memo, type MouseEvent, type PointerEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import { useCableBending } from '../hooks/use-cable-bending';
import { useCableState, useCanvasCables } from '../lib/cables/canvas-cables';
import { runAt } from '../lib/cables/drawing';
import { useCableMode } from '../lib/cables/mode';
import { strokeOf } from './cable-stroke';

/** The word beside a cable stands this far over its port, clear of the power cables that come in there. */
const TEXT_UP = 23;
/** On a cable that comes in from the side it stands between the port and the cable. */
const TEXT_LOW = 3;
/** How near a run the pointer has to be, in canvas pixels: about half of `.cable-hit`. */
const GRAB = 7;

/**
 * A cable in its lane, or with tags only the part of it inside a rack. Where it
 * runs is worked out for the whole canvas at once (lib/cables/canvas-cables.ts);
 * what is shown over it, for the one that is traced or selected, is the cable
 * layer's.
 */
export const LaneEdge = memo(function LaneEdge({ id }: { id: string }) {
  const cable = useCableState(state => state.cables.get(id));
  const mode = useCableMode();
  const canvas = useCanvasCables();
  const { screenToFlowPosition } = useReactFlow();
  const bend = useCableBending();
  if (!cable) return null;
  const { key, look, points } = cable;
  const isTagged = mode === 'tags';

  const positionOf = (event: MouseEvent | PointerEvent) =>
    screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
  const grab = (event: PointerEvent) => {
    // A finger pans over cables; it pulls them by the grips of a selected one.
    if (event.pointerType === 'touch' || isTagged) return;
    const run = runAt(points, positionOf(event), GRAB);
    if (run !== null) bend(event, cable, run);
  };
  const leaf = cable.ends.find(end => end.side === 'top');
  const beside = leaf && (leaf === cable.ends[0] ? points[1] : points[points.length - 2]);
  const textUp = leaf && beside && leaf.y - beside.y > TEXT_UP + 9 ? TEXT_UP : TEXT_LOW;

  return (
    <>
      <path className="cable" d={isTagged ? cable.legs : cable.path} style={strokeOf(look)} />
      {look.text && leaf && !isTagged && (
        <text className="cable-text" data-warn={look.mismatch || undefined} x={leaf.x + 5} y={leaf.y - textUp}>
          {look.text}
        </text>
      )}
      <path
        className="cable-hit"
        data-cable={key}
        d={isTagged ? cable.legs : cable.whole}
        onPointerDown={grab}
        onClick={event => canvas.press(key, positionOf(event))}
        onDoubleClick={() => cable.bent && canvas.onBend?.(id, null)}
        onAuxClick={event => {
          if (event.button !== 1 || look.power) return;
          event.preventDefault();
          event.stopPropagation();
          canvas.press(key, positionOf(event), true);
        }}
      />
    </>
  );
});
