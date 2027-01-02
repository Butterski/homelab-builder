import React, { lazy, Suspense, useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ReactFlow,
  Controls,
  useReactFlow,
  ViewportPortal,
  type NodeTypes,
  type Node as ReactFlowNode,
  ReactFlowProvider,
  Panel,
  ConnectionMode,
  ControlButton,
  useReactFlowStoreApi,
  useViewportStore,
  type EdgeChangeset,
  type NodeChangeset,
  type ViewportStore,
} from '@xyflow/react';
import { toast } from 'sonner';
import { Maximize } from 'lucide-react';
import '@xyflow/react/style.css';
import type { EventData, Step } from 'react-joyride';
import { useBuilderStore } from '../store/builder-store';
import { useShallow } from 'zustand/react/shallow';
import { startAutosave } from '../store/autosave';
import { ApiError } from '../../../lib/api';
import { saveErrorMessage } from '../lib/save-state';
import { ProjectMenu } from './project-menu';
import { LoadingScreen } from '../../../components/ui/loading-screen';
import { HardwareToolbox } from './hardware-toolbox';
import { FAR_ZOOM } from '../lib/far-zoom';
import { HardwareNode as HardwareNodeComponent } from './hardware-node';
import { RackCardNode } from './classic-rack-node';
import { CanvasSideColumn } from './canvas-side-column';
import { useFullInterface, useSetInterfaceMode } from '../../../lib/interface-mode';
import { withPowerCablesHidden } from '../lib/simple-mode';
import { AdvancedHeaderButtons, HiddenSettingsNotice } from './canvas-header-actions';
import { ViewMenu } from './view-menu';
import type { EdgePreferences, HardwareType, HardwareNode } from '../../../types';
import { toPng, toSvg } from 'html-to-image';
import {
  nodeHasDynamicPorts,
  canNodeBeNested,
  canNodeHostNested,
  canNodeHostVMs,
} from '../../../lib/hardware-config';
import { checkConnection, type LinkEnd } from '../lib/connection-rules';
import { getNodePortCount } from '../lib/port-count';
import {
  POWER_IN_PREFIX,
  POWER_OUT_PREFIX,
  powerHandleIndex,
  powerInputCount,
  powerOutputCount,
} from '../lib/power-ports';
import { isNatDownstreamEdge } from '../lib/network-zone';
import { withFreshChildIds } from '../lib/hardware-instance';
import { walkZone } from '../lib/zone-walk';
import { installComponent, placeDevice } from '../../inventory/lib/place';
import type { InventoryDragData } from '../../inventory/lib/inventory';
import { useUpgradeHints } from '../../inventory/hooks/use-upgrade-hints';
import { upgradeHintText } from '../../inventory/lib/upgrade-hints';
import { useAuth } from '../../auth/hooks/use-auth';

import { CanvasGrid } from './canvas-grid';
import { useCanvasMoving } from '../hooks/use-canvas-moving';
import { CableLayer } from './cable-layer';
import { CustomEdge } from './custom-edge';
import { isGamingKind } from '../../gaming/lib/kind';
import { PolishMenu } from './polish-menu';
import { ProposalBanner } from './proposal-banner';
import { ProposalEdge } from './proposal-edge';
import { ProposalReviewBar } from './proposal-review-bar';
import { ProposalReviewPanel } from './proposal-review-panel';
import { SidePanelShell } from './side-panel-shell';
import { RackViewHost } from './rack-view/rack-view-pane';
import { useProposals } from '../hooks/use-proposals';
import { AssistantActivityPill } from '../../assistant/components/activity-pill';
import { AssistantLauncher } from '../../assistant/components/assistant-launcher';
import { AssistantPanel } from '../../assistant/components/assistant-panel';
import { useAssistantStore, type ChatProposal } from '../../assistant/store/assistant-store';
import type { DraftEvent } from '../../assistant/api/chat';
import { saveCanvasForAssistant } from '../../assistant/lib/save-canvas';
import { useAssistantSettings } from '../../settings/api/assistant-settings';
import { randomUUID } from '../../../lib/uuid';
import { VersionCompareBar } from '../../versions/components/version-compare-bar';
import { VersionComparePanel } from '../../versions/components/version-compare-panel';
import { useBatchedNodeInternals } from '../lib/node-internals';
import { useAddressPlanPanel } from '../../address-plan/store/address-plan-panel';
import { useHistoryPanel } from '../../versions/store/history-panel';
import { useTrafficPanel } from '../../traffic/store/traffic-panel';
import { useTableViewPanel } from '../../table-view/store/table-view-panel';
import { useBackupsPanel } from '../../backups/store/backups-panel';
import { usePasteImportPanel } from '../../imports/store/paste-import-panel';
import { sitesToOutline } from '../lib/sites';
import {
  RACK_ITEM_KINDS,
  classicSlotAt,
  deviceUnitsOf,
  isClassicMountable,
  isClassicRack,
  isRackItemKind,
  isRackable,
  rackSpecOf,
  unitLabel,
} from '../lib/rack/geometry';
import { dropTarget, type RackDrop } from '../lib/rack/drop';
import { classicFreeSlot, classicPlacedDetails, placedDetails } from '../lib/rack/edits';
import { cabledHandles, issueLevels, rackCanvas, type RackView } from '../lib/rack/view';
import { portInfoOf, shelvedDevices, type OnShelf, type PortInfo } from './rack-art-data';
import { RACK_ITEM_DRAG, libraryDrag, noteLibraryDrag } from '../lib/rack/library-drag';
import { cableBadges, withCableBadges } from '../lib/cable-badges';
import { rackedEnds, withRackCables } from '../lib/rack/cables';
import { onNodePointerIn, onNodePointerOut } from '../lib/hovered-node';
import { wanDevices } from '../lib/wan';
import { PathBar } from './path-bar';
import { BlastRadiusBar } from './blast-radius-bar';
import { useBlastRadius } from '../hooks/use-blast-radius';
import { usePathHopIds } from '../hooks/use-path-hops';
import { useHeaderBottom } from '../hooks/use-header-bottom';
import { useSimpleModeSync } from '../hooks/use-simple-mode-sync';
import { useCloseDialogsOnLeave } from '../hooks/use-close-dialogs-on-leave';
import { isCanvasKeyTarget } from '../lib/canvas-keys';

// What is open only now and then is loaded when it is first opened, and
// mounted only while it is open: the canvas script stays small.
const Joyride = lazy(() => import('react-joyride').then(module => ({ default: module.Joyride })));
const VirtualNetworkEditor = lazy(() =>
  import('./virtual-network-editor').then(module => ({ default: module.VirtualNetworkEditor })),
);
const ReadinessReportDialog = lazy(() =>
  import('./readiness-report-dialog').then(module => ({ default: module.ReadinessReportDialog })),
);
const GamingPlanDialog = lazy(() =>
  import('../../gaming/components/gaming-plan-dialog').then(module => ({ default: module.GamingPlanDialog })),
);
const AddressPlanPanel = lazy(() =>
  import('../../address-plan/components/address-plan-panel').then(module => ({ default: module.AddressPlanPanel })),
);
const HistoryDialog = lazy(() =>
  import('../../versions/components/history-dialog').then(module => ({ default: module.HistoryDialog })),
);
const TrafficPanel = lazy(() =>
  import('../../traffic/components/traffic-panel').then(module => ({ default: module.TrafficPanel })),
);
const TableViewPanel = lazy(() =>
  import('../../table-view/components/table-view-panel').then(module => ({ default: module.TableViewPanel })),
);
const BackupsPanel = lazy(() =>
  import('../../backups/components/backups-panel').then(module => ({ default: module.BackupsPanel })),
);
const PasteImportDialog = lazy(() =>
  import('../../imports/components/paste-import-dialog').then(module => ({ default: module.PasteImportDialog })),
);

function roundedZonePath(width: number, height: number, inset = 14) {
  const x = inset;
  const y = inset;
  const w = Math.max(80, width - inset * 2);
  const h = Math.max(80, height - inset * 2);
  const radius = Math.min(44, Math.max(18, Math.min(w, h) * 0.12));
  const soft = radius * 0.55;

  return [
    `M ${x + radius} ${y}`,
    `L ${x + w - radius} ${y}`,
    `C ${x + w - soft} ${y}, ${x + w} ${y + soft}, ${x + w} ${y + radius}`,
    `L ${x + w} ${y + h - radius}`,
    `C ${x + w} ${y + h - soft}, ${x + w - soft} ${y + h}, ${x + w - radius} ${y + h}`,
    `L ${x + radius} ${y + h}`,
    `C ${x + soft} ${y + h}, ${x} ${y + h - soft}, ${x} ${y + h - radius}`,
    `L ${x} ${y + radius}`,
    `C ${x} ${y + soft}, ${x + soft} ${y}, ${x + radius} ${y}`,
    'Z',
  ].join(' ');
}

type NetworkZoneData = {
  kind: 'lan' | 'nat' | 'firewall' | 'wireless' | 'site';
  label: string;
  subLabel: string;
  width: number;
  height: number;
  accent: string;
  opacity: number;
  path: string;
  /** Zones whose corners meet (two zones around one rack) put their labels one under another: this one's row. */
  labelRow: number;
};

const NETWORK_ZONE_KEYS: Array<keyof NetworkZoneData> = [
  'kind',
  'labelRow',
  'path',
  'width',
  'height',
  'label',
  'subLabel',
  'accent',
  'opacity',
];

const NetworkZoneNode = React.memo(function NetworkZoneNode({ data }: { data: NetworkZoneData }) {
  return (
    <div
      className={`network-zone-node network-zone-${data.kind}`}
      style={
        {
          width: data.width,
          height: data.height,
          '--network-zone-accent': data.accent,
          '--network-zone-opacity': data.opacity,
        } as React.CSSProperties
      }
    >
      <svg
        className="network-zone-svg"
        viewBox={`0 0 ${data.width} ${data.height}`}
        preserveAspectRatio="none"
      >
        <path className="network-zone-fill" d={data.path} />
        <path className="network-zone-outline" d={data.path} />
      </svg>
    </div>
  );
  // The zones are worked out again whenever a card moves; most come out the same.
}, (previous, next) => NETWORK_ZONE_KEYS.every(key => previous.data[key] === next.data[key]));

