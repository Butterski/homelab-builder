import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useBuilderStore } from '../../store/builder-store';
import { useRackView } from '../../store/rack-view';
import { ResizableAside } from '../side-panel-shell';
import { rackFigures } from '../rack-art-data';
import { rackCanvas } from '../../lib/rack/view';
import { firstPlaceFor } from '../../lib/rack/edits';
import { isClassicRack, rackSpecOf, type RackFace, type RackItemKind } from '../../lib/rack/geometry';
import { switchToNewView } from '../../lib/rack/switch-view';
import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../../types';
import {
  clampZoom,
  cropOf,
  dropOf,
  elevationThings,
  fitZoom,
  rackPoint,
  shownFaces,
  zoomStep,
  type ElevationThing,
  type FaceMode,
} from './rack-view-model';
import { nextHalf, putDown, removeThing, sideways, stepThing, turnAround } from './rack-view-actions';
import { useRackViewData, useRackViewLock } from './use-rack-view-data';
import { useRackViewShortcut } from './use-rack-view-shortcut';
import { useCarry } from './use-carry';
import { RackViewHeader, type ZoomSetting } from './rack-view-header';
import { RackElevation } from './rack-elevation';
import { RackSelectionStrip } from './rack-selection-strip';
import { RackViewTray } from './rack-view-tray';

// The rack view: the builder split in two, the canvas on the left and one rack
// drawn large on the right, where it is edited lightly. It reads the store
// through narrow selectors (use-rack-view-data.ts) and writes only through
// the store's rack actions, one undo step each.

/** The rack view never leaves the canvas narrower than this. */
const CANVAS_MIN_PX = 360;
const PANE_MIN_PX = 420;
const FRONT_ONLY: RackFace[] = ['front'];

/** Mounted by the builder for as long as it is open: the shortcut, and the pane while a rack is shown. */
export const RackViewHost = memo(function RackViewHost() {
  useRackViewShortcut();
  const rackId = useRackView(state => state.rackId);
  return rackId ? <RackViewPane key={rackId} rackId={rackId} /> : null;
});

/** The cabled handles and the worst issue of the rack's devices, as one string: equal while nothing of them changes. */
function extrasSelector(ids: ReadonlySet<string>) {
  let edges: unknown = null;
  let issues: unknown = null;
  let key = '';
  return (state: { edges: Edge[]; validationIssues: HardwareNodeValidationIssue[] }) => {
    if (state.edges === edges && state.validationIssues === issues) return key;
    edges = state.edges;
    issues = state.validationIssues;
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
    const levels: Record<string, 'error' | 'warning'> = {};
    for (const issue of state.validationIssues) {
      if (!issue.node_id || !ids.has(issue.node_id)) continue;
      if (issue.type === 'error') levels[issue.node_id] = 'error';
      else if (issue.type === 'warning' && !levels[issue.node_id]) levels[issue.node_id] = 'warning';
    }
    key = JSON.stringify({
      cabled: [...cabled].map(([id, set]) => [id, [...set].sort()]).sort(),
      levels: Object.entries(levels).sort(),
    });
    return key;
  };
}

