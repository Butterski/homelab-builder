import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { Edge } from '@xyflow/react';
import { toast } from 'sonner';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../../types';
import { useBuilderStore } from '../../store/builder-store';
import { DEFAULT_RACK_VIEW_CHOICE, useRackView } from '../../store/rack-view';
import { LIBRARY_AND_PROPERTIES_PX, useLibraryPanel } from '../../store/library-panel';
import { ResizableAside } from '../side-panel-shell';
import { portInfoOf, shelvedDevices } from '../rack-art-data';
import { rackCanvas } from '../../lib/rack/view';
import { dropTarget, sameDrop, type RackDrop } from '../../lib/rack/drop';
import { libraryDrag, noteLibraryDrag } from '../../lib/rack/library-drag';
import { firstPlaceFor } from '../../lib/rack/edits';
import { firstFreeSlot, itemWant, rackContents } from '../../lib/rack/occupancy';
import { RACK_ITEM_KINDS, isClassicRack, rackSpecOf, type RackFace, type RackHalf } from '../../lib/rack/geometry';
import { redrawToScale } from '../../lib/rack/switch-view';
import {
  clampZoom,
  dropOf,
  elevationThings,
  placeOf,
  rackPoint,
  viewLayout,
  zoomStep,
  type ArmedHow,
  type Carried,
  type ElevationThing,
  type FaceMode,
  type UnitCursor,
  type ViewLayout,
  type ZoomSetting,
} from './rack-view-model';
import {
  addAtCursor,
  dropFromLibrary,
  libraryDropThing,
  nextHalf,
  putDown,
  removeThing,
  rename,
  sideways,
  stepThing,
  turnAround,
} from './rack-view-actions';
import { useRackViewData, useRackViewLock } from './use-rack-view-data';
import { useRackViewShortcut } from './use-rack-view-shortcut';
import { useCarry } from './use-carry';
import { RackViewHeader } from './rack-view-header';
import { RackElevation } from './rack-elevation';
import { RackSelectionStrip } from './rack-selection-strip';
import { RackViewTray } from './rack-view-tray';
import { cableDrawing, cablesOfSelector } from './selected-cables-data';

// The rack view: the builder split in two, the canvas on the left and one rack
// drawn large on the right, where it is edited lightly. It reads the store
// through narrow selectors (use-rack-view-data.ts and the selectors below) and
// writes only through the store's rack actions, one undo step each.

/** The rack view never leaves the canvas narrower than this. */
const CANVAS_MIN_PX = 360;
const PANE_MIN_PX = 420;
const FRONT_ONLY: RackFace[] = ['front'];
const NO_LABELS: Readonly<Record<string, string>> = {};

/** Mounted by the builder for as long as it is open: the shortcut, and the pane while a rack is shown. */
export const RackViewHost = memo(function RackViewHost() {
  useRackViewShortcut();
  const rackId = useRackView(state => state.rackId);
  return rackId ? <RackViewPane key={rackId} rackId={rackId} /> : null;
});

type GraphState = { edges: Edge[]; hardwareNodes: HardwareNode[]; validationIssues: HardwareNodeValidationIssue[] };

/**
 * What the rack's devices show of the cables and checks around them: cabled
 * handles, the worst issue, and the port tooltips. Worked out when the cables,
 * devices or issues change (never on a drag frame) and handed back as the same
 * object while it is the same for these devices.
 */
