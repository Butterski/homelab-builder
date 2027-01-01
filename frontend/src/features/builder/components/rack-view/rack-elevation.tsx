import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { toast } from 'sonner';
import type { HardwareNode } from '../../../../types';
import { cn } from '../../../../lib/utils';
import { useBuilderStore } from '../../store/builder-store';
import { DeviceFace, RackBackdrop, RackDropArt, RackItemPlate } from '../rack-art';
import { detailForZoom, panelGeometry, panelStatus, type OnShelf } from '../rack-art-data';
import {
  RACK_EQUIPMENT_PX,
  RACK_UNIT_PX,
  equipmentLeft,
  rackBox,
  stripRect,
  unitLabel,
  unitTop,
  unitsRect,
  type RackFace,
  type RackHalf,
  type RackSpec,
} from '../../lib/rack/geometry';
import type { RackDrop } from '../../lib/rack/drop';
import { rackContents } from '../../lib/rack/occupancy';
import type { RackView } from '../../lib/rack/view';
import {
  STAGE_PAD_PX,
  accessibleName,
  cursorAt,
  cursorSideways,
  cursorText,
  freeAtCursor,
  isTouchPointer,
  placeOf,
  rackPoint,
  sameCursor,
  takenText,
  thingAt,
  type Carried,
  type ElevationThing,
  type UnitCursor,
  type ViewLayout,
} from './rack-view-model';
import { addAtCursor, removeThing, sideways, stepThing } from './rack-view-actions';
import { RackAddMenu } from './rack-add-menu';
import { SelectedCableLabels, SelectedCables } from './selected-cables';
import type { CableDrawing } from './selected-cables-data';

// The rack drawn large: the same pictures as the rack card (rack-art.tsx), in
// rack-card coordinates, scaled by the zoom and cropped to the faces shown;
// only what is on those faces is drawn. The pointer is divided by the zoom to
// land in those coordinates, so the drop preview and its refusal text are the
// canvas's (dropTarget). The area never scrolls by itself: the scrolled box
// around it does, and the pointer maths reads where the area really is.

interface ElevationProps {
  rack: HardwareNode;
  devices: readonly HardwareNode[];
  tray: readonly HardwareNode[];
  spec: RackSpec;
  faces: RackFace[];
  layout: ViewLayout;
  view: RackView;
  things: ElevationThing[];
  selected: ElevationThing | null;
  locked: boolean;
  /** Devices and accessories that take the same units as something else. */
  clashing: ReadonlySet<string>;
  cabled: ReadonlyMap<string, ReadonlySet<string>>;
  issues: ReadonlyMap<string, 'error' | 'warning'>;
  portInfo: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Devices standing on a shelf (shelvedDevices). */
  shelved: ReadonlyMap<string, OnShelf> | null;
  /** The cables of the selected device, routed; null when no device is selected. */
  drawing: CableDrawing | null;
  /** The cable whose row in the cable list is hovered. */
  hotHandle: string | null;
  areaRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** What is being dragged over the rack would go here (a drag in the pane, or from the library). */
  drop: RackDrop | null;
  carriedId: string | null;
  carrying: boolean;
  /** A tray chip waiting for a unit: the next click on a free unit (or Enter) puts it there. */
  armedName: string | null;
  /** Where the cursor starts for something armed from the keyboard: the first unit where it fits. */
  armedCursor: UnitCursor | null;
  onBegin: (carried: Carried, event: ReactPointerEvent, onClick: () => void) => void;
  onSelect: (thing: ElevationThing | null) => void;
  onPlaceArmed: (cursor: UnitCursor, half: RackHalf | null) => void;
}