function useDeviceExtras(devices: readonly HardwareNode[]) {
  const idsKey = devices.map(device => device.id).join(',');
  const selector = useMemo(() => extrasSelector(new Set(idsKey ? idsKey.split(',') : [])), [idsKey]);
  const key = useBuilderStore(selector);
  return useMemo(() => {
    const parsed = JSON.parse(key || '{"cabled":[],"levels":[]}') as {
      cabled: Array<[string, string[]]>;
      levels: Array<[string, 'error' | 'warning']>;
    };
    return {
      cabled: new Map(parsed.cabled.map(([id, handles]) => [id, new Set(handles)] as const)),
      issues: new Map(parsed.levels),
    };
  }, [key]);
}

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
  const { cabled, issues } = useDeviceExtras(devices);

  const scrollRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });
  const [faceMode, setFaceMode] = useState<FaceMode>('auto');
  const [zoomSetting, setZoomSetting] = useState<ZoomSetting>({ fit: 'width' });

  // The size of the scrolled area decides the zoom that fits.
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
  }, [rack?.id]);

  const spec = useMemo(() => rackSpecOf(rack?.details), [rack?.details]);
  const classic = !!rack && isClassicRack(rack.details);
  const drawn = useMemo(
    () => (rack ? rackCanvas([rack, ...devices]) : null),
    [rack, devices],
  );
  const view = rack ? drawn?.racks.get(rack.id) : undefined;
  const faces = view?.faces ?? FRONT_ONLY;
  const shown = shownFaces(faceMode, spec, faces, paneSize.width);
  const crop = cropOf(spec, faces, shown);
  const zoom =
    'value' in zoomSetting
      ? zoomSetting.value
      : zoomSetting.fit === 'width'
        ? fitZoom(paneSize.width, crop.width)
        : fitZoom(paneSize.height, crop.height);
  const things = useMemo(() => elevationThings(spec, faces, devices), [spec, faces, devices]);
  const clashing = useMemo(() => {
    const ids = new Set(view?.clashIds ?? []);
    for (const [id, panel] of drawn?.panels ?? []) if (panel.clash) ids.add(id);
    return ids;
  }, [view, drawn]);
  const selected: ElevationThing | null =
    (pickedItem
      ? things.find(thing => thing.kind === 'item' && thing.id === pickedItem)
      : things.find(thing => thing.kind === 'device' && thing.id === selectedNodeId)) ?? null;

  // Ctrl+wheel zooms about the pointer; the wheel alone scrolls.
  const zoomRef = useRef(zoom);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    zoomRef.current = zoom;
    const element = scrollRef.current;
    if (element && pendingScroll.current) {
      element.scrollLeft = pendingScroll.current.left;
      element.scrollTop = pendingScroll.current.top;
    }
    pendingScroll.current = null;
  }, [zoom]);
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
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [classic, rack?.id]);

  const { carry, begin } = useCarry({
    areaRef,
    trayRef,
    ghostRef,
    scrollRef,
    dropAt: (client, carried) => {
      const area = areaRef.current?.getBoundingClientRect();
      if (!rack || !area) return null;
      return dropOf(rack, devices, spec, faces, rackPoint(client, area, zoom, crop), carried);
    },
    finish: (carried, target) => {
      if (rack) putDown(rack, devices, carried, target);
    },
  });

  if (!rack) return null;

  const select = (thing: ElevationThing | null) => {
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
      if (selected) select(null);
      else close();
      return;
    }
    if (['Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) event.stopPropagation();
  };

  const showRear = () => {
    const error = useBuilderStore.getState().updateRack(rack.id, { showRear: true });
    if (error) toast.error(error);
    else setFaceMode('auto');
  };
  const mountFirstFree = (device: HardwareNode) => {
    const place = firstPlaceFor(useBuilderStore.getState().hardwareNodes, device, rack.id);
    if (!place) {
      toast.error(`${rack.name} has no free units for ${device.name}.`);
      return;
    }
    putDown(rack, devices, { kind: 'device', node: device }, { ...place, rackId: rack.id, deviceId: device.id, fits: true, label: '' });
  };
  const addItem = (kind: RackItemKind) => {
    const error = useBuilderStore.getState().addRackItem(rack.id, kind);
    if (error) toast.error(error);
  };

  const showsRear = faces.includes('rear');
  const figures = view && !classic ? rackFigures(spec, view, showsRear, Infinity) : [];
  const carryingFromRack = !!carry && carry.carried.kind !== 'new-item' && !(carry.carried.kind === 'device' && carry.carried.node.parent_id !== rack.id);
  const carriedName = carry ? (carry.carried.kind === 'device' ? carry.carried.node.name : carry.carried.kind === 'item' ? carry.carried.item.label : null) : null;

  return (
    <ResizableAside
      storageKey="hlb-rack-view-width"
      resizeLabel="Resize the rack view"
      label={`Rack view: ${rack.name}`}
      defaultWidth={room => room / 2}
      minWidth={PANE_MIN_PX}
      maxWidth={room => room - CANVAS_MIN_PX}
      overlayBelow="lg"
      className="rack-view"
    >
      <div className="flex h-full min-h-0 flex-col" onKeyDown={onKeyDown}>
        <RackViewHeader
          rackId={rack.id}
          racks={racks}
          figures={figures}
          faces={faces}
          shown={shown}
          faceMode={faceMode}
          zoom={zoom}
          zoomSetting={zoomSetting}
          locked={locked}
          classic={classic}
          onPickRack={open}
          onFaceMode={setFaceMode}
          onShowRear={showRear}
          onZoom={setZoomSetting}
          onZoomStep={direction => setZoomSetting({ value: zoomStep(zoom, direction) })}
          onShowOnCanvas={() => useBuilderStore.getState().requestCanvasFocus([rack.id])}
          onClose={close}
        />
        {classic ? (
          <div className="rack-view-notice m-4 rounded-lg border p-4 text-sm">
            <p>{rack.name} still uses the classic view. Switch it to the new rack view to edit it here.</p>
            <button
              type="button"
              disabled={locked}
              onClick={() => switchToNewView(rack.id)}
              className="mt-3 inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            >
              Switch to the new view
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
            <div ref={scrollRef} className="rack-view-scroll min-h-0 flex-1 overflow-auto">
              {view && (
                <RackElevation
                  rack={rack}
                  devices={devices}
                  tray={tray}
                  spec={spec}
                  faces={faces}
                  shown={shown}
                  view={view}
                  things={things}
                  selected={selected}
                  zoom={zoom}
                  crop={crop}
                  locked={locked}
                  clashing={clashing}
                  cabled={cabled}
                  issues={issues}
                  areaRef={areaRef}
                  carry={carry}
                  onBegin={begin}
                  onSelect={select}
                />
              )}
            </div>
            <p id="rack-view-keys" className="sr-only">
              Arrow keys move the selected device or accessory one unit, five with Shift; Left and Right change its
              half, channel or face; Delete takes it out. With nothing selected, the arrow keys move along the units
              and Enter selects what is there or adds something to a free unit. Escape clears the selection, then
              closes the rack view.
            </p>
            <div role="status" className="sr-only">
              {selected ? `Selected: ${selected.name}` : ''}
            </div>
            <RackSelectionStrip
              spec={spec}
              thing={selected}
              locked={locked}
              onStep={direction => selected && stepThing(rack, devices, selected, direction, 1)}
              onFace={() => selected && turnAround(rack, selected)}
              onHalf={() => selected && nextHalf(rack, selected)}
              onSide={() => {
                if (selected?.kind !== 'device' || !selected.mount.side) return;
                sideways(rack, selected, selected.mount.side === 'left' ? 'right' : 'left');
              }}
              onRemove={() => selected && removeThing(rack, devices, selected)}
              onRename={label => {
                if (selected?.kind !== 'item') return;
                const error = useBuilderStore.getState().updateRackItem(rack.id, selected.id, { label });
                if (error) toast.error(error);
              }}
            />
            <RackViewTray
              ref={trayRef}
              tray={tray}
              locked={locked}
              takesOut={!!carry?.overTray && carryingFromRack}
              carryingFromRack={carryingFromRack}
              onBegin={begin}
              onMountFirstFree={mountFirstFree}
              onAddItem={addItem}
            />
          </>
        )}
      </div>
      {createPortal(
        <div ref={ghostRef} className="rack-view-ghost" hidden={!carry} aria-hidden>
          {carriedName ?? (carry?.carried.kind === 'new-item' ? 'Accessory' : '')}
        </div>,
        document.body,
      )}
    </ResizableAside>
  );
}