function extrasSelector(ids: ReadonlySet<string>) {
  let edges: unknown = null;
  let nodes: unknown = null;
  let issues: unknown = null;
  let key = '';
  let last = {
    cabled: new Map<string, ReadonlySet<string>>(),
    issues: new Map<string, 'error' | 'warning'>(),
    portInfo: {} as Record<string, Readonly<Record<string, string>>>,
  };
  return (state: GraphState) => {
    if (state.edges === edges && state.validationIssues === issues && state.hardwareNodes === nodes) return last;
    edges = state.edges;
    issues = state.validationIssues;
    nodes = state.hardwareNodes;
    const cabled = new Map<string, Set<string>>();
    const add = (id: string, handle: string | null | undefined) => {
      if (!handle || !ids.has(id)) return;
      const set = cabled.get(id) ?? new Set<string>();
      set.add(handle);
      cabled.set(id, set);
    };
    for (const edge of state.edges) {
      add(edge.source, edge.sourceHandle);
      add(edge.target, edge.targetHandle);
    }
    const levels = new Map<string, 'error' | 'warning'>();
    for (const issue of state.validationIssues) {
      if (!issue.node_id || !ids.has(issue.node_id)) continue;
      if (issue.type === 'error') levels.set(issue.node_id, 'error');
      else if (issue.type === 'warning' && !levels.has(issue.node_id)) levels.set(issue.node_id, 'warning');
    }
    const info = portInfoOf(state.hardwareNodes, state.edges);
    const portInfo: Record<string, Readonly<Record<string, string>>> = {};
    const infoKeys: string[] = [];
    for (const id of ids) {
      const entry = info.get(id);
      if (!entry) continue;
      portInfo[id] = entry.labels;
      infoKeys.push(`${id}\n${entry.key}`);
    }
    const next = JSON.stringify({
      cabled: [...cabled].map(([id, set]) => [id, [...set].sort()]).sort(),
      levels: [...levels].sort(),
      info: infoKeys.sort(),
    });
    if (next !== key) {
      key = next;
      last = { cabled, issues: levels, portInfo };
    }
    return last;
  };
}

function useDeviceExtras(devices: readonly HardwareNode[]) {
  const idsKey = devices.map(device => device.id).join(',');
  const selector = useMemo(() => extrasSelector(new Set(idsKey ? idsKey.split(',') : [])), [idsKey]);
  return useBuilderStore(selector);
}

/**
 * While the pane leaves the canvas too narrow for the library and the
 * properties panel side by side, the library is folded; it comes back as the
 * owner left it when there is room again or the pane closes. It is folded again
 * only when the canvas becomes too narrow anew, so an owner who unfolds it keeps it.
 */
function useMakeRoomForPanels() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    useLibraryPanel.getState().setMakingRoom(narrow);
  }, [narrow]);
  useEffect(() => () => useLibraryPanel.getState().setMakingRoom(false), []);
  return useCallback(
    ({ width, room }: { width: number; room: number }) => setNarrow(room - width < LIBRARY_AND_PROPERTIES_PX),
    [],
  );
}

/** What waits on a tray chip for a free unit. */
/** A tray chip waiting for a unit, and how it was armed: the strip says "Click", "Tap" or "arrow keys, then Enter". */
type ArmedChip = (
  | { kind: 'device'; node: HardwareNode }
  | { kind: 'new-item'; itemKind: Extract<Carried, { kind: 'new-item' }>['itemKind'] }
) & { how: ArmedHow };
type Armed = ArmedChip & {
  /** Armed from the keyboard: where the cursor starts, worked out once (the first unit where it fits). */
  start: UnitCursor | null;
};

