import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { HardwareNode } from '../../../../types';
import { cn } from '../../../../lib/utils';
import { useBuilderStore } from '../../store/builder-store';
import { DeviceFace, RackBackdrop, RackDropArt, RackItemPlate } from '../rack-art';
import { panelGeometry, panelStatus } from '../rack-art-data';
import {
  RACK_UNIT_PX,
  equipmentLeft,
  mountTargetAt,
  rackBox,
  unitLabel,
  unitTop,
  unitsRect,
  type RackFace,
  type RackSpec,
  type Rect,
} from '../../lib/rack/geometry';
import { rackContents } from '../../lib/rack/occupancy';
import type { RackView } from '../../lib/rack/view';
import {
  STAGE_PAD_PX,
  accessibleName,
  rackPoint,
  unitIsFree,
  type Carried,
  type ElevationThing,
  type UnitCursor,
} from './rack-view-model';
import { addAtCursor, removeThing, sideways, stepThing } from './rack-view-actions';
import type { CarryState } from './use-carry';
import { RackAddMenu } from './rack-add-menu';

// The rack drawn large: the same pictures as the rack card (rack-art.tsx), in
// rack-card coordinates, scaled by the zoom and cropped to the faces shown.
// The pointer is divided by the zoom to land in those coordinates, so the drop
// preview and its refusal text are the canvas's (dropTarget).

interface ElevationProps {
  rack: HardwareNode;
  devices: readonly HardwareNode[];
  tray: readonly HardwareNode[];
  spec: RackSpec;
  faces: RackFace[];
  shown: readonly RackFace[];
  view: RackView;
  things: ElevationThing[];
  selected: ElevationThing | null;
  zoom: number;
  crop: Rect;
  locked: boolean;
  /** Devices and accessories that take the same units as something else. */
  clashing: ReadonlySet<string>;
  cabled: ReadonlyMap<string, ReadonlySet<string>>;
  issues: ReadonlyMap<string, 'error' | 'warning'>;
  areaRef: RefObject<HTMLDivElement | null>;
  carry: CarryState | null;
  onBegin: (carried: Carried, event: ReactPointerEvent, onClick: () => void) => void;
  onSelect: (thing: ElevationThing | null) => void;
}

const sameCursor = (a: UnitCursor | null, b: UnitCursor | null) => a === b || (!!a && !!b && a.face === b.face && a.slot === b.slot);

/** The thing that takes the unit under the cursor on its face (a strip stands beside the units). */
function thingAt(things: readonly ElevationThing[], cursor: UnitCursor): ElevationThing | null {
  return (
    things.find(thing => {
      const place = thing.kind === 'device' ? thing.mount : { ...thing.item, side: null };
      return !place.side && place.face === cursor.face && cursor.slot >= place.slot && cursor.slot < place.slot + place.units;
    }) ?? null
  );
}