/**
 * A zone's label, in a layer of its own over the cards and racks, so no rack
 * hides it at any zoom. The first label of zones whose corners meet sits
 * inside the outline's top-left corner; each further one is a row above the
 * outline, so none covers another or what the zone holds.
 */
const NetworkZoneLabel = React.memo(function NetworkZoneLabel({ data }: { data: NetworkZoneData }) {
  return (
    <div
      className={`network-zone-node network-zone-${data.kind}`}
      style={
        {
          width: data.width,
          '--network-zone-accent': data.accent,
          '--zone-label-row': data.labelRow,
        } as React.CSSProperties
      }
    >
      <div className={data.labelRow > 0 ? 'network-zone-node-label network-zone-label-above' : 'network-zone-node-label'}>
        <span>{data.label}</span>
        <strong>{data.subLabel}</strong>
      </div>
    </div>
  );
}, (previous, next) => NETWORK_ZONE_KEYS.every(key => previous.data[key] === next.data[key]));

/** What the toolbox and the service list put on a drag. */
type ToolDropData = Partial<Omit<HardwareNode, 'type'>> & {
  type: HardwareType;
  /** Set on a service dragged from the catalog. */
  serviceId?: string;
  inventory?: undefined;
};

/** What a drag onto the canvas carries under 'application/reactflow-data'. */
type CanvasDropData = ToolDropData | InventoryDragData;

/** How long cards glide to their new places after a Polish. Matches `.is-arranging` in index.css. */
const LAYOUT_GLIDE_MS = 450;

const px = (value: number) => `${Math.round(value)}px` as const;

/** A rack under a point of the canvas, what is mounted in it, and the point relative to it. */
type RackHit = { rack: HardwareNode; devices: HardwareNode[]; at: { x: number; y: number } };

/** The rack under a point of the canvas. */
function rackAtPoint(point: { x: number; y: number }): RackHit | null {
  const { nodes, hardwareNodes } = useBuilderStore.getState();
  for (let index = nodes.length - 1; index >= 0; index--) {
    const node = nodes[index];
    if (node.type !== 'rack') continue;
    const at = { x: point.x - node.position.x, y: point.y - node.position.y };
    if (at.x < 0 || at.y < 0 || at.x > Number(node.style?.width) || at.y > Number(node.style?.height)) continue;
    const rack = hardwareNodes.find(device => device.id === node.id);
    if (!rack) continue;
    return { rack, devices: hardwareNodes.filter(device => device.parent_id === rack.id), at };
  }
  return null;
}