function RackViewPane({ rackId }: { rackId: string }) {
  const { rack, devices, tray, racks } = useRackViewData(rackId);
  const lock = useRackViewLock();
  const locked = lock !== null;
  const selectedNodeId = useBuilderStore(state => state.selectedNodeId);
  const pickedItem = useBuilderStore(state =>
    state.selectedRackItem?.rackId === rackId ? state.selectedRackItem.itemId : null,
  );
  const close = useRackView(state => state.close);
  const open = useRackView(state => state.open);
  const { cabled, issues, portInfo } = useDeviceExtras(devices);
  const makeRoom = useMakeRoomForPanels();
  // Whether the pane covers the canvas: below 1024 px, or with too little room beside it.
  const overlay = useRef(false);
  const onLayout = useCallback(
    (layout: { width: number; room: number }) => {
      overlay.current = window.innerWidth < 1024 || layout.room - CANVAS_MIN_PX < PANE_MIN_PX;
      makeRoom(layout);
    },
    [makeRoom],
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });
  // The zoom and faces chosen for this rack before, this session; the overview the first time.
  const [faceMode, setFaceMode] = useState<FaceMode>(() => (useRackView.getState().choices[rackId] ?? DEFAULT_RACK_VIEW_CHOICE).faces);
  const [zoomSetting, setZoomSetting] = useState<ZoomSetting>(() => (useRackView.getState().choices[rackId] ?? DEFAULT_RACK_VIEW_CHOICE).zoom);
  const remember = useRackView(state => state.remember);
  const chooseZoom = (zoom: ZoomSetting) => {
    setZoomSetting(zoom);
    remember(rackId, { zoom });
  };
  const chooseFaces = (faces: FaceMode) => {
    setFaceMode(faces);
    remember(rackId, { faces });
  };
  const [hotHandle, setHotHandle] = useState<string | null>(null);
  const [armed, setArmed] = useState<Armed | null>(null);
  // A device the pane just put into the rack is selected, but the tray keeps its tab: the cables show
  // when the owner selects a device, not when a placement does.
  const [quietId, setQuietId] = useState<string | null>(null);
  const [libraryDrop, setLibraryDrop] = useState<RackDrop | null>(null);

  const spec = useMemo(() => rackSpecOf(rack?.details), [rack?.details]);
  const classic = !!rack && isClassicRack(rack.details);

  // The size of the scrolled area decides the zoom that fits; it is there again once a classic rack is redrawn.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () =>
      setPaneSize(size =>
        size.width === element.clientWidth && size.height === element.clientHeight
          ? size
          : { width: element.clientWidth, height: element.clientHeight },
      );
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [rack?.id, classic]);

  const drawn = useMemo(() => (rack ? rackCanvas([rack, ...devices]) : null), [rack, devices]);
  // Devices standing on a shelf of this rack: no ears, the ledge under them (as on the canvas).
  const shelved = useMemo(() => (rack ? shelvedDevices([rack, ...devices]) : null), [rack, devices]);
  const view = rack ? drawn?.racks.get(rack.id) : undefined;
  const faces = useMemo(() => view?.faces ?? FRONT_ONLY, [view]);
  const liveLayout = viewLayout(faceMode, zoomSetting, spec, faces, paneSize);
  const allThings = useMemo(() => elevationThings(spec, faces, faces, devices), [spec, faces, devices]);
  const selectedAll: ElevationThing | null =
    (pickedItem
      ? allThings.find(thing => thing.kind === 'item' && thing.id === pickedItem)
      : allThings.find(thing => thing.kind === 'device' && thing.id === selectedNodeId)) ?? null;

  // The face shown follows the selection: a device picked at the rear, or sent
  // there, shows the rear (both faces when they fit).
  const selectedFace = selectedAll ? placeOf(selectedAll).face : null;
  const followKey = selectedAll ? `${selectedAll.id}:${selectedFace}` : null;
  const [followed, setFollowed] = useState(followKey);
  if (followKey !== followed) {
    setFollowed(followKey);
    if (selectedFace && !liveLayout.shown.includes(selectedFace)) {
      const both = viewLayout('auto', zoomSetting, spec, faces, paneSize).shown.length > 1;
      setFaceMode(both ? 'both' : selectedFace);
    }
  }

  const cablesSelector = useMemo(() => cablesOfSelector(selectedAll?.kind === 'device' ? selectedAll.id : null), [selectedAll?.kind, selectedAll?.id]);
  const selectedCables = useBuilderStore(cablesSelector);

  const { carry, begin } = useCarry<ViewLayout>({
    areaRef,
    trayRef,
    ghostRef,
    scrollRef,
    dropAt: (client, carried, layout) => {
      const area = areaRef.current?.getBoundingClientRect();
      if (!rack || !area) return null;
      return dropOf(rack, devices, spec, faces, rackPoint(client, area, layout.zoom, layout.crop), carried);
    },
    finish: (carried, target) => {
      if (!rack) return;
      putDown(rack, devices, carried, target);
      const fromTray = carried.kind === 'new-item' || (carried.kind === 'device' && carried.node.parent_id !== rack.id);
      if (fromTray) setQuietId(useBuilderStore.getState().selectedNodeId);
    },
  });
  // While something is carried the view keeps the faces and zoom it had when the drag began.
  const layout = carry?.view ?? liveLayout;
  const things = useMemo(
    () => allThings.filter(thing => layout.shown.includes(placeOf(thing).face)),
    [allThings, layout.shown],
  );
  const selected = selectedAll && layout.shown.includes(placeOf(selectedAll).face) ? selectedAll : null;
  const drawing = useMemo(
    () =>
      rack && selected?.kind === 'device' && selectedCables.length > 0
        ? cableDrawing(spec, faces, rack, devices, selected, selectedCables)
        : null,
    [rack, selected, selectedCables, spec, faces, devices],
  );
  const clashing = useMemo(() => {
    const ids = new Set(view?.clashIds ?? []);
    for (const [id, panel] of drawn?.panels ?? []) if (panel.clash) ids.add(id);
    return ids;
  }, [view, drawn]);

  // Ctrl+wheel zooms about the pointer; the wheel alone scrolls.
  const zoomRef = useRef(layout.zoom);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    zoomRef.current = layout.zoom;
    const element = scrollRef.current;
    if (element && pendingScroll.current) {
      element.scrollLeft = pendingScroll.current.left;
      element.scrollTop = pendingScroll.current.top;
    }
    pendingScroll.current = null;
  }, [layout.zoom]);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const before = zoomRef.current;
      const after = clampZoom(before * Math.exp(-event.deltaY * 0.0015));
      if (after === before) return;
      const box = element.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      pendingScroll.current = {
        left: ((element.scrollLeft + x) * after) / before - x,
        top: ((element.scrollTop + y) * after) / before - y,
      };
      setZoomSetting({ value: after });
      useRackView.getState().remember(rackId, { zoom: { value: after } });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [classic, rack?.id, rackId]);

  if (!rack) return null;

  const beginCarry = (carried: Carried, event: ReactPointerEvent, onClick: () => void) => begin(carried, event, liveLayout, onClick);

  const select = (thing: ElevationThing | null) => {
    setQuietId(null);
    const store = useBuilderStore.getState();
    if (!thing) store.selectNode(null);
    else if (thing.kind === 'device') store.selectNode(thing.id);
    else store.selectRackItem(rack.id, thing.id);
  };

  // Keys pressed in the pane are the pane's: the canvas must not delete or move
  // its selection for them. Undo, redo and save go through.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('[role="menu"], input, textarea, select')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (armed) setArmed(null);
      else if (selectedAll) select(null);
      else close();
      return;
    }
    if (['Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) event.stopPropagation();
  };

  // Something dragged from the library or My inventory over the rack: the same preview as on the canvas.
  const libraryDropAt = (event: DragEvent): RackDrop | null => {
    const drag = libraryDrag();
    const thing = drag ? libraryDropThing(drag) : null;
    const area = areaRef.current?.getBoundingClientRect();
    if (!thing || !area || locked || classic) return null;
    return dropTarget(rack, devices, rackPoint({ x: event.clientX, y: event.clientY }, area, layout.zoom, layout.crop), thing);
  };
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (locked || classic) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const next = libraryDropAt(event);
    if (!sameDrop(next, libraryDrop)) setLibraryDrop(next);
  };
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setLibraryDrop(null);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const drop = libraryDropAt(event) ?? libraryDrop;
    setLibraryDrop(null);
    noteLibraryDrag(null);
    if (locked || classic) return;
    dropFromLibrary(rack, event.dataTransfer, drop);
    setQuietId(useBuilderStore.getState().selectedNodeId);
  };

  const showRear = () => {
    const error = useBuilderStore.getState().updateRack(rack.id, { showRear: true });
    if (error) toast.error(error);
    else chooseFaces('auto');
  };
  const placeArmed = (cursor: UnitCursor, half: RackHalf | null) => {
    if (!armed) return;
    const placed =
      armed.kind === 'device'
        ? addAtCursor(rack, devices, cursor, half, { kind: 'tray', device: armed.node })
        : addAtCursor(rack, devices, cursor, half, { kind: 'item', itemKind: armed.itemKind });
    // Refused, it stays armed: the next tap or Enter tries elsewhere.
    if (!placed) return;
    setQuietId(useBuilderStore.getState().selectedNodeId);
    setArmed(null);
  };
  // Armed from the keyboard, the cursor starts at the first unit where the thing fits, worked out
  // here once: an autosave that replaces the devices must not send it back.
  const startOf = (next: ArmedChip): UnitCursor | null => {
    if (next.how !== 'keyboard') return null;
    if (next.kind === 'device') {
      const place = firstPlaceFor(useBuilderStore.getState().hardwareNodes, next.node, rack.id);
      if (!place) return null;
      const column = place.side ? (`${place.side}-channel` as const) : (place.half ?? 'left');
      return { face: place.face, slot: place.slot, column };
    }
    const want = itemWant({ kind: next.itemKind, units: RACK_ITEM_KINDS[next.itemKind].units, face: 'front', half: null });
    const slot = firstFreeSlot(spec, rackContents(spec, devices).blocks, want, 'top');
    return slot === null ? null : { face: 'front', slot, column: 'left' };
  };
  const arm = (chip: ArmedChip) => {
    const next: Armed = { ...chip, start: startOf(chip) };
    const fromKeyboard = next.how === 'keyboard';
    const same =
      armed &&
      ((armed.kind === 'device' && next.kind === 'device' && armed.node.id === next.node.id) ||
        (armed.kind === 'new-item' && next.kind === 'new-item' && armed.itemKind === next.itemKind));
    setArmed(same ? null : next);
    if (!same && fromKeyboard) areaRef.current?.focus({ preventScroll: true });
  };

  const armedLabel = armed ? (armed.kind === 'device' ? armed.node.name : RACK_ITEM_KINDS[armed.itemKind].label) : null;
  const carryingFromRack =
    !!carry && carry.carried.kind !== 'new-item' && !(carry.carried.kind === 'device' && carry.carried.node.parent_id !== rack.id);
  const carriedName = carry ? (carry.carried.kind === 'device' ? carry.carried.node.name : carry.carried.kind === 'item' ? carry.carried.item.label : 'Accessory') : null;
  const carriedId = carry ? (carry.carried.kind === 'device' ? carry.carried.node.id : carry.carried.kind === 'item' ? carry.carried.item.id : null) : null;

  return (
    <ResizableAside
      storageKey="hlb-rack-view-width"
      resizeLabel="Resize the rack view"
      label={`Rack view: ${rack.name}`}
      defaultWidth={room => room / 2}
      minWidth={PANE_MIN_PX}
      maxWidth={room => room - CANVAS_MIN_PX}
      overlayBelow="lg"
      onLayout={onLayout}
      className="rack-view"
    >
      <div className="flex h-full min-h-0 flex-col" onKeyDown={onKeyDown}>
        <RackViewHeader
          rackId={rack.id}
          racks={racks}
          spec={spec}
          view={classic ? null : (view ?? null)}
          faces={faces}
          shown={layout.shown}
          faceMode={faceMode}
          zoom={layout.zoom}
          fit={'value' in zoomSetting ? null : layout.fit}
          locked={locked}
          classic={classic}
          onPickRack={open}
          onFaceMode={chooseFaces}
          onShowRear={showRear}
          onZoom={chooseZoom}
          onZoomStep={direction => chooseZoom({ value: zoomStep(layout.zoom, direction) })}
          onShowOnCanvas={() => {
            useBuilderStore.getState().requestCanvasFocus([rack.id]);
            // Over the canvas (a phone, a narrow window) the pane would hide what it shows: it closes.
            if (overlay.current) close();
          }}
          onClose={close}
        />
        {classic ? (
          <div className="rack-view-notice m-4 rounded-lg border p-4 text-sm">
            <p>{rack.name} is a classic rack. Redraw it to scale to edit it here.</p>
            <button
              type="button"
              disabled={locked}
              onClick={() => redrawToScale(rack.id)}
              className="mt-3 inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            >
              Redraw to scale
            </button>
            {lock && <p className="mt-2 text-xs text-muted-foreground">{lock}</p>}
          </div>
        ) : (
          <>
            {lock && (
              <p className="rack-view-lock shrink-0 border-b px-3 py-1.5 text-xs" role="status">
                {lock}
              </p>
            )}
            <div
              ref={scrollRef}
              className="rack-view-scroll min-h-0 flex-1 overflow-auto"
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
            >
              {view && (
                <div className="rack-view-center">
                <RackElevation
                  rack={rack}
                  devices={devices}
                  tray={tray}
                  spec={spec}
                  faces={faces}
                  layout={layout}
                  view={view}
                  things={things}
                  selected={selected}
                  locked={locked}
                  clashing={clashing}
                  cabled={cabled}
                  issues={issues}
                  portInfo={portInfo}
                  shelved={shelved}
                  drawing={drawing}
                  hotHandle={hotHandle}
                  areaRef={areaRef}
                  scrollRef={scrollRef}
                  drop={carry?.drop ?? libraryDrop}
                  carriedId={carriedId}
                  carrying={!!carry}
                  armedName={armedLabel}
                  armedCursor={armed?.start ?? null}
                  onBegin={beginCarry}
                  onSelect={select}
                  onPlaceArmed={placeArmed}
                />
                </div>
              )}
            </div>
            <p id="rack-view-keys" className="sr-only">
              Arrow keys move the selected device or accessory one unit, five with Shift; Left and Right change its
              half, channel or face; Delete takes it out. With nothing selected, the arrow keys move along the units,
              halves and side channels, and Enter selects what is there or adds something to a free unit. Escape
              clears the selection, then closes the rack view.
            </p>
            <div role="status" className="sr-only">
              {selected ? `Selected: ${selected.name}` : ''}
            </div>
            <RackSelectionStrip
              spec={spec}
              thing={selected}
              locked={locked}
              armedName={armedLabel}
              armedHow={armed?.how ?? null}
              onStep={direction => selected && stepThing(rack, devices, selected, direction, 1)}
              onFace={() => selected && turnAround(rack, selected)}
              onHalf={() => selected && nextHalf(rack, selected)}
              onSide={() => {
                if (selected?.kind !== 'device' || !selected.mount.side) return;
                sideways(rack, selected, selected.mount.side === 'left' ? 'right' : 'left');
              }}
              onRemove={() => selected && removeThing(rack, devices, selected)}
              onRename={name => selected && rename(rack, selected, name)}
              onDisarm={() => setArmed(null)}
            />
            <RackViewTray
              ref={trayRef}
              tray={tray}
              locked={locked}
              armed={armed ? (armed.kind === 'device' ? armed.node.id : armed.itemKind) : null}
              takesOut={!!carry?.overTray && carryingFromRack}
              cables={
                selected?.kind === 'device'
                  ? { deviceId: selected.id, labels: portInfo[selected.id] ?? NO_LABELS, quiet: selected.id === quietId }
                  : null
              }
              onHot={setHotHandle}
              carryingFromRack={carryingFromRack}
              onBegin={beginCarry}
              onArmDevice={(device, how) => arm({ kind: 'device', node: device, how })}
              onArmItem={(kind, how) => arm({ kind: 'new-item', itemKind: kind, how })}
            />
          </>
        )}
      </div>
      {createPortal(
        <div ref={ghostRef} className="rack-view-ghost" hidden={!carry} aria-hidden>
          {carriedName}
        </div>,
        document.body,
      )}
    </ResizableAside>
  );
}