export function RackElevation(props: ElevationProps) {
  const { rack, devices, tray, spec, faces, shown, view, things, selected, zoom, crop, locked, clashing, cabled, issues, areaRef, carry, onBegin, onSelect } = props;
  const simpleMode = useBuilderStore(state => state.simpleMode);
  const [cursor, setCursor] = useState<UnitCursor | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const box = rackBox(spec, faces);
  const contents = useMemo(() => rackContents(spec, devices), [spec, devices]);
  const selectedRef = useRef<HTMLDivElement | null>(null);
  // A cursor on a face no longer shown is forgotten.
  const liveCursor = cursor && shown.includes(cursor.face) && cursor.slot < spec.size ? cursor : null;
  const cursorFree = !!liveCursor && unitIsFree(spec, contents, liveCursor);

  // What the keys moved stays in sight.
  const selectedSlot = selected ? (selected.kind === 'device' ? selected.mount.slot : selected.item.slot) : null;
  useEffect(() => {
    selectedRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selectedSlot, selected?.id]);

  const moveCursor = (next: UnitCursor | null) => {
    if (!menuOpen && !sameCursor(cursor, next)) setCursor(next);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (carry || menuOpen) return;
    const area = areaRef.current?.getBoundingClientRect();
    if (!area) return;
    const point = rackPoint({ x: event.clientX, y: event.clientY }, area, zoom, crop);
    const hit = mountTargetAt(spec, faces, point, 1, false);
    // Only over the unit rows: the header tray and the plinth add nothing.
    const row = Math.floor((point.y - unitTop(0)) / RACK_UNIT_PX);
    moveCursor(hit && shown.includes(hit.face) && row >= 0 && row < spec.size ? { face: hit.face, slot: row } : null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('[role="menu"], input, select, textarea')) return;
    const vertical = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    const horizontal = event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowRight' ? 'right' : null;
    const step = event.shiftKey ? 5 : 1;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (selected) {
      if (vertical) {
        handled();
        if (!locked && !event.repeat) stepThing(rack, devices, selected, vertical, step);
      } else if (horizontal) {
        handled();
        if (!locked) sideways(rack, selected, horizontal);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        handled();
        if (!locked) removeThing(rack, devices, selected);
      }
      return;
    }
    const at = liveCursor ?? { face: shown[0], slot: 0 };
    if (vertical) {
      handled();
      setCursor({ face: at.face, slot: liveCursor ? Math.min(spec.size - 1, Math.max(0, at.slot + vertical * step)) : 0 });
    } else if (horizontal) {
      handled();
      const face: RackFace = horizontal === 'left' ? 'front' : 'rear';
      if (shown.includes(face)) setCursor({ face, slot: at.slot });
    } else if ((event.key === 'Enter' || event.key === ' ') && liveCursor) {
      handled();
      const thing = thingAt(things, liveCursor);
      if (thing) {
        if (!locked) onSelect(thing);
      } else if (!locked && cursorFree) setMenuOpen(true);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      handled();
    }
  };

  const toArea = (x: number, y: number) => ({ left: (x - crop.x) * zoom, top: (y - crop.y) * zoom });
  const cursorRect = liveCursor ? unitsRect(spec, faces, { slot: liveCursor.slot, units: 1, face: liveCursor.face, half: null }) : null;
  const plusAt = liveCursor ? toArea(equipmentLeft(spec, faces, liveCursor.face), unitTop(liveCursor.slot)) : null;
  const where = liveCursor ? `${unitLabel(spec, liveCursor.slot, 1)}, ${liveCursor.face}` : '';
  const carriedId = carry ? (carry.carried.kind === 'device' ? carry.carried.node.id : carry.carried.kind === 'item' ? carry.carried.item.id : null) : null;

  return (
    <div
      ref={areaRef}
      role="region"
      aria-label={`Elevation of ${rack.name}`}
      aria-describedby="rack-view-keys"
      tabIndex={0}
      data-rack-view-area=""
      className={cn('rack-view-area', locked && 'is-locked', carry && 'is-carrying')}
      style={{ width: crop.width * zoom, height: crop.height * zoom, margin: STAGE_PAD_PX }}
      onPointerMove={onPointerMove}
      onPointerLeave={() => moveCursor(null)}
      onPointerDown={event => {
        // A press on the rack itself (not on a panel) clears the selection.
        const target = event.target instanceof Element ? event.target : null;
        if (event.button === 0 && !locked && !target?.closest('.rack-view-thing, .rack-view-plus')) onSelect(null);
      }}
      onKeyDown={onKeyDown}
    >
      <div
        className="rack-card rack-view-stage"
        style={{
          width: box.width,
          height: box.height,
          transform: `scale(${zoom}) translate(${-crop.x}px, ${-crop.y}px)`,
        }}
      >
        <RackBackdrop spec={spec} faces={faces} shadows={view.shadows} />
        {cursorRect && !carry && (
          <span
            className={cn('rack-view-cursor', !cursorFree && 'is-taken')}
            style={{ left: cursorRect.x, top: cursorRect.y, width: cursorRect.width, height: cursorRect.height }}
            aria-hidden
          />
        )}
        {things.map(thing => {
          const isSelected = selected?.id === thing.id;
          const common = {
            'aria-label': accessibleName(spec, thing),
            'aria-pressed': isSelected,
            tabIndex: -1,
            ref: isSelected ? selectedRef : undefined,
            onPointerDown: (event: ReactPointerEvent) => {
              if (locked) return;
              areaRef.current?.focus({ preventScroll: true });
              onBegin(thing.kind === 'device' ? { kind: 'device', node: thing.node } : { kind: 'item', item: thing.item }, event, () =>
                onSelect(thing),
              );
            },
          };
          if (thing.kind === 'item') {
            return (
              <RackItemPlate
                key={thing.id}
                spec={spec}
                faces={faces}
                item={thing.item}
                picked={isSelected}
                clashing={clashing.has(thing.id)}
                className={cn('rack-view-thing', carriedId === thing.id && 'is-carried')}
                {...common}
              />
            );
          }
          const { node } = thing;
          return (
            <DeviceFace
              key={thing.id}
              role="button"
              type={node.type}
              label={node.name}
              ip={node.ip}
              details={node.details}
              vms={node.vms}
              components={node.internal_components}
              geometry={panelGeometry(node.type, node.details, spec.width, simpleMode)}
              status={panelStatus(node.type, node.details, node.vms, node.internal_components, issues.get(node.id))}
              clash={clashing.has(node.id)}
              cabled={cabled.get(node.id)}
              selected={isSelected}
              className={cn('rack-view-thing', carriedId === thing.id && 'is-carried')}
              style={{ position: 'absolute', left: thing.rect.x, top: thing.rect.y }}
              title={node.name}
              {...common}
            />
          );
        })}
        {carry?.drop && <RackDropArt spec={spec} faces={faces} drop={carry.drop} />}
      </div>
      {liveCursor && cursorFree && !carry && !locked && plusAt && (
        <RackAddMenu
          where={where}
          tray={tray}
          open={menuOpen}
          onOpenChange={open => {
            setMenuOpen(open);
            if (!open) areaRef.current?.focus({ preventScroll: true });
          }}
          onChoose={choice => addAtCursor(rack, devices, liveCursor, choice)}
          style={{ left: plusAt.left + 4, top: plusAt.top + (RACK_UNIT_PX * zoom - 24) / 2 }}
        />
      )}
    </div>
  );
}