export function RackElevation(props: ElevationProps) {
  const {
    rack, devices, tray, spec, faces, layout, view, things, selected, locked, clashing, cabled, issues, portInfo, shelved, drawing, hotHandle,
    areaRef, scrollRef, drop, carriedId, carrying, armedName, armedCursor, onBegin, onSelect, onPlaceArmed,
  } = props;
  const { shown, crop, zoom } = layout;
  const simpleMode = useBuilderStore(state => state.simpleMode);
  const [cursor, setCursor] = useState<UnitCursor | null>(null);
  // Moved by the keys (or set for them): then it is drawn even over a panel, so it is never lost.
  const [keyed, setKeyed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [announce, setAnnounce] = useState('');
  const box = rackBox(spec, faces);
  const contents = useMemo(() => rackContents(spec, devices), [spec, devices]);
  const detail = detailForZoom(zoom);
  // A cursor on a face no longer shown is forgotten.
  const liveCursor = cursor && shown.includes(cursor.face) && cursor.slot < spec.size ? cursor : null;
  const free = liveCursor ? freeAtCursor(spec, contents, liveCursor) : null;

  // A rect of the rack card comes into sight: the scrolled box moves, never the area.
  const scrollToRect = (rect: { x: number; y: number; width: number; height: number }) => {
    const scroller = scrollRef.current;
    const area = areaRef.current;
    if (!scroller || !area) return;
    const top = area.offsetTop + (rect.y - crop.y) * zoom;
    const bottom = top + rect.height * zoom;
    if (top < scroller.scrollTop) scroller.scrollTop = Math.max(0, top - 8);
    else if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight + 8;
    const left = area.offsetLeft + (rect.x - crop.x) * zoom;
    const right = left + rect.width * zoom;
    if (left < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, left - 8);
    else if (right > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = right - scroller.clientWidth + 8;
  };
  // What the keys moved, or what was picked on the canvas, comes into sight.
  const selectedPlace = selected ? placeOf(selected) : null;
  const selectedKey = selected ? `${selected.id}:${selectedPlace!.slot}:${selectedPlace!.face}` : null;
  useLayoutEffect(() => {
    if (selected) scrollToRect(selected.rect);
    // Only when the selection or where it stands changes; the zoom and crop are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  // Armed from the keyboard, the cursor goes to the first unit where the thing fits.
  const [armedFor, setArmedFor] = useState(armedCursor);
  if (armedCursor !== armedFor) {
    setArmedFor(armedCursor);
    if (armedCursor) {
      setCursor(armedCursor);
      setKeyed(true);
    }
  }
  // What the last press on the elevation was made with: a finger or a pen have no hover, so a tap sets the cursor.
  const pressedWith = useRef<string>('mouse');

  // Something armed is put at the cursor's unit when it is free; on taken units the owner is told why not.
  const placeAt = (at: UnitCursor) => {
    const here = freeAtCursor(spec, contents, at);
    if (here) {
      onPlaceArmed(at, here.half);
      return;
    }
    toast.error(takenText(spec, contents, at));
  };
  // The point under the pointer, as a unit of the elevation.
  const cursorOfEvent = (event: { clientX: number; clientY: number }) => {
    const area = areaRef.current?.getBoundingClientRect();
    return area ? cursorAt(spec, faces, shown, rackPoint({ x: event.clientX, y: event.clientY }, area, zoom, crop)) : null;
  };

  // The cursor's start comes into sight when something is armed from the keyboard.
  useLayoutEffect(() => {
    if (armedCursor) scrollToRect(unitsRect(spec, faces, { slot: armedCursor.slot, units: 1, face: armedCursor.face, half: null }));
    // Only when a new start is given.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armedCursor]);

  const moveCursor = (next: UnitCursor | null) => {
    if (menuOpen || sameCursor(cursor, next)) return;
    setCursor(next);
    setKeyed(false);
  };
  // The keyboard's cursor stays in sight as it walks.
  const moveCursorByKey = (next: UnitCursor) => {
    setCursor(next);
    setKeyed(true);
    setAnnounce(cursorText(spec, things, contents, next));
    scrollToRect(unitsRect(spec, faces, { slot: next.slot, units: 1, face: next.face, half: null }));
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (carrying || menuOpen || isTouchPointer(event.pointerType)) return;
    const area = areaRef.current?.getBoundingClientRect();
    if (!area) return;
    moveCursor(cursorAt(spec, faces, shown, rackPoint({ x: event.clientX, y: event.clientY }, area, zoom, crop)));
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
    if (selected && !armedName) {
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
    const at: UnitCursor = liveCursor ?? { face: shown[0], slot: 0, column: 'left' };
    if (vertical) {
      handled();
      moveCursorByKey({ ...at, slot: liveCursor ? Math.min(spec.size - 1, Math.max(0, at.slot + vertical * step)) : 0 });
    } else if (horizontal) {
      handled();
      moveCursorByKey(cursorSideways(at, shown, horizontal === 'left' ? -1 : 1));
    } else if (event.key === 'Enter' || event.key === ' ') {
      handled();
      if (!liveCursor) {
        moveCursorByKey(at);
        return;
      }
      if (locked) return;
      const thing = thingAt(things, liveCursor);
      if (armedName) placeAt(liveCursor);
      else if (thing) onSelect(thing);
      else if (free) setMenuOpen(true);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      handled();
    }
  };

  const toArea = (x: number, y: number) => ({ left: (x - crop.x) * zoom, top: (y - crop.y) * zoom });
  const cursorRect = !liveCursor
    ? null
    : liveCursor.column === 'left-channel' || liveCursor.column === 'right-channel'
      ? stripRect(spec, faces, { slot: liveCursor.slot, units: 1, face: liveCursor.face, side: liveCursor.column === 'left-channel' ? 'left' : 'right' })
      : unitsRect(spec, faces, { slot: liveCursor.slot, units: 1, face: liveCursor.face, half: free ? free.half : liveCursor.column });
  const plusAt =
    liveCursor && free
      ? toArea(equipmentLeft(spec, faces, liveCursor.face) + (free.half === 'right' ? RACK_EQUIPMENT_PX[spec.width] / 2 : 0), unitTop(liveCursor.slot))
      : null;
  const where = liveCursor ? `${unitLabel(spec, liveCursor.slot, 1)}, ${liveCursor.face}${free?.half ? `, ${free.half} half` : ''}` : '';

  return (
    <div
      ref={areaRef}
      role="region"
      aria-label={`Elevation of ${rack.name}`}
      aria-describedby="rack-view-keys"
      tabIndex={0}
      data-rack-view-area=""
      className={cn('rack-view-area', locked && 'is-locked', carrying && 'is-carrying', armedName && 'is-armed')}
      style={{ width: crop.width * zoom, height: crop.height * zoom, margin: STAGE_PAD_PX }}
      onPointerMove={onPointerMove}
      // A finger leaves no hover behind: the cursor a tap set stays (with its "+").
      onPointerLeave={event => !isTouchPointer(event.pointerType) && moveCursor(null)}
      onPointerDown={event => {
        pressedWith.current = event.pointerType;
        const target = event.target instanceof Element ? event.target : null;
        // A finger or a pen decide on the click: a press may still become a scroll.
        if (isTouchPointer(event.pointerType)) return;
        if (event.button !== 0 || locked || target?.closest('.rack-view-plus')) return;
        // A tray chip waiting for a unit goes to the unit clicked; on a panel it says what takes it and stays armed.
        if (armedName) {
          event.preventDefault();
          const at = cursorOfEvent(event);
          if (at) placeAt(at);
          return;
        }
        if (target?.closest('.rack-view-thing')) return;
        // A press on the rack itself (not on a panel) clears the selection.
        onSelect(null);
      }}
      onClick={event => {
        if (!isTouchPointer(pressedWith.current) || locked) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('.rack-view-plus')) return;
        const at = cursorOfEvent(event);
        // A tap: with something armed it goes to the unit tapped (on a panel: what takes it); else a free unit shows its "+".
        if (armedName) {
          if (at) placeAt(at);
          return;
        }
        if (target?.closest('.rack-view-thing')) return;
        if (at && freeAtCursor(spec, contents, at)) {
          setCursor(at);
          setKeyed(false);
          return;
        }
        setCursor(null);
        onSelect(null);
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
        <RackBackdrop spec={spec} faces={faces} shadows={view.shadows.filter(shadow => shown.includes(shadow.face))} />
        {things.map(thing => {
          const isSelected = selected?.id === thing.id;
          const common = {
            'aria-label': accessibleName(spec, thing),
            'aria-pressed': isSelected,
            tabIndex: -1,
            onPointerDown: (event: ReactPointerEvent) => {
              // With a chip armed, a press on a panel is a try to put the chip there (the area handles it).
              if (locked || armedName) return;
              areaRef.current?.focus({ preventScroll: true });
              // Held where it was grabbed: the thing keeps its units until the pointer has moved half a
              // unit, and its half or channel until its own middle crosses the rack's.
              const area = areaRef.current?.getBoundingClientRect();
              const grab = area ? rackPoint({ x: event.clientX, y: event.clientY }, area, zoom, crop) : null;
              const anchorY = grab ? grab.y - unitTop(placeOf(thing).slot) : undefined;
              const anchorX = grab ? grab.x - thing.rect.x : undefined;
              onBegin(
                thing.kind === 'device'
                  ? { kind: 'device', node: thing.node, anchorY, anchorX }
                  : { kind: 'item', item: thing.item, anchorY, anchorX },
                event,
                () => onSelect(thing),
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
              watts={node.power_draw}
              geometry={panelGeometry(node.type, node.details, spec.width, simpleMode)}
              status={panelStatus(node.type, node.details, node.vms, node.internal_components, issues.get(node.id))}
              clash={clashing.has(node.id)}
              cabled={cabled.get(node.id)}
              portInfo={portInfo[node.id]}
              shelf={shelved?.get(node.id)}
              detail={detail}
              selected={isSelected}
              className={cn('rack-view-thing', carriedId === thing.id && 'is-carried')}
              style={{ position: 'absolute', left: thing.rect.x, top: thing.rect.y }}
              {...common}
            />
          );
        })}
        {/* Over the panels: on a taken unit the keyboard's cursor must still be seen. */}
        {cursorRect && !carrying && (free || keyed || armedName) && (
          <span
            className={cn('rack-view-cursor', !free && 'is-taken')}
            style={{ left: cursorRect.x, top: cursorRect.y, width: cursorRect.width, height: cursorRect.height }}
            aria-hidden
          />
        )}
        {drawing && !carrying && <SelectedCables drawing={drawing} zoom={zoom} hot={hotHandle} />}
        {drop && <RackDropArt spec={spec} faces={faces} drop={drop} />}
      </div>
      {drawing && !carrying && (
        <SelectedCableLabels drawing={drawing} spec={spec} faces={faces} zoom={zoom} crop={crop} hot={hotHandle} />
      )}
      {liveCursor && free && !carrying && !locked && !armedName && plusAt && (
        <RackAddMenu
          where={where}
          tray={tray}
          open={menuOpen}
          onOpenChange={open => {
            setMenuOpen(open);
            if (!open) areaRef.current?.focus({ preventScroll: true });
          }}
          onChoose={choice => addAtCursor(rack, devices, liveCursor, free.half, choice)}
          style={{ left: plusAt.left + 4, top: plusAt.top + (RACK_UNIT_PX * zoom - 24) / 2 }}
        />
      )}
      <div role="status" className="sr-only">
        {announce}
      </div>
    </div>
  );
}