/** Where a pointer event is on the screen. */
function pointerOf(event: MouseEvent | TouchEvent): { x: number; y: number } {
  if ('touches' in event) {
    const touch = event.touches[0] ?? event.changedTouches[0];
    return { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
  }
  return { x: event.clientX, y: event.clientY };
}

/**
 * Where a card whose top is at `top` (on the canvas) lands in a classic rack:
 * the nearest free row to the one under its top, as the classic rack placed it
 * (on top of another card when the rack is full).
 */
function classicDrop(
  hit: RackHit,
  device: Pick<HardwareNode, 'type' | 'details'> & { id?: string },
  top: number,
): RackDrop | null {
  if (!isClassicMountable(device.type)) return null;
  const units = deviceUnitsOf(device.type, device.details, 'classic');
  const { hardwareNodes } = useBuilderStore.getState();
  const slot = classicFreeSlot(hardwareNodes, hit.rack, device.id ?? null, classicSlotAt(top - hit.rack.y), units);
  return {
    rackId: hit.rack.id,
    deviceId: device.id ?? null,
    face: 'front',
    slot,
    half: null,
    side: null,
    units,
    fits: true,
    label: unitLabel(rackSpecOf(hit.rack.details), slot, units),
  };
}

/** What a toast says when a rack has no room: "No free 2U at the front in Main rack." */
const noRoom = (drop: RackDrop, rackName: string) => drop.reason ?? `${drop.label} in ${rackName}.`;

/** Cards snap to this grid; one array, so React Flow is not handed a new one on every render. */
const SNAP_GRID: [number, number] = [20, 20];

/** No `animated`: a cable that runs for ever is painted for ever (pitfall 41). */
const DEFAULT_EDGE_OPTIONS = {
  type: 'custom',
  style: { stroke: '#3F3F46', strokeWidth: 2 },
};

const drawnNodes = new WeakMap<
  ReactFlowNode,
  { marks: string; data: ReactFlowNode['data']; fixed: boolean; node: ReactFlowNode }
>();
/**
 * What a card is drawn with beside its device: whether the interface is simple,
 * whether the device is the one cabled to the provider; for a rack what it
 * shows of what is mounted in it (rackView); for a mounted device the width of
 * its rack, whether it clashes, its cabled handles and its worst issue. Worked
 * out once per graph by the canvas, so no card reads the whole graph or the
 * builder store.
 */
type CardContext = {
  simpleMode: boolean;
  isLine: boolean;
  rackView?: RackView;
  rackWidth?: 19 | 10;
  clash?: boolean;
  cabled?: string;
  issue?: 'error' | 'warning';
  /** For a mounted device: what is plugged into its handles (its port tooltips). */
  portInfo?: PortInfo;
  /** For a mounted device: it stands on a shelf. */
  shelf?: OnShelf;
  /** A card in a classic rack: the units it is capped to. */
  classicUnits?: number;
};

const drawnData = new WeakMap<object, { context: CardContext; data: ReactFlowNode['data'] }>();

const sameContext = (a: CardContext, b: CardContext) =>
  a.simpleMode === b.simpleMode &&
  a.isLine === b.isLine &&
  a.rackView?.key === b.rackView?.key &&
  a.rackWidth === b.rackWidth &&
  a.clash === b.clash &&
  a.cabled === b.cabled &&
  a.issue === b.issue &&
  a.portInfo?.key === b.portInfo?.key &&
  a.shelf === b.shelf &&
  a.classicUnits === b.classicUnits;

/** Whether the canvas is zoomed out so far that cards are drawn far (FAR_ZOOM). */
const zoomedFarOut = (state: ViewportStore) => state.transform[2] < FAR_ZOOM;

/**
 * What React Flow is given for a node of the store, with the classes that mark
 * it. A node that did not change gets the object it got before, and a node
 * that only moved keeps its `data`: a drag moves one card, and the cards that
 * stay must not render (pitfall 42). A `fixed` node cannot be dragged.
 */
function drawnNode(node: ReactFlowNode, marks: string, context: CardContext, fixed: boolean): ReactFlowNode {
  let entry = drawnData.get(node.data);
  if (!entry || !sameContext(entry.context, context)) {
    entry = {
      context,
      data: {
        ...node.data,
        ...context,
        onOpenVirtualNetwork: () => useBuilderStore.getState().openVirtualNetwork(node.id),
      },
    };
    drawnData.set(node.data, entry);
  }
  const data = entry.data;
  const drawn = drawnNodes.get(node);
  if (drawn && drawn.marks === marks && drawn.data === data && drawn.fixed === fixed) return drawn.node;

  // A device a proposal removes stays visible behind what takes its place.
  const removed = (node.data as { proposalDiff?: string }).proposalDiff === 'removed';
  const flowNode: ReactFlowNode = {
    ...node,
    ...(marks ? { className: marks } : {}),
    data,
    zIndex: node.type === 'rack' ? 10 : removed ? 15 : 20,
    ...(fixed ? { draggable: false } : {}),
  };
  drawnNodes.set(node, { marks, data, fixed, node: flowNode });
  return flowNode;
}

/** The last list drawn for each array of nodes, so marks that changed nothing hand React Flow nothing new. */
const drawnLists = new WeakMap<ReactFlowNode[], ReactFlowNode[]>();

/** `drawn` itself, or the list drawn last for the same nodes when it holds the very same cards. */
function sameListAsBefore(source: ReactFlowNode[], drawn: ReactFlowNode[]): ReactFlowNode[] {
  const before = drawnLists.get(source);
  if (before && before.length === drawn.length && before.every((node, index) => node === drawn[index])) {
    return before;
  }
  drawnLists.set(source, drawn);
  return drawn;
}

/** No list of hops or failure: the same empty set every time. */
const NO_MARKED: ReadonlySet<string> = new Set();

/** One empty list for every "nothing to mark", so memos see the same value. */
const NO_IDS: string[] = [];

/**
 * Padding for bringing something into view: room for the toolbar on top, and
 * for a panel that floats over one side (the library can be dragged anywhere).
 * `margin` is added all around, for when a few devices are shown rather than
 * the whole canvas and should not touch the edges.
 */
function paddingClearOfPanels(canvas: HTMLElement | null, margin = 0) {
  const inset = { top: 96 + margin, right: 48 + margin, bottom: 64 + margin, left: 48 + margin };
  if (canvas) {
    const area = canvas.getBoundingClientRect();
    document
      .querySelectorAll<HTMLElement>('.builder-floating-panel, .builder-resource-dashboard')
      .forEach(panel => {
        const box = panel.getBoundingClientRect();
        // A collapsed panel is only a button in a corner.
        if (box.width === 0 || box.height < area.height * 0.4) return;
        if (box.left + box.width / 2 < area.left + area.width / 2) {
          inset.left = Math.max(inset.left, box.right - area.left + 24 + margin);
        } else {
          inset.right = Math.max(inset.right, area.right - box.left + 24 + margin);
        }
      });
    // Panels on both sides of a narrow window leave nothing to fit into.
    if (inset.left + inset.right > area.width * 0.6) {
      inset.left = 48;
      inset.right = 48;
    }
  }
  return { top: px(inset.top), right: px(inset.right), bottom: px(inset.bottom), left: px(inset.left) };
}

const nodeTypes: NodeTypes = {
  hardware: HardwareNodeComponent,
  rack: RackCardNode,
};

const edgeTypes = {
  custom: CustomEdge,
  // Cables of a proposal under review.
  proposal: ProposalEdge,
};

/** How long the devices of an applied proposal stay lit. Matches `.applied-glow` in index.css. */
const APPLIED_GLOW_MS = 2600;

type Shortcut = { combination: string; name: string };

const shortcuts: Shortcut[] = [
  { combination: 'Del', name: 'delete' },
  { combination: 'Ctrl+Z', name: 'undo' },
  { combination: 'Ctrl+Y', name: 'redo' },
  { combination: 'Ctrl+C', name: 'copy' },
  { combination: 'Ctrl+V', name: 'paste' },
  { combination: 'Ctrl+D', name: 'duplicate' },
  { combination: 'Esc', name: 'deselect' },
];

const TOUR_STEPS: Step[] = [
  {
    target: '.tour-toolbox',
    content:
      'Welcome to HLBuilder! Drag networking gear and servers from this toolbox onto your canvas.',
    skipBeacon: true,
  },
  {
    target: '.react-flow__pane',
    content:
      'Hover over a device to reveal its network ports. Drag a cable from one port to another to connect them.',
  },
  {
    target: '.tour-toolbox-services',
    content:
      'Switch to the Services tab. You can drag applications (like Docker, Nextcloud) directly INTO a Server node to deploy them.',
  },
  {
    target: '.tour-properties',
    content:
      'Click any device on the canvas to configure its IPs, hardware specs, and passwords in this properties panel.',
    placement: 'center',
  },
];

const ShortcutHints = React.memo(function ShortcutHints() {
  return (
    <div
      id="shortcut-hints"
      // index.css hides it on a canvas too narrow for it beside the zoom buttons.
      className="pointer-events-none absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 select-none items-center gap-4 rounded-full border border-border bg-card px-3 py-1.5 text-[10px] text-muted-foreground"
    >
      {/* Spaced apart, no separators: each key over what it does. */}
      {shortcuts.map((sh: Shortcut) => (
        <span key={sh.combination} className="flex flex-col items-center">
          <kbd className="font-mono bg-muted px-1 rounded text-foreground">{sh.combination}</kbd> {sh.name}
        </span>
      ))}
    </div>
  );
});

const Flow = React.memo(function Flow() {
  const virtualHostId = useBuilderStore(state => state.virtualHostId);
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const reactFlowWrapper = useRef<HTMLDivElement>(null);
  const canvasMoving = useCanvasMoving(reactFlowWrapper);
  // Zone and site labels keep a readable size at any zoom: the layer carries the
  // zoom in a CSS variable, written only when it changes, with no render.
  const { viewportStore } = useReactFlowStoreApi();
  const zoneLayer = useRef<HTMLDivElement | null>(null);
  const zoneZoom = useRef(0);
  const showZoneZoom = useCallback((zoom: number) => {
    if (!zoneLayer.current || zoom === zoneZoom.current) return;
    zoneZoom.current = zoom;
    zoneLayer.current.style.setProperty('--zone-zoom', String(zoom));
  }, []);
  // Any change of the zoom, by hand or by fitView; other store updates compare one number.
  useEffect(
    () => viewportStore.subscribe(state => showZoneZoom(state.transform[2])),
    [viewportStore, showZoneZoom],
  );
  const zoneLayerRef = useCallback(
    (element: HTMLDivElement | null) => {
      zoneLayer.current = element;
      zoneZoom.current = 0;
      if (element) showZoneZoom(viewportStore.getState().transform[2]);
    },
    [viewportStore, showZoneZoom],
  );
  const { updatePreferences } = useAuth();
  const projectName = useBuilderStore(state => state.projectName);
  // The account's mode reaches the canvas through the store, so cards never read the auth state.
  const fullInterface = useFullInterface();
  const setInterfaceMode = useSetInterfaceMode();
  useSimpleModeSync(fullInterface);
  const simpleMode = useBuilderStore(state => state.simpleMode);
  useHeaderBottom(reactFlowWrapper);

  const downloadImage = useCallback((format: 'png' | 'svg') => {
    if (!reactFlowWrapper.current) return;
    const elem = reactFlowWrapper.current;

    // Quick notification
    toast.info(`Exporting ${format.toUpperCase()}...`);

    const op = format === 'png' ? toPng : toSvg;
    op(elem, {
      backgroundColor: 'transparent',
      filter: (node: HTMLElement) => {
        // Hide panels, controls, shortcuts, the pills above cards, and dashboard
        if (
          node.classList &&
          (node.classList.contains('react-flow__panel') ||
            node.classList.contains('react-flow__controls') ||
            node.classList.contains('react-flow__attribution') ||
            node.classList.contains('react-flow__node-toolbar') ||
            node.id === 'shortcut-hints' ||
            node.getAttribute('data-hide-export') === 'true')
        ) {
          return false;
        }
        return true;
      },
    })
      .then(dataUrl => {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `homelab-${projectName || 'export'}.${format}`;
        a.click();
        toast.success(`Export successful.`);
      })
      .catch(err => {
        console.error('Failed to export image', err);
        toast.error('Failed to export image.');
      });
  }, [projectName]);

  const [runTour, setRunTour] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [gamePlanOpen, setGamePlanOpen] = useState(false);
  const startTour = useCallback(() => setRunTour(true), []);
  const openReadiness = useCallback(() => setReadinessOpen(true), []);
  const openGamePlan = useCallback(() => setGamePlanOpen(true), []);

  // Defensive cleanup: strip any scroll locks left behind by Radix dialogs or Joyride
  useEffect(() => {
    return () => {
      document.body.removeAttribute('data-scroll-locked');
      // Reset body styles and only remove specific lock properties from documentElement
      // to avoid wiping out the theme CSS custom properties stored on documentElement.
      document.body.style.cssText = '';
      document.documentElement.style.removeProperty('overflow');
      document.documentElement.style.removeProperty('pointer-events');
    };
  }, []);

  const handleJoyrideCallback = (data: EventData) => {
    const { status } = data;
    // STATUS.FINISHED and STATUS.SKIPPED; react-joyride itself loads with the tour.
    if (status === 'finished' || status === 'skipped') {
      setRunTour(false);
      localStorage.setItem('hlb_has_seen_tour', 'true');
    }
  };

  const {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    onConnect,
    addHardware,
    removeHardware,
    duplicateHardware,
    selectNode,
    selectedNodeId,
    addInternalComponent,
    addVM,
    reassignAllIPs,
    openBuild,
    hardwareNodes,
    edgePreferences,
    setEdgePreferences,
    validationIssues,
    undo,
    redo,
  } = useBuilderStore(
    // Named one by one: a component that takes the whole store renders on
    // every change of anything in it.
    useShallow(state => ({
      nodes: state.nodes,
      edges: state.edges,
      onNodesChange: state.onNodesChange,
      onEdgesChange: state.onEdgesChange,
      onConnect: state.onConnect,
      addHardware: state.addHardware,
      removeHardware: state.removeHardware,
      duplicateHardware: state.duplicateHardware,
      selectNode: state.selectNode,
      selectedNodeId: state.selectedNodeId,
      addInternalComponent: state.addInternalComponent,
      addVM: state.addVM,
      reassignAllIPs: state.reassignAllIPs,
      openBuild: state.openBuild,
      hardwareNodes: state.hardwareNodes,
      edgePreferences: state.edgePreferences,
      setEdgePreferences: state.setEdgePreferences,
      validationIssues: state.validationIssues,
      undo: state.undo,
      redo: state.redo,
    })),
  );

  const {
    screenToFlowPosition,
    getIntersectingNodes,
    fitView,
    getNodesBounds,
    getViewport,
    getEdges,
    deleteElements,
  } = useReactFlow();

  // LLM proposals: polled from the server and reviewed right here. While one
  // is open the canvas draws the build as it would be instead of the live
  // graph; the live graph in the store is not touched, so nothing of a
  // proposal can be saved before it is applied.
  const proposals = useProposals(id);
  const previewNodes = useBuilderStore(state => state.proposalPreview?.nodes);
  const previewEdges = useBuilderStore(state => state.proposalPreview?.edges);
  const previewHardware = useBuilderStore(state => state.proposalPreview?.hardwareNodes);
  const previewFocus = useBuilderStore(state => state.proposalPreview?.focus);
  // A device a proposal adds has no size until React Flow has drawn and
  // measured it, and the camera cannot be pointed at something without a size.
  const previewFocusMeasured = useBuilderStore(state => {
    const preview = state.proposalPreview;
    if (!preview?.focus) return false;
    const wanted = new Set(preview.focus.ids);
    return preview.nodes.every(node => !wanted.has(node.id) || !!node.measured?.width);
  });
  const previewTotal = useBuilderStore(state => state.proposalPreview?.proposal.diff.counts.total);
  const previewId = useBuilderStore(state => state.proposalPreview?.proposal.id);
  const applyPreviewNodeChanges = useBuilderStore(state => state.applyPreviewNodeChanges);
  const reviewingProposal = previewNodes !== undefined;
  // Two versions compared: drawn like a review, with its own bar and list.
  const comparingVersions = useBuilderStore(state => !!state.proposalPreview?.comparison);
  const canvasNodes = previewNodes ?? nodes;
  const canvasEdges = previewEdges ?? edges;
  const canvasHardware = previewHardware ?? hardwareNodes;
  // What cables and cards show of the graph around them, worked out once per
  // graph here: a drag changes neither, and no cable or card scans the graph.
  const badges = useMemo(() => cableBadges(canvasHardware, canvasEdges), [canvasHardware, canvasEdges]);
  const racked = useMemo(() => rackedEnds(canvasHardware), [canvasHardware]);
  const powerHidden = simpleMode || !edgePreferences.showPowerCables;
  const drawnEdges = useMemo(
    () =>
      withRackCables(
        withCableBadges(powerHidden ? withPowerCablesHidden(canvasEdges) : canvasEdges, badges),
        racked,
      ),
    [canvasEdges, powerHidden, badges, racked],
  );
  // What rack cards and the panels in them show, once per graph; cabled ports once per array of cables.
  // A device a proposal removes stands as a ghost: drawn, but not counted in its rack.
  const farOut = useViewportStore(zoomedFarOut);
  const racks = useMemo(() => {
    const removed = new Set(
      (previewNodes ?? []).filter(node => node.data.proposalDiff === 'removed').map(node => node.id),
    );
    return rackCanvas(canvasHardware, removed);
  }, [canvasHardware, previewNodes]);
  const cabled = useMemo(() => cabledHandles(canvasEdges), [canvasEdges]);
  const portInfo = useMemo(() => portInfoOf(canvasHardware, canvasEdges), [canvasHardware, canvasEdges]);
  const shelved = useMemo(() => shelvedDevices(canvasHardware), [canvasHardware]);
  const previewIssues = useBuilderStore(state => state.proposalPreview?.validationIssues);
  const issues = useMemo(() => issueLevels(previewIssues ?? validationIssues), [previewIssues, validationIssues]);
  const lineIds = useMemo(() => {
    const ids = new Set<string>();
    for (const device of wanDevices(canvasHardware, canvasEdges)) ids.add(device.id);
    return ids.size > 0 ? ids : NO_MARKED;
  }, [canvasHardware, canvasEdges]);
  // The game plan is offered wherever there is something for it to check.
  const showGamePlan = useBuilderStore(
    state =>
      isGamingKind(state.buildKind) ||
      state.hardwareNodes.some(
        node => node.type === 'lan_table' || node.vms?.some(vm => !!vm.details?.game),
      ),
  );

  // The in-app assistant exists only for users who turned it on in Settings.
  const { data: assistantSettings } = useAssistantSettings();
  const assistantEnabled = !!assistantSettings?.available && assistantSettings.enabled;
  const assistantOpen = useAssistantStore(state => state.open);
  const setAssistantOpen = useAssistantStore(state => state.setOpen);
  const showAssistant = assistantEnabled && assistantOpen && !!id;
  // Which dialog is open: each is mounted only then.
  const addressPlanOpen = useAddressPlanPanel(state => state.open);
  const historyOpen = useHistoryPanel(state => state.open);
  const trafficOpen = useTrafficPanel(state => state.open);
  const tableViewOpen = useTableViewPanel(state => state.open);
  const backupsOpen = useBackupsPanel(state => state.open);
  const pasteImportOpen = usePasteImportPanel(state => state.open);
  useCloseDialogsOnLeave();
  const noteProposal = useAssistantStore(state => state.noteProposal);
  // Devices the assistant's last step was about get a ring while it works.
  const assistantFocus = useAssistantStore(state => (state.buildId === id ? state.focusIds : NO_IDS));
  // While a proposal is reviewed next to an open chat, the side panel shows the
  // chat unless the list of changes was asked for. That choice belongs to the
  // proposal it was made for: the next review starts on the chat again.
  const [changesShownFor, setChangesShownFor] = useState<string | null>(null);
  const sideTab = previewId !== undefined && changesShownFor === previewId ? 'changes' : 'chat';
  const setSideTab = useCallback(
    (tab: 'chat' | 'changes') => setChangesShownFor(tab === 'changes' ? (previewId ?? null) : null),
    [previewId],
  );

  // The card in the chat says at once what was done with its proposal.
  const applyReviewed = useCallback(
    async (exclude?: number[]) => {
      const proposalId = useBuilderStore.getState().proposalPreview?.proposal.id;
      if (proposalId && (await proposals.apply(exclude))) noteProposal(proposalId, 'applied');
    },
    [proposals, noteProposal],
  );
  // What the assistant just suggested goes straight onto the canvas: applied,
  // when the owner turned auto-apply on and the server agrees, or for review.
  const { applyAutomatically, refreshSyncState, openReview } = proposals;
  const onAssistantProposal = useCallback(
    async (proposal: ChatProposal) => {
      void refreshSyncState();
      if (!proposal.auto_apply) {
        void openReview(proposal.id);
        return;
      }
      if (await applyAutomatically(proposal.id)) noteProposal(proposal.id, 'applied');
    },
    [refreshSyncState, openReview, applyAutomatically, noteProposal],
  );
  // The proposal the assistant is writing is drawn as it grows.
  const onAssistantDraft = useCallback(
    (draft: DraftEvent) => useBuilderStore.getState().showDraftPreview(draft),
    [],
  );
  const onAssistantDraftEnd = useCallback(() => useBuilderStore.getState().endDraftPreview(), []);
  // "Revise" on one change of a chat proposal asks the assistant in the chat.
  const reviseProposal = useCallback(
    (label: string, text: string) => {
      setChangesShownFor(null);
      void useAssistantStore.getState().send(`About “${label}” in your proposal: ${text}`, {
        selection: [],
        prepare: saveCanvasForAssistant,
        onProposal: proposal => void onAssistantProposal(proposal),
        onDraft: onAssistantDraft,
        onDraftEnd: onAssistantDraftEnd,
      });
    },
    [onAssistantProposal, onAssistantDraft, onAssistantDraftEnd],
  );
  const rejectReviewed = useCallback(
    async (reason: string) => {
      const proposalId = useBuilderStore.getState().proposalPreview?.proposal.id;
      if (proposalId && (await proposals.reject(reason))) noteProposal(proposalId, 'rejected', reason);
    },
    [proposals, noteProposal],
  );
  const visualPreferences = {
    showNetworkZones: edgePreferences.showNetworkZones ?? true,
    showLanZones: edgePreferences.showLanZones ?? false,
    showNatZones: edgePreferences.showNatZones ?? true,
    showSiteZones: edgePreferences.showSiteZones ?? true,
    zoneOpacity: edgePreferences.zoneOpacity ?? 0.7,
  };

  // Polish writes the final positions at once; only the way there is drawn.
  // The class has to be on the canvas in the same render that moves the cards,
  // which is why it is derived from the counter instead of set in an effect.
  const layoutMotion = useBuilderStore(state => state.layoutMotion);
  const [settledMotion, setSettledMotion] = useState(layoutMotion);
  const arranging = layoutMotion !== settledMotion;
  useEffect(() => {
    if (layoutMotion === settledMotion) return;
    const timer = window.setTimeout(() => setSettledMotion(layoutMotion), LAYOUT_GLIDE_MS + 80);
    return () => window.clearTimeout(timer);
  }, [layoutMotion, settledMotion]);

  // Sites follow the cables and the devices' kinds and names, not where the devices are.
  const showSites = visualPreferences.showNetworkZones && visualPreferences.showSiteZones;
  const sites = useMemo(
    () => (showSites ? sitesToOutline(canvasHardware, canvasEdges) : []),
    [showSites, canvasHardware, canvasEdges],
  );

  const networkZones = useMemo<Array<ReactFlowNode<NetworkZoneData>>>(() => {
    if (!visualPreferences.showNetworkZones) return [];

    const hardwareById = new Map(canvasHardware.map(node => [node.id, node]));
    const reactFlowById = new Map(canvasNodes.map(node => [node.id, node]));
    const edgeByNode = new Map<string, typeof edges>();
    const natChildIds = new Set<string>();

    canvasEdges.forEach(edge => {
      if (edge.data?.connection_type === 'vpn' || edge.data?.connection_type === 'power') return;
      edgeByNode.set(edge.source, [...(edgeByNode.get(edge.source) || []), edge]);
      edgeByNode.set(edge.target, [...(edgeByNode.get(edge.target) || []), edge]);
    });

    const isNatProvider = (node?: HardwareNode) =>
      !!node &&
      (node.details?.nat_enabled ||
        node.details?.firewall_enabled ||
        (node.type as string) === 'firewall' ||
        (((node.type as string) === 'server_v2' ||
          (node.type as string) === 'vps' ||
          (node.type as string) === 'firewall') &&
          !!node.details?.dhcp_enabled &&
          !!node.details?.routing_enabled));

    const isUpstreamAnchor = (node?: HardwareNode) =>
      !!node &&
      (node.type === 'router' ||
        node.type === 'modem' ||
        node.type === 'internet' ||
        node.details?.public_ip ||
        node.details?.network_zone === 'wan' ||
        node.details?.network_zone === 'cloud');

    const getNodeSize = (node: ReactFlowNode) => {
      const style = node.style || {};
      const width = Number(node.measured?.width || node.width || style.width || 230);
      const height = Number(node.measured?.height || node.height || style.height || 150);
      return { width, height };
    };

    const buildZone = (
      id: string,
      kind: NetworkZoneData['kind'],
      label: string,
      subLabel: string,
      accent: string,
      members: ReactFlowNode[],
      padding: number,
    ): ReactFlowNode<NetworkZoneData> | null => {
      if (members.length === 0) return null;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      members.forEach(member => {
        // A device in a rack counts with its rack's frame: the rack is drawn
        // over the zone, so an outline (and its label) inside it would be hidden.
        const rack = member.parentId ? reactFlowById.get(member.parentId) : undefined;
        const node = rack ?? member;
        const size = getNodeSize(node);
        const x = node.position.x - padding;
        const y = node.position.y - padding;
        const width = size.width + padding * 2;
        const height = size.height + padding * 2;

        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x + width);
        maxY = Math.max(maxY, y + height);
      });

      const gutter = 18;
      const position = { x: minX - gutter, y: minY - gutter };
      const width = Math.max(240, maxX - minX + gutter * 2);
      const height = Math.max(170, maxY - minY + gutter * 2);
      const path = roundedZonePath(width, height, kind === 'lan' ? 22 : 14);
      return {
        id,
        type: 'networkZone',
        position,
        data: {
          kind,
          label,
          subLabel,
          width,
          height,
          accent,
          opacity: visualPreferences.zoneOpacity,
          path,
          labelRow: 0,
        },
        selectable: false,
        draggable: false,
        focusable: false,
        deletable: false,
        zIndex: 0,
        style: { width, height, pointerEvents: 'none' },
      };
    };

    const zoneNodes: Array<ReactFlowNode<NetworkZoneData>> = [];

    canvasHardware.filter(isNatProvider).forEach(natNode => {
      if (!visualPreferences.showNatZones) return;
      const natId = natNode.id;
      const queue: string[] = [];

      (edgeByNode.get(natId) || []).forEach(edge => {
        const otherId = edge.source === natId ? edge.target : edge.source;
        if (
          isNatDownstreamEdge(edge, natId, Boolean(isUpstreamAnchor(hardwareById.get(otherId))))
        ) {
          queue.push(otherId);
        }
      });

      const visited = walkZone(
        queue,
        id => edgeByNode.get(id) || [],
        id => {
          if (id === natId) return false;
          const hardware = hardwareById.get(id);
          return !!hardware && !isUpstreamAnchor(hardware);
        },
        id => !isNatProvider(hardwareById.get(id)),
      );

      const childNodes = [...visited]
        .map(id => reactFlowById.get(id))
        .filter((node): node is ReactFlowNode => !!node);
      const providerNode = reactFlowById.get(natId);
      if (providerNode) childNodes.push(providerNode);

      if (childNodes.length === 0 && !providerNode) return;
      visited.forEach(id => natChildIds.add(id));

      const kind =
        natNode.details?.firewall_enabled || natNode.type === 'firewall' ? 'firewall' : 'nat';
      const zone = buildZone(
        `network-zone-nat-${natId}`,
        kind,
        `${natNode.name || 'Protected'} zone`,
        kind === 'firewall' ? 'Firewall protected' : 'NAT / DHCP',
        kind === 'firewall' ? '#ef4444' : '#10b981',
        childNodes,
        kind === 'firewall' ? 34 : 38,
      );
      if (zone) zoneNodes.push(zone);
    });

    const routers = visualPreferences.showLanZones
      ? canvasHardware.filter(node => node.type === 'router')
      : [];
    routers.forEach(router => {
      const routerId = router.id;
      const visited = walkZone(
        [routerId],
        id => edgeByNode.get(id) || [],
        id => hardwareById.has(id) && !natChildIds.has(id),
        id => id === routerId || !isNatProvider(hardwareById.get(id)),
      );

      const members = [...visited]
        .map(id => reactFlowById.get(id))
        .filter((node): node is ReactFlowNode => !!node);

      const zone = buildZone(
        `network-zone-lan-${routerId}`,
        'lan',
        `${router.name || 'Router'} LAN`,
        'Primary network',
        '#94a3b8',
        members,
        34,
      );
      if (zone) zoneNodes.unshift(zone);
    });

    // Sites are outlined only when there is more than one; drawn first, so they sit under the rest.
    if (sites.length >= 2) {
      const siteZones = sites.flatMap(site => {
        const members = site.nodeIds
          .map(nodeId => reactFlowById.get(nodeId))
          .filter((node): node is ReactFlowNode => !!node);
        const zone = buildZone(`network-zone-site-${site.id}`, 'site', site.name, 'Site', '#64748b', members, 64);
        return zone ? [zone] : [];
      });
      zoneNodes.unshift(...siteZones);
    }

    // Labels sit at a zone's top-left corner: of zones whose corners meet, each
    // later one puts its label a row lower, so none hides another.
    zoneNodes.forEach((zone, index) => {
      const row = zoneNodes
        .slice(0, index)
        .filter(other => Math.abs(other.position.x - zone.position.x) < 24 && Math.abs(other.position.y - zone.position.y) < 24).length;
      if (row > 0) zone.data = { ...zone.data, labelRow: row };
    });

    return zoneNodes;
  }, [
    canvasNodes,
    canvasEdges,
    canvasHardware,
    sites,
    visualPreferences.showNetworkZones,
    visualPreferences.showLanZones,
    visualPreferences.showNatZones,
    visualPreferences.zoneOpacity,
  ]);

  // The devices of the proposal applied last light up once.
  const appliedGlow = useBuilderStore(state => state.appliedGlow);
  const [glowSeen, setGlowSeen] = useState(appliedGlow?.nonce ?? 0);
  const glowing = appliedGlow && appliedGlow.nonce !== glowSeen ? appliedGlow.ids : NO_IDS;
  const pathHops = usePathHopIds();
  const blast = useBlastRadius();
  useEffect(() => {
    if (!appliedGlow || appliedGlow.nonce === glowSeen) return;
    const timer = window.setTimeout(() => setGlowSeen(appliedGlow.nonce), APPLIED_GLOW_MS);
    return () => window.clearTimeout(timer);
  }, [appliedGlow, glowSeen]);

  // Marks reach only the cards whose marks changed: every other card keeps
  // its object, and a list with no change at all is the list drawn before.
  const flowNodes = useMemo<ReactFlowNode[]>(() => {
    const drawn = canvasNodes.map(node =>
      drawnNode(
        node,
        [
          node.className,
          glowing.includes(node.id) && 'applied-glow',
          assistantFocus.includes(node.id) && 'assistant-focus',
          pathHops.has(node.id) && 'path-hop',
          blast?.failedId === node.id && 'blast-failed',
          blast && blast.failedId !== node.id && blast.down.has(node.id) && 'blast-down',
          blast?.cutOff.has(node.id) && 'blast-cut',
          blast?.onBattery.has(node.id) && 'blast-battery',
          blast?.noInternet.has(node.id) && 'blast-no-internet',
        ]
          .filter(Boolean)
          .join(' '),
        cardContext(node.id),
        // Far out a unit is a few screen pixels: a panel is moved in the rack view, not here.
        farOut && racks.panels.has(node.id),
      ),
    );
    return sameListAsBefore(canvasNodes, drawn);

    function cardContext(nodeId: string): CardContext {
      const rackView = racks.racks.get(nodeId);
      if (rackView) return { simpleMode, isLine: false, rackView };
      const panel = racks.panels.get(nodeId);
      const context: CardContext = { simpleMode, isLine: lineIds.has(nodeId) };
      const classicUnits = racks.classicCards.get(nodeId);
      if (classicUnits !== undefined) return { ...context, classicUnits };
      if (!panel) return context;
      const issue = issues.get(nodeId);
      return {
        ...context,
        rackWidth: panel.rackWidth,
        clash: panel.clash,
        cabled: cabled.get(nodeId) ?? '',
        portInfo: portInfo.get(nodeId),
        shelf: shelved.get(nodeId),
        ...(issue ? { issue } : {}),
      };
    }
  }, [canvasNodes, glowing, assistantFocus, pathHops, blast, simpleMode, lineIds, racks, cabled, portInfo, shelved, issues, farOut]);

  // Always reload on open: the store may still hold an older revision of this
  // build (renamed or edited elsewhere), and saves from a stale revision are rejected.
  useEffect(() => {
    if (!id) return;
    let active = true;
    openBuild(id).catch(err => {
      if (!active) return;
      console.error('Failed to load build', err);
      useBuilderStore.getState().clearCurrentBuild();
      toast.error(
        err instanceof ApiError && err.status === 404
          ? 'This project no longer exists.'
          : 'This project could not be opened.',
      );
      navigate('/');
    });
    return () => {
      active = false;
    };
  }, [id, openBuild, navigate]);

  const clipboardNodeIdRef = useRef<string | null>(null);

  // Nothing of another build is shown while this one is still on its way.
  const buildReady = useBuilderStore(
    state => state.currentBuildId === id && state.buildStatus === 'ready',
  );

  // Autosave watches the store, not this component's renders. Stopping it (on
  // leaving the builder or switching builds) saves what is still pending.
  useEffect(
    () =>
      startAutosave({
        onConflict: error => toast.warning(error.message, { duration: 8000 }),
        onFailure: message => toast.error(message),
      }),
    [],
  );

  const saveNow = useCallback(async () => {
    if (!id) return;
    await reassignAllIPs();
  }, [id, reassignAllIPs]);

  const reviewBusy = proposals.busy === 'apply' || proposals.busy === 'reject' ? proposals.busy : null;

  // An import from an integration ends in a proposal: it is shown at once,
  // like one the assistant made in this session.
  const reviewImported = useCallback(
    (proposalId: string) => {
      void refreshSyncState();
      void openReview(proposalId);
    },
    [refreshSyncState, openReview],
  );
  // Hosts short of memory that the owner's own spare memory would fix.
  const upgradeHints = useUpgradeHints();
  const upgradeHintTexts = useMemo(() => upgradeHints.map(upgradeHintText), [upgradeHints]);
  const openConfigGenerator = useCallback(() => navigate('/generate'), [navigate]);

  // Manual save wrapper (immediate)
  const handleManualSave = useCallback(() => {
    toast.promise(saveNow(), {
      loading: 'Saving…',
      success: 'Project saved',
      error: (err: unknown) => saveErrorMessage(err, 'Failed to save'),
    });
  }, [saveNow]);

  // Ctrl+J opens and closes the assistant, wherever the focus is.
  useEffect(() => {
    if (!assistantEnabled || !id) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'j' || useBuilderStore.getState().virtualHostId) return;
      event.preventDefault();
      const assistant = useAssistantStore.getState();
      assistant.setOpen(!assistant.open);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [assistantEnabled, id]);

  // One place moves the camera: an applied proposal, a Polish, "show on canvas".
  const canvasFocus = useBuilderStore(state => state.canvasFocus);
  useEffect(() => {
    if (!canvasFocus) return;
    const frame = requestAnimationFrame(() => {
      void fitView({
        ...(canvasFocus.ids ? { nodes: canvasFocus.ids.map(nodeId => ({ id: nodeId })) } : {}),
        padding: paddingClearOfPanels(reactFlowWrapper.current, canvasFocus.ids ? 72 : 0),
        duration: LAYOUT_GLIDE_MS,
        maxZoom: 1.1,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [canvasFocus, fitView]);

  // A review brings what it changes into view, unless that is on screen
  // already: then the camera stays where the user left it. A click on a change
  // in the list always goes there.
  useEffect(() => {
    if (!previewFocus || !previewFocusMeasured || previewFocus.ids.length === 0) return;
    const frame = requestAnimationFrame(() => {
      const wanted = previewFocus.ids.map(nodeId => ({ id: nodeId }));
      const canvas = reactFlowWrapper.current;
      if (previewFocus.nonce === 0 && canvas) {
        const bounds = getNodesBounds(previewFocus.ids);
        const { x, y, zoom } = getViewport();
        const left = bounds.x * zoom + x;
        const top = bounds.y * zoom + y;
        const visible =
          bounds.width > 0 &&
          left >= 24 &&
          top >= 72 &&
          left + bounds.width * zoom <= canvas.clientWidth - 24 &&
          top + bounds.height * zoom <= canvas.clientHeight - 96;
        if (visible) return;
      }
      void fitView({ nodes: wanted, padding: '13%', duration: LAYOUT_GLIDE_MS, maxZoom: 1.1 });
    });
    return () => cancelAnimationFrame(frame);
  }, [previewFocus, previewFocusMeasured, fitView, getNodesBounds, getViewport]);

  // A build opens shown whole, or on what "Show" in What's new asked for
  // (`pendingFocus`, set before navigating here). React Flow's own first fit
  // does not know about the panels that float over the canvas, so once the
  // cards are measured the view is fitted again around them.
  const fittedOnOpen = useRef(false);
  const cards = useBuilderStore(state =>
    state.nodes.length === 0
      ? 'none'
      : state.nodes.every(node => !!node.measured?.width)
        ? 'measured'
        : 'measuring',
  );
  const focusPending = useBuilderStore(state => !!id && state.pendingFocus?.buildId === id);
  useEffect(() => {
    if (!buildReady || !id) return;
    // An empty build has nothing to measure, nor to show.
    if (cards === 'none') {
      if (focusPending) useBuilderStore.getState().takePendingFocus(id);
      return;
    }
    if (cards !== 'measured' || (fittedOnOpen.current && !focusPending)) return;
    // A moment later than React Flow's own fit, which would otherwise undo this one.
    const timer = window.setTimeout(
      () => {
        fittedOnOpen.current = true;
        const store = useBuilderStore.getState();
        if (store.pendingFocus?.buildId === id) store.takePendingFocus(id);
        else store.requestCanvasFocus(null);
      },
      fittedOnOpen.current ? 0 : 200,
    );
    return () => window.clearTimeout(timer);
  }, [buildReady, cards, focusPending, id]);

  const updateNodeInternals = useBatchedNodeInternals();
  const bendCable = useBuilderStore(state => state.bendCable);

  const prevPortsRef = useRef<Map<string, string>>(new Map());
  // Cards whose power handles changed since Effect 2 last ran.
  const powerResyncRef = useRef<Set<string>>(new Set());

  // Effect 1 - delete orphaned edges when the ports or power handles of a card
  // shrink. Does NOT call updateNodeInternals here; that happens in Effect 2.
  useEffect(() => {
    hardwareNodes.forEach(node => {
      const dynamic = nodeHasDynamicPorts(node.type);
      const ports = dynamic ? Math.max(1, getNodePortCount(node.type, node.details?.ports)) : 0;
      const inputs = powerInputCount(node.type, node.details);
      const outputs = powerOutputCount(node.type, node.details);
      const signature = `${ports}|${inputs}|${outputs}`;
      const prev = prevPortsRef.current.get(node.id);
      if (prev !== undefined && prev !== signature) {
        const orphaned = edges.filter(e => {
          if (e.target === node.id && powerHandleIndex(e.targetHandle, POWER_IN_PREFIX) >= inputs) {
            return true;
          }
          if (e.source !== node.id || !e.sourceHandle) return false;
          if (powerHandleIndex(e.sourceHandle, POWER_OUT_PREFIX) >= outputs) return true;
          const match = dynamic ? e.sourceHandle.match(/^eth(\d+)$/) : null;
          return match !== null && parseInt(match[1], 10) >= ports;
        });
        if (orphaned.length > 0) deleteElements({ edges: orphaned });
        if (!prev.endsWith(`|${inputs}|${outputs}`)) powerResyncRef.current.add(node.id);
      }
      prevPortsRef.current.set(node.id, signature);
    });
  }, [hardwareNodes, edges, deleteElements]);

  // Effect 2 - always resync handle positions for port-bearing nodes whenever
  // hardwareNodes changes (covers increases, decreases, and first render), and
  // for cards whose power handles changed.
  // Running after every hardwareNodes change is cheap and ensures the triple-rAF
  // fires after *all* state updates (including the deleteElements re-render from
  // Effect 1) have settled.
  useEffect(() => {
    const portNodeIds = new Set(powerResyncRef.current);
    powerResyncRef.current.clear();
    for (const n of hardwareNodes) {
      if (nodeHasDynamicPorts(n.type)) {
        portNodeIds.add(n.id);
      }
    }
    if (portNodeIds.size === 0) return;

    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          updateNodeInternals(portNodeIds);
        });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [hardwareNodes, updateNodeInternals]);

  const handlePrefChange = <K extends keyof EdgePreferences>(key: K, val: EdgePreferences[K]) => {
    setEdgePreferences({ [key]: val });
    void updatePreferences({
      edgePreferences: {
        cables: edgePreferences.cables,
        showPowerCables: edgePreferences.showPowerCables,
        connectionStyle: edgePreferences.connectionStyle,
        lineStyle: edgePreferences.lineStyle,
        ignoreNetworkLoops: edgePreferences.ignoreNetworkLoops,
        ...visualPreferences,
        [key]: val,
      },
    });
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (useBuilderStore.getState().virtualHostId) return;
      if (!isCanvasKeyTarget(e.target)) return;

      // The proposal preview is read-only: Escape leaves it, nothing else applies.
      if (useBuilderStore.getState().proposalPreview) {
        if (e.key === 'Escape') useBuilderStore.getState().endProposalPreview();
        return;
      }
      if (e.key === 'Escape' && useBuilderStore.getState().pathTool) {
        useBuilderStore.getState().endPath();
        return;
      }
      if (e.key === 'Escape' && useBuilderStore.getState().blastRadius) {
        useBuilderStore.getState().endBlastRadius();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleManualSave();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        undo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) {
        e.preventDefault();
        redo();
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const selectedEdges = getEdges().filter(edge => edge.selected);
        if (selectedEdges.length > 0) {
          e.preventDefault();
          deleteElements({ edges: selectedEdges });
          return;
        }

        // An accessory picked in a rack goes, not the rack.
        const picked = useBuilderStore.getState().selectedRackItem;
        if (picked) {
          e.preventDefault();
          useBuilderStore.getState().removeRackItem(picked.rackId, picked.itemId);
          return;
        }

        if (selectedNodeId) {
          e.preventDefault();
          removeHardware(selectedNodeId);
          return;
        }
      }

      // A mounted device moves by units, to the next free ones above or below
      // it: one press, one move and one undo step. Keys meant for an open menu
      // or list are theirs; React Flow handles the key on a card first.
      const fromCard = e.target instanceof Element && !!e.target.closest('.react-flow__node');
      const fromMenu = e.target instanceof Element && !!e.target.closest('[role="menu"], [role="listbox"]');
      if (
        (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
        selectedNodeId &&
        !e.ctrlKey &&
        !e.metaKey &&
        !fromMenu &&
        (!e.defaultPrevented || fromCard)
      ) {
        const store = useBuilderStore.getState();
        if (store.hardwareNodes.some(node => node.id === selectedNodeId && node.parent_id)) {
          e.preventDefault();
          if (e.repeat) return;
          const error = store.moveInRack(selectedNodeId, e.key === 'ArrowUp' ? 'up' : 'down');
          if (error) toast.info(error);
          return;
        }
      }

      if (e.key === 'd' && (e.ctrlKey || e.metaKey) && selectedNodeId) {
        e.preventDefault();
        duplicateHardware(selectedNodeId);
        return;
      }

      if (e.key === 'c' && (e.ctrlKey || e.metaKey) && selectedNodeId) {
        e.preventDefault();
        clipboardNodeIdRef.current = selectedNodeId;
        toast.success('Node copied');
        return;
      }

      if (e.key === 'v' && (e.ctrlKey || e.metaKey) && clipboardNodeIdRef.current) {
        e.preventDefault();
        duplicateHardware(clipboardNodeIdRef.current);
        return;
      }

      if (e.key === 'Escape') {
        selectNode(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedNodeId,
    clipboardNodeIdRef,
    undo,
    redo,
    removeHardware,
    duplicateHardware,
    selectNode,
    handleManualSave,
    getEdges,
    deleteElements,
  ]);

  // Something from the library over a rack: the units it would take are outlined.
  const onDragOver = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const store = useBuilderStore.getState();
      const drag = libraryDrag();
      const hit = drag && !store.proposalPreview ? rackAtPoint(screenToFlowPosition({ x: event.clientX, y: event.clientY })) : null;
      // A classic rack draws no preview, as before.
      if (!drag || !hit || isClassicRack(hit.rack.details)) {
        store.setRackDrop(null);
        return;
      }
      store.setRackDrop(
        dropTarget(
          hit.rack,
          hit.devices,
          hit.at,
          drag.kind === 'item'
            ? { kind: 'item', item: drag.itemKind, units: RACK_ITEM_KINDS[drag.itemKind].units }
            : { kind: 'device', type: drag.type, details: drag.details },
        ),
      );
    },
    [screenToFlowPosition],
  );

  const onDragLeave = useCallback((event: React.DragEvent) => {
    const into = event.relatedTarget;
    if (into instanceof globalThis.Node && reactFlowWrapper.current?.contains(into)) return;
    useBuilderStore.getState().setRackDrop(null);
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const store = useBuilderStore.getState();
      store.setRackDrop(null);
      noteLibraryDrag(null);
      if (store.proposalPreview) return;

      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const hit = rackAtPoint(position);
      // The device under the pointer, not the rack it is mounted in.
      const host = getIntersectingNodes({ x: position.x, y: position.y, width: 1, height: 1 })
        .filter(n => n.type === 'hardware')
        .at(-1);

      // An accessory from the library goes into the units of a rack.
      const itemText = event.dataTransfer.getData(RACK_ITEM_DRAG);
      if (itemText) {
        let item: { kind?: unknown; ports?: unknown } = {};
        try {
          item = JSON.parse(itemText);
        } catch (e) {
          console.error('Failed to parse drop data', e);
        }
        if (!isRackItemKind(item.kind)) return;
        if (!hit) {
          toast.info('Drop an accessory onto a rack');
          return;
        }
        if (isClassicRack(hit.rack.details)) {
          toast.info(`${hit.rack.name} is a classic rack, which has no accessories. Redraw it to scale first.`);
          return;
        }
        const drop = dropTarget(hit.rack, hit.devices, hit.at, { kind: 'item', item: item.kind, units: RACK_ITEM_KINDS[item.kind].units });
        if (!drop?.fits) {
          toast.error(drop ? noRoom(drop, hit.rack.name) : `There is no room for it in ${hit.rack.name}.`);
          return;
        }
        const error = store.addRackItem(hit.rack.id, item.kind, {
          slot: drop.slot,
          face: drop.face,
          ...(typeof item.ports === 'number' ? { ports: item.ports } : {}),
        });
        if (error) toast.error(error);
        return;
      }

      let data: CanvasDropData | null = null;
      const dataStr = event.dataTransfer.getData('application/reactflow-data');
      const type = event.dataTransfer.getData('application/reactflow') as HardwareType;
      if (dataStr) {
        try {
          data = JSON.parse(dataStr);
        } catch (e) {
          console.error('Failed to parse drop data', e);
        }
      } else if (type) {
        // A build has one Internet: it is the Internet, not a new one.
        data = { type, name: type === 'internet' ? 'Internet' : `New ${type}` };
      }

      if (!data?.type) return;

      const isServiceDrag = event.dataTransfer.getData('service-drag') === 'true';

      // A device dropped on a rack is mounted in the free units nearest the
      // pointer; when there are none it is not added.
      const mountAt = (deviceType: HardwareType, details: HardwareNode['details']) => {
        if (!hit || isServiceDrag) return null;
        // A classic rack takes it at the nearest free row to where it was dropped, as before.
        if (isClassicRack(hit.rack.details)) {
          const drop = classicDrop(hit, { type: deviceType, details }, position.y);
          if (!drop) return null;
          return {
            parent_id: hit.rack.id,
            details: { ...classicPlacedDetails(details, drop.slot), rack_units: drop.units },
          };
        }
        if (!isRackable(deviceType)) return null;
        const drop = dropTarget(hit.rack, hit.devices, hit.at, { kind: 'device', type: deviceType, details, name: data.name });
        if (!drop) return null;
        if (!drop.fits) return { refused: noRoom(drop, hit.rack.name) };
        return { parent_id: hit.rack.id, details: placedDetails(details, drop) };
      };

      // Something the owner has. A component goes into the machine it is
      // dropped on; a device becomes a node that is that machine, once.
      if (data.inventory) {
        if (data.inventory.kind !== 'device') {
          const result = installComponent(host?.id ?? '', {
            id: randomUUID(),
            type: data.type,
            name: data.name,
            power_draw: data.power_draw,
            details: data.details || {},
          });
          (result.ok ? toast.success : toast.error)(result.message);
          return;
        }
        const mounted = mountAt(data.type as HardwareType, data.details);
        if (mounted && 'refused' in mounted) {
          toast.error(mounted.refused);
          return;
        }
        const result = placeDevice(data, position, mounted ?? {});
        if (!result.ok) toast.info(result.message);
        return;
      }

      if (isServiceDrag) {
        if (host) {
          const targetHardware = store.hardwareNodes.find(node => node.id === host.id);
          if (!targetHardware || !canNodeHostVMs(targetHardware.type)) {
            toast.error(
              'Services can only be placed on compute nodes such as servers, NAS devices, PCs, or SBCs, or on a router.',
            );
            return;
          }

          const cpuVal = data.details?.cpu ? Number(data.details.cpu) : undefined;
          const ramVal = data.details?.ram ? Number(data.details.ram) : undefined;

          addVM(host.id, {
            id: randomUUID(),
            name: data.name ?? '',
            type: 'container',
            status: 'running',
            details: {
              catalog_service_id: data.serviceId,
              catalog_service_name: data.name,
            },
            cpu_cores: cpuVal || undefined,
            ram_mb: ramVal || undefined,
          });
        } else {
          toast.error('Please drag services directly onto a hardware node.');
        }
        return;
      }

      // A part goes into the device it is dropped on, mounted or not.
      if (canNodeBeNested(data.type)) {
        const targetType = host?.data?.type as HardwareType | undefined;
        if (host && targetType && canNodeHostNested(targetType)) {
          addInternalComponent(host.id, {
            id: randomUUID(),
            type: data.type,
            name: data.name || `New ${data.type}`,
            power_draw: data.power_draw,
            details: data.details || {},
          });
          return;
        }
        if (targetType) {
          toast.error(`Cannot add nested components to ${targetType}.`);
          return;
        }
        if (hit && !isClassicRack(hit.rack.details)) {
          toast.error('Drop a part onto the device it goes in.');
          return;
        }
      }

      const mounted = mountAt(data.type, data.details || {});
      if (mounted && 'refused' in mounted) {
        toast.error(mounted.refused);
        return;
      }
      const newNode: HardwareNode = {
        id: randomUUID(),
        type: data.type,
        name: data.name || `New ${data.type}`,
        x: position.x,
        y: position.y,
        details: data.details || {},
        internal_components: data.internal_components || [],
        vms: data.vms || [],
        power_draw: data.power_draw,
        ...(mounted ?? {}),
      };
      addHardware(withFreshChildIds(newNode));
    },
    [screenToFlowPosition, getIntersectingNodes, addHardware, addInternalComponent, addVM],
  );

  // A card dragged over a rack shows where it would be mounted. Several cards
  // dragged together are never mounted nor taken out.
  const dragFrom = useRef<Map<string, { x: number; y: number }>>(new Map());
  // Where the pointer holds a panel being moved, from its top-left corner: the
  // pointer, not the panel (which React Flow snaps to its grid), says where it
  // goes. The panel keeps its units until the pointer has moved half a unit,
  // and a half-width panel or a strip changes side when its own middle crosses.
  const dragAnchor = useRef<{ id: string; x: number; y: number } | null>(null);
  const onNodeDragStart = useCallback(
    (event: MouseEvent | TouchEvent, node: ReactFlowNode, dragged: ReactFlowNode[]) => {
      dragFrom.current = new Map(dragged.map(entry => [entry.id, { ...entry.position }]));
      const store = useBuilderStore.getState();
      const parent = node.parentId ? store.nodes.find(entry => entry.id === node.parentId) : undefined;
      dragAnchor.current = null;
      if (dragged.length !== 1 || !parent) return;
      if (isClassicRack(store.hardwareNodes.find(entry => entry.id === parent.id)?.details)) return;
      const pointer = screenToFlowPosition(pointerOf(event));
      dragAnchor.current = {
        id: node.id,
        x: pointer.x - (parent.position.x + node.position.x),
        y: pointer.y - (parent.position.y + node.position.y),
      };
    },
    [screenToFlowPosition],
  );
  const onNodeDrag = useCallback(
    (event: MouseEvent | TouchEvent, node: ReactFlowNode, dragged: ReactFlowNode[]) => {
      const store = useBuilderStore.getState();
      const device = dragged.length === 1 ? store.hardwareNodes.find(entry => entry.id === node.id) : undefined;
      const hit = device ? rackAtPoint(screenToFlowPosition(pointerOf(event))) : null;
      if (!device || !hit) {
        store.setRackDrop(null);
        return;
      }
      if (isClassicRack(hit.rack.details)) {
        // The row under the card's top, as a classic rack placed it.
        const parent = node.parentId ? store.nodes.find(entry => entry.id === node.parentId) : undefined;
        store.setRackDrop(classicDrop(hit, device, (parent?.position.y ?? 0) + node.position.y));
        return;
      }
      const anchor = dragAnchor.current?.id === device.id ? { anchorX: dragAnchor.current.x, anchorY: dragAnchor.current.y } : {};
      store.setRackDrop(
        dropTarget(
          hit.rack,
          hit.devices,
          hit.at,
          { kind: 'device', type: device.type, details: device.details, id: device.id, name: device.name },
          anchor,
        ),
      );
    },
    [screenToFlowPosition],
  );

  const onNodeDragStop = useCallback(
    (event: MouseEvent | TouchEvent, node: ReactFlowNode, dragged: ReactFlowNode[]) => {
      const store = useBuilderStore.getState();
      const drop = store.rackDrop;
      store.setRackDrop(null);
      // A review opened during the drag: the live graph is not written.
      if (dragged.length !== 1 || store.proposalPreview) return;
      const device = store.hardwareNodes.find(entry => entry.id === node.id);
      if (!device) return;

      if (drop?.deviceId === device.id) {
        const rack = store.hardwareNodes.find(entry => entry.id === drop.rackId);
        if (!drop.fits) {
          // A mounted device went back to its units; a free one stays where it was dropped.
          toast.error(noRoom(drop, rack?.name ?? 'the rack'));
          return;
        }
        const from = device.parent_id ? undefined : dragFrom.current.get(device.id);
        const error = isClassicRack(rack?.details)
          ? store.mountClassic(device.id, drop.rackId, drop.slot, { from })
          : store.mountDevice(device.id, drop.rackId, drop, { from });
        if (error) {
          toast.error(error);
          // The move of a free card was held back for the mount: it is kept as a move.
          if (!device.parent_id) {
            store.onNodesChange([{ id: device.id, type: 'position', position: node.position, dragging: false }]);
          }
        }
        return;
      }

      // Dropped outside every rack: a mounted device is taken out where it was dropped.
      if (device.parent_id && !rackAtPoint(screenToFlowPosition(pointerOf(event)))) {
        const rack = store.nodes.find(entry => entry.id === device.parent_id);
        store.unmountDevice(device.id, {
          x: (rack?.position.x ?? 0) + node.position.x,
          y: (rack?.position.y ?? 0) + node.position.y,
        });
      }
    },
    [screenToFlowPosition],
  );

  // React Flow takes every prop into its own store, and a new handler there runs
  // the selectors of every card and cable: the handlers keep their identity
  // across renders of this component (a poll of the server renders it).
  const handleNodesChange = useCallback(
    (changes: NodeChangeset) => {
      const own = [...changes].filter(
        change => !('id' in change) || !String(change.id).startsWith('network-zone-'),
      );
      // During a review only the sizes React Flow measures are kept.
      if (reviewingProposal) applyPreviewNodeChanges(own);
      else onNodesChange(own);
    },
    [reviewingProposal, applyPreviewNodeChanges, onNodesChange],
  );
  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset) => {
      if (!reviewingProposal) onEdgesChange([...changes]);
    },
    [reviewingProposal, onEdgesChange],
  );
  const handleNodeClick = useCallback(
    (_: React.MouseEvent, node: ReactFlowNode) => {
      if (reviewingProposal) return;
      if (node.type === 'hardware' || node.type === 'rack') selectNode(node.id);
    },
    [reviewingProposal, selectNode],
  );
  const handlePaneClick = useCallback(() => selectNode(null), [selectNode]);

  const isValidConnection = useCallback(
    (connection: LinkEnd) => {
      // Always read live state so this never operates on stale closures.
      const {
        edges: currentEdges,
        hardwareNodes: currentNodes,
        edgePreferences,
      } = useBuilderStore.getState();

      const result = checkConnection(connection, currentNodes, currentEdges, {
        ignoreLoops: edgePreferences.ignoreNetworkLoops,
      });
      if (!result.ok && result.message) toast.error(result.message);
      return result.ok;
    },
    [], // no deps - reads live state via getState()
  );

  // The project is still on its way from the server. Drawing the canvas now
  // would show whatever was open before, under this project's address.
  if (!buildReady) {
    return (
      <div
        className="builder-workbench flex h-full items-center justify-center"
        role="status"
        aria-live="polite"
      >
        <LoadingScreen message="Opening project…" />
      </div>
    );
  }

  return (
    <div className="builder-workbench flex h-full overflow-hidden relative">
      {virtualHostId && (
        <Suspense fallback={null}>
          <VirtualNetworkEditor hostId={virtualHostId} />
        </Suspense>
      )}
      <div
        className="flex h-full w-full"
        inert={!!virtualHostId}
        style={{ visibility: virtualHostId ? 'hidden' : undefined }}
      >
        {runTour && (
          <Suspense fallback={null}>
            <Joyride
              steps={TOUR_STEPS}
              run
              onEvent={handleJoyrideCallback}
              locale={{ last: 'Close' }}
              continuous
              options={{
                primaryColor: 'var(--primary)',
                zIndex: 10000,
                showProgress: true,
                buttons: ['back', 'close', 'primary', 'skip'],
              }}
            />
          </Suspense>
        )}

        <Suspense fallback={null}>
          {readinessOpen && (
            <ReadinessReportDialog
              open
              onOpenChange={setReadinessOpen}
              hardwareNodes={hardwareNodes}
              edges={edges}
              validationIssues={validationIssues}
              onGenerateConfig={openConfigGenerator}
              hints={upgradeHintTexts}
            />
          )}
          {gamePlanOpen && <GamingPlanDialog open onOpenChange={setGamePlanOpen} onSelectNode={selectNode} />}
          {addressPlanOpen && <AddressPlanPanel />}
          {historyOpen && <HistoryDialog />}
          {trafficOpen && <TrafficPanel />}
          {tableViewOpen && <TableViewPanel />}
          {backupsOpen && <BackupsPanel />}
          {pasteImportOpen && <PasteImportDialog onProposal={reviewImported} />}
        </Suspense>

        {/* `isolate`: what floats over the canvas (the library, the properties) stays under the
            rack view, which covers the canvas below 1024 px. */}
        <div className="builder-canvas isolate flex-1 h-full min-w-0 relative" ref={reactFlowWrapper}>
          {/* The library adds to the build; a review only looks at it. */}
          <div className={reviewingProposal ? 'hidden' : 'contents'} data-hide-export="true">
            <HardwareToolbox buildId={id} onProposal={reviewImported} />
          </div>
          <ReactFlow
            nodes={flowNodes}
            edges={drawnEdges}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={handleNodeClick}
            onNodeMouseEnter={onNodePointerIn}
            onNodeMouseLeave={onNodePointerOut}
            onPaneClick={handlePaneClick}
            onMoveStart={canvasMoving.onMoveStart}
            onMoveEnd={canvasMoving.onMoveEnd}
            // A proposal is looked at, not edited: the canvas pans and zooms only.
            nodesDraggable={!reviewingProposal}
            // A pointer that wobbles while it clicks moves nothing.
            nodeDragThreshold={4}
            nodesConnectable={!reviewingProposal}
            elementsSelectable={!reviewingProposal}
            connectionMode={ConnectionMode.Loose}
            // A selected cable stays under the cards it runs behind.
            elevateEdgesOnSelect={false}
            fitView
            // A wide build has to fit on the screen as a whole.
            minZoom={0.15}
            attributionPosition="bottom-right"
            className={[
              'builder-flow-canvas',
              arranging && 'is-arranging',
              reviewingProposal && 'is-reviewing',
            ]
              .filter(Boolean)
              .join(' ')}
            defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
            snapToGrid={true}
            snapGrid={SNAP_GRID}
          >
            <CanvasGrid gap={20} />
            <CableLayer onBend={bendCable} />
            <ViewportPortal>
              {/* Carries the zoom (--zone-zoom) to both layers; it makes no stacking context of its own. */}
              <div ref={zoneLayerRef}>
                <div className="network-zone-viewport-layer">
                  {networkZones.map(zone => (
                    <div
                      key={zone.id}
                      className="network-zone-portal-item"
                      style={{
                        transform: `translate(${zone.position.x}px, ${zone.position.y}px)`,
                        width: zone.data?.width as number,
                        height: zone.data?.height as number,
                      }}
                    >
                      <NetworkZoneNode data={zone.data} />
                    </div>
                  ))}
                </div>
                <div className="network-zone-viewport-layer network-zone-label-layer">
                  {networkZones.map(zone => (
                    <div
                      key={zone.id}
                      className="network-zone-portal-item"
                      style={{ transform: `translate(${zone.position.x}px, ${zone.position.y}px)` }}
                    >
                      <NetworkZoneLabel data={zone.data} />
                    </div>
                  ))}
                </div>
              </div>
            </ViewportPortal>
            {/* Fit view leaves room for the header and the panels, as every other move of the camera does. */}
            <Controls showInteractive={!reviewingProposal} showFitView={false}>
              <ControlButton
                className="react-flow__controls-fitview"
                title="Fit view"
                aria-label="Fit view"
                onClick={() => useBuilderStore.getState().requestCanvasFocus(null)}
              >
                <Maximize />
              </ControlButton>
            </Controls>

            <Panel
              position="top-left"
              // The toolbar edits the build; during a review there is nothing to edit.
              className={[
                'builder-top-panel flex max-w-[calc(100vw-2rem)] flex-wrap items-start gap-2',
                reviewingProposal && 'hidden',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <ProjectMenu
                showGamePlan={showGamePlan}
                onSave={handleManualSave}
                onOpenReadiness={openReadiness}
                onOpenGamePlan={openGamePlan}
                onExport={downloadImage}
                onStartTour={startTour}
              />

              <AdvancedHeaderButtons />

              <PolishMenu />

              <ViewMenu
                preferences={{ ...edgePreferences, ...visualPreferences }}
                onChange={handlePrefChange}
                fullInterface={!simpleMode}
                onFullInterfaceChange={full => void setInterfaceMode(full ? 'full' : 'simple')}
              />

              <HiddenSettingsNotice onShowAll={() => void setInterfaceMode('full')} />
            </Panel>

            {!reviewingProposal && <CanvasSideColumn />}

            {!reviewingProposal && <ShortcutHints />}
          </ReactFlow>
          {id && assistantEnabled && <AssistantActivityPill buildId={id} />}
          {id && assistantEnabled && !assistantOpen && !reviewingProposal && <AssistantLauncher />}
          {proposals.pending && (
            <ProposalBanner
              proposal={proposals.pending}
              loading={proposals.busy === 'open'}
              onReview={() => void proposals.openReview(proposals.pending!.id)}
            />
          )}
          {!reviewingProposal && <PathBar />}
          {!reviewingProposal && <BlastRadiusBar result={blast} />}
          {comparingVersions && <VersionCompareBar onShowDetails={() => setSideTab('changes')} />}
          {reviewingProposal && !comparingVersions && (
            <ProposalReviewBar
              busy={reviewBusy}
              onApply={exclude => void applyReviewed(exclude)}
              onReject={reason => void rejectReviewed(reason)}
              onClose={proposals.closeReview}
              onShowChanges={() => setSideTab('changes')}
            />
          )}
        </div>
        {/* The rack view: one rack drawn large between the canvas and the side panel. */}
        <RackViewHost />
        {/* Beside the canvas: the assistant, and the list of changes while a proposal
            is reviewed. The chat stays mounted behind the list, so a running reply
            and the place one has scrolled to survive a look at the changes. */}
        {(reviewingProposal || showAssistant) && (
          <SidePanelShell>
            {reviewingProposal && showAssistant && (
              <div role="tablist" aria-label="Side panel" className="flex shrink-0 gap-1 border-b px-2 pt-2">
                {(
                  [
                    ['chat', 'Assistant'],
                    ['changes', comparingVersions ? 'Compare' : `Changes (${previewTotal ?? 0})`],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={sideTab === tab}
                    onClick={() => setSideTab(tab)}
                    className={[
                      'rounded-t-md border border-b-0 px-3 py-1.5 text-xs font-medium transition-colors hover:cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                      sideTab === tab
                        ? 'border-border bg-background text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    ].join(' ')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {showAssistant && (
              <div
                role={reviewingProposal ? 'tabpanel' : undefined}
                className={reviewingProposal && sideTab !== 'chat' ? 'hidden' : 'min-h-0 flex-1'}
              >
                <AssistantPanel
                  buildId={id!}
                  openingProposal={proposals.busy === 'open'}
                  onReview={proposalId => void proposals.openReview(proposalId)}
                  onProposal={proposal => void onAssistantProposal(proposal)}
                  onDraft={onAssistantDraft}
                  onDraftEnd={onAssistantDraftEnd}
                  reviewBusy={reviewBusy}
                  onApply={() => void applyReviewed()}
                  onReject={reason => void rejectReviewed(reason)}
                  onShowChanges={() => setSideTab('changes')}
                  onClose={() => setAssistantOpen(false)}
                />
              </div>
            )}
            {reviewingProposal && (
              <div
                role={showAssistant ? 'tabpanel' : undefined}
                className={showAssistant && sideTab !== 'changes' ? 'hidden' : 'min-h-0 flex-1'}
              >
                {comparingVersions ? (
                  <VersionComparePanel />
                ) : (
                  <ProposalReviewPanel
                    busy={reviewBusy}
                    onApply={exclude => void applyReviewed(exclude)}
                    onReject={reason => void rejectReviewed(reason)}
                    onClose={proposals.closeReview}
                    onRevise={showAssistant ? reviseProposal : undefined}
                  />
                )}
              </div>
            )}
          </SidePanelShell>
        )}
      </div>
    </div>
  );
});

export default function VisualBuilderPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <ReactFlowProvider>
      <Flow key={id} />
    </ReactFlowProvider>
  );
}
