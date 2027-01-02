import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Node, Edge, NodeChange, EdgeChange, OnConnect, Connection } from '@xyflow/react';
import { toast } from 'sonner';
import { addEdge, applyEdgeChanges, applyNodeChanges } from '../lib/flow-changes';
import type {
  Service,
  HardwareNode,
  VirtualMachine,
  HardwareComponent,
  HardwareNodeValidationIssue,
  HardwareSpec,
  VirtualNetwork,
  BuildKind,
  GamingPlan,
  EdgePreferences,
  BuilderTag,
  HardwareType,
} from '../../../types';
import { initialVirtualNetwork, removeVirtualEndpoints } from '../lib/virtual-network';
import { asCopiedDevice, withFreshChildIds } from '../lib/hardware-instance';
import { withPoolsOfComponents } from '../lib/storage';
import {
  buildApi,
  type Build,
  type BuildEdgeInput,
  type BuildNodeInput,
  type BuildSettings,
  type IPv6Settings,
  type CreateBuildParams,
} from '../api/builds';
import {
  proposalApi,
  type Proposal,
  type ProposalDiff,
  type SubsetPreview,
} from '../api/proposals';
import { mapBuildToFlow, parseDetails } from '../lib/build-mapper';
import { bendsOfEdge, withBends } from '../lib/cables/bend-data';
import { requiredConnectionType } from '../lib/connection-rules';
import { isPowerHandle, normalizePowerConnection } from '../lib/power-ports';
import { newTableDetails } from '../../gaming/lib/table';
import { newGameInstance, sizeServer } from '../../gaming/lib/sizing';
import {
  buildProposalPreview,
  validationToIssues,
  type ProposalPreviewGraph,
} from '../lib/proposal-preview';
import { fetchServices as loadServices } from '../../catalog/api/use-services';
import { ApiError } from '../../../lib/api';
import { WORKSPACE_STORAGE_KEY, workspaceStorage } from './workspace-storage';
import { computeLayout, withPositions, type LayoutResult, type LayoutStyle, type Point } from '../lib/layout';
import { guessCardsAs, layoutGraphFromFlow } from '../lib/layout/from-flow';
import type { LayoutGraph } from '../lib/layout/types';
import {
  devicesByRack,
  flowNodeOf,
  rackLayouts,
  relayoutRacks,
  repairClashes,
  settleRacks,
  unmountedDetails,
} from '../lib/rack/canvas';
import { isClassicRack, rackBox, rackSpecOf, type RackItemKind } from '../lib/rack/geometry';
import { useRackView } from './rack-view';
import { facesOf } from '../lib/rack/occupancy';
import { sameDrop, type RackDrop, type RackPlace } from '../lib/rack/drop';
import {
  addItem,
  migrateClassic,
  migrationMessage,
  mountClassic,
  mountIn,
  nudgeClassic,
  nudge,
  placeForCopy,
  removeItem,
  unmount,
  updateItem,
  updateMount as updateMountOf,
  updateRackSettings,
  type ItemPatch,
  type MountPatch,
  type RackEdit,
  type RackPatch,
} from '../lib/rack/edits';
import { randomUUID } from '../../../lib/uuid';
import { versionsApi, type VersionComparison, type VersionRef } from '../../versions/api/versions';
import type { TrafficRule } from '../../traffic/api/traffic';
import type { BackupJob } from '../../backups/api/backups';

let topologyMutationQueue: Promise<void> = Promise.resolve();

// Details the server computes. A key that is missing from the server's answer
// is gone (DHCP was switched off, a gateway stopped routing), so the local copy
// must not keep it.
const DERIVED_DETAIL_KEYS: Array<keyof HardwareSpec> = [
  'dhcp_pool',
  'wan_ip',
  'lan_gateway_ip',
  'lan_subnet',
  'interfaces',
  'power_load',
  'poe_load',
  'port_networks',
  'iface_addresses',
  'ipv6',
];

/**
 * The details of a device once the server answered a save. When they were not
 * edited while the save was on its way, the server's copy wins. When they were
 * (a device moved in its rack, an accessory changed), only what the server
 * derives is taken from it: the rest of its copy is older than the edit.
 */
function mergeServerDetails(local: HardwareSpec | undefined, server: HardwareSpec, editedSince: boolean): HardwareSpec {
  const merged: HardwareSpec = { ...(local ?? {}) };
  for (const key of DERIVED_DETAIL_KEYS) delete merged[key];
  if (!editedSince) return { ...merged, ...server };
  const derived: Record<string, unknown> = {};
  for (const key of DERIVED_DETAIL_KEYS) if (key in server) derived[key] = server[key];
  return { ...merged, ...derived };
}

function enqueueTopologyMutation(mutation: () => Promise<void>): Promise<void> {
  const queued = topologyMutationQueue.then(mutation, mutation);
  topologyMutationQueue = queued.catch(() => undefined);
  return queued;
}

/**
 * The build was saved elsewhere first. The store now holds that newer revision,
 * and the canvas as it was here is one undo step away.
 */
export class BuildConflictError extends Error {
  constructor() {
    super('This project was changed elsewhere. The latest version is loaded; Undo brings yours back.');
    this.name = 'BuildConflictError';
  }
}

/** Whether the graph in the store belongs to `currentBuildId`. */
type BuildStatus = 'idle' | 'loading' | 'ready' | 'error';

/** "unsaved" means the canvas differs from the server and a save is due. */
export type SaveState = 'saved' | 'unsaved' | 'saving' | 'error';

/**
 * What an undo step restores besides the canvas. A step only lists what it
 * changed: an applied proposal can rename the build, a reload after a save
 * conflict cannot be allowed to undo a rename made elsewhere.
 */
type SnapshotMeta = {
  projectName?: string;
  buildKind?: BuildKind;
  gamingPlan?: Partial<GamingPlan>;
};

/** The same fields as `meta`, with the values the store holds now. */
function currentMeta(
  meta: SnapshotMeta,
  state: { projectName: string; buildKind: BuildKind; gamingPlan: Partial<GamingPlan> },
): SnapshotMeta {
  return {
    ...('projectName' in meta ? { projectName: state.projectName } : {}),
    ...('buildKind' in meta ? { buildKind: state.buildKind } : {}),
    ...('gamingPlan' in meta ? { gamingPlan: state.gamingPlan } : {}),
  };
}

type Snapshot = {
  nodes: Node[];
  edges: Edge[];
  hardwareNodes: HardwareNode[];
  meta?: SnapshotMeta;
};

/** How many steps Undo can go back. */
const HISTORY_LIMIT = 50;

/** The undo stack with `step` on top. A new step drops whatever Redo could bring back. */
function withStep(past: Snapshot[], step: Snapshot) {
  return { historyPast: [...past, step].slice(-HISTORY_LIMIT), historyFuture: [] as Snapshot[] };
}

/** A new device as the canvas holds it: a LAN table always has its seats, switch and power figure. */
function placedHardware(rawNode: HardwareNode): HardwareNode {
  if (rawNode.type !== 'lan_table' || rawNode.details?.seats !== undefined) return rawNode;
  return {
    ...rawNode,
    name: rawNode.name === 'New lan_table' ? 'LAN Table' : rawNode.name,
    details: { ...newTableDetails().details, ...(rawNode.details ?? {}) },
    power_draw: rawNode.power_draw || newTableDetails().power_draw,
  };
}

type Canvas = Pick<Snapshot, 'nodes' | 'edges' | 'hardwareNodes'>;

/**
 * The canvas with new devices added: a mounted one without units takes the
 * first free ones (or is set down beside its rack), mounted ones stand on their
 * units, and their racks are laid out again.
 */
function withAddedHardware(state: Pick<Canvas, 'nodes' | 'hardwareNodes'>, added: HardwareNode[]) {
  const ids = new Set(added.map(node => node.id));
  const hardwareNodes = settleRacks([...state.hardwareNodes, ...added]);
  const layouts = rackLayouts(hardwareNodes);
  const settled = hardwareNodes.filter(node => ids.has(node.id));
  return relayoutRacks(
    [...state.nodes, ...settled.map(node => flowNodeOf(node, layouts))],
    hardwareNodes,
    settled.flatMap(node => (node.parent_id ? [node.parent_id] : [])),
  );
}

/**
 * The canvas once `hardware` replaced the device list: each changed device's
 * card follows it (its data, rack and place), and the racks named are laid
 * out again (their size and faces, and the places of their devices).
 */
function withRackEdit(state: Pick<Canvas, 'nodes' | 'hardwareNodes'>, hardware: HardwareNode[], racks: Iterable<string>) {
  const before = new Map(state.hardwareNodes.map(node => [node.id, node]));
  const changed = new Map<string, HardwareNode>();
  for (const node of hardware) if (before.get(node.id) !== node) changed.set(node.id, node);
  const nodes = state.nodes.map(node => {
    const device = changed.get(node.id);
    if (!device) return node;
    const next: Node = {
      ...node,
      position: { x: device.x, y: device.y },
      data: { ...node.data, ...device, label: device.name },
    };
    if (device.parent_id) next.parentId = device.parent_id;
    else {
      delete next.parentId;
      delete next.extent;
    }
    return next;
  });
  return relayoutRacks(nodes, hardware, racks);
}

/**
 * Says what went with deleted racks, with Undo (the deletion is one step):
 * "Deleted Main rack and the 4 devices in it." Nothing when they were empty.
 */
function announceRackRemoval(racks: readonly HardwareNode[], devices: number, undo: () => void) {
  if (racks.length === 0 || devices === 0) return;
  const what = devices === 1 ? 'the device' : `the ${devices} devices`;
  const message =
    racks.length === 1 ? `Deleted ${racks[0].name} and ${what} in it.` : `Deleted ${racks.length} racks and ${what} in them.`;
  toast(message, { action: { label: 'Undo', onClick: () => undo() } });
}

/** The racks devices are mounted in, of the ids given. */
function racksOf(hardware: readonly HardwareNode[], ids: Iterable<string>): string[] {
  const byId = new Map(hardware.map(node => [node.id, node]));
  const racks = new Set<string>();
  for (const id of ids) {
    const parent = byId.get(id)?.parent_id;
    if (parent) racks.add(parent);
  }
  return [...racks];
}

const REVIEW_LOCKED = 'Nothing can be changed while a proposal is reviewed.';

/** What redrawing racks to scale did: what to tell the owner, or why it could not. */
export type RackSwitch = { message: string } | { error: string };

/** The undo step for an edit of the canvas `state` holds now. */
function recordEdit(state: Canvas & { historyPast: Snapshot[] }) {
  return withStep(state.historyPast, {
    nodes: state.nodes,
    edges: state.edges,
    hardwareNodes: state.hardwareNodes,
  });
}

/**
 * Merges what `change` returns into one device, in the device list and in the
 * data of its card, so the card shows it at once.
 */
function changeDevice(
  state: Canvas,
  nodeId: string,
  change: (device: HardwareNode) => Partial<HardwareNode>,
): Pick<Canvas, 'nodes' | 'hardwareNodes'> {
  const device = state.hardwareNodes.find(node => node.id === nodeId);
  if (!device) return { nodes: state.nodes, hardwareNodes: state.hardwareNodes };
  const patch = change(device);
  return {
    hardwareNodes: state.hardwareNodes.map(node => (node === device ? { ...device, ...patch } : node)),
    nodes: state.nodes.map(node =>
      node.id === nodeId ? { ...node, data: { ...node.data, ...patch } } : node,
    ),
  };
}

/** The devices, each at the position its canvas node has now; only those of `ids` when given. */
function withNodePositions(hardwareNodes: HardwareNode[], nodes: Node[], ids?: ReadonlySet<string>): HardwareNode[] {
  const placed = new Map(nodes.map(node => [node.id, node.position]));
  return hardwareNodes.map(node => {
    if (ids && !ids.has(node.id)) return node;
    const position = placed.get(node.id);
    return position && (position.x !== node.x || position.y !== node.y)
      ? { ...node, x: position.x, y: position.y }
      : node;
  });
}

/** Recalculates the addresses (a save) once the change being made is in the store. */
function reassignSoon(store: () => BuilderState) {
  setTimeout(() => {
    void store()
      .reassignAllIPs()
      .catch(() => undefined);
  }, 0);
}

/** The step that undoes `snap`: the canvas now, with the fields `snap` would change. */
function stepBack(state: BuilderState, snap: Snapshot): Snapshot {
  return {
    nodes: state.nodes,
    edges: state.edges,
    hardwareNodes: state.hardwareNodes,
    ...(snap.meta ? { meta: currentMeta(snap.meta, state) } : {}),
  };
}

/** What brings back `snap`, keeping the selection and open network where they still exist. */
function restoreStep(state: BuilderState, snap: Snapshot) {
  return {
    virtualHostId: snap.hardwareNodes.some(
      node => node.id === state.virtualHostId && node.details?.virtual_network,
    )
      ? state.virtualHostId
      : null,
    nodes: snap.nodes,
    edges: snap.edges,
    hardwareNodes: snap.hardwareNodes,
    selectedNodeId: snap.nodes.some(node => node.id === state.selectedNodeId)
      ? state.selectedNodeId
      : null,
    // A picked accessory stays picked only while it exists.
    selectedRackItem: snap.hardwareNodes.some(
      node =>
        node.id === state.selectedRackItem?.rackId &&
        node.details?.rack_items?.some(item => item.id === state.selectedRackItem?.itemId),
    )
      ? state.selectedRackItem
      : null,
    ...(snap.meta ?? {}),
  };
}

/** Whether two device lists say the same of every device: what changed objects but nothing else is no edit. */
function sameDevices(a: readonly HardwareNode[], b: readonly HardwareNode[]): boolean {
  return (
    a.length === b.length &&
    a.every((node, index) => node === b[index] || JSON.stringify(node) === JSON.stringify(b[index]))
  );
}

/** A node as the store saves it, every field filled in. */
type SavedNode = Required<Omit<BuildNodeInput, 'parent_id'>> & Pick<BuildNodeInput, 'parent_id'>;

/** What a save sends besides the name and revision. */
type BuildData = Omit<CreateBuildParams, 'name' | 'thumbnail' | 'nodes' | 'edges'> & {
  nodes: SavedNode[];
  edges: Array<Required<BuildEdgeInput>>;
};

/** The key the store used before 1.3 to keep a whole canvas in the browser. */
const LEGACY_STORAGE_KEY = 'homelab-builder-storage';

/**
 * A save whose answer never arrived. If the next save is refused as stale and
 * the server holds exactly this, the conflict is with ourselves.
 */
let unconfirmedSave: { buildId: string; revision: number; signature: string } | null = null;

/** What the signature reads of a node, under the names the save payload and the server use. */
type SignedNode = {
  id: string;
  type?: unknown;
  name?: unknown;
  x?: unknown;
  y?: unknown;
  parent_id?: unknown;
  vms?: unknown;
  virtual_machines?: unknown;
  internal_components?: unknown;
};

/** The same for a cable. */
type SignedEdge = {
  source?: unknown;
  source_node_id?: unknown;
  source_handle?: unknown;
  target?: unknown;
  target_node_id?: unknown;
  target_handle?: unknown;
  type?: unknown;
};

type GraphPayload = {
  kind?: string;
  nodes: SignedNode[];
  edges: SignedEdge[];
};

/**
 * What a build looks like structurally: devices, guests, positions and cables.
 * Addresses and other values the server calculates are left out, so a payload
 * we sent and the build the server made of it give the same signature.
 */
function graphSignature(payload: GraphPayload): string {
  const nodes = payload.nodes
    .map(node => ({
      id: node.id,
      type: node.type,
      name: node.name,
      x: Math.round(Number(node.x) || 0),
      y: Math.round(Number(node.y) || 0),
      parent: node.parent_id || '',
      vms: ((node.vms ?? node.virtual_machines ?? []) as Array<{ id: string; name: string }>)
        .map(vm => `${vm.id}:${vm.name}`)
        .sort(),
      components: ((node.internal_components ?? []) as Array<{ id: string }>)
        .map(component => component.id)
        .sort(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const edges = payload.edges
    .map(edge =>
      [
        edge.source ?? edge.source_node_id,
        edge.source_handle || '',
        edge.target ?? edge.target_node_id,
        edge.target_handle || '',
        edge.type || 'ethernet',
      ].join('|'),
    )
    .sort();
  return JSON.stringify({ kind: payload.kind || 'homelab', nodes, edges });
}

/** The parts of a loaded node React Flow needs to keep showing it without measuring again. */
function keepMeasured(next: Node, previous: Node | undefined): Node {
  if (!previous) return next;
  return {
    ...next,
    ...(previous.measured ? { measured: previous.measured } : {}),
    ...(previous.width !== undefined ? { width: previous.width } : {}),
    ...(previous.height !== undefined ? { height: previous.height } : {}),
    ...(previous.selected ? { selected: true } : {}),
  };
}

/**
 * A proposal opened for review. While it is set the builder's canvas draws this
 * graph, read-only, instead of the live `nodes` and `edges`.
 */
export type ProposalPreviewState = ProposalPreviewGraph & {
  proposal: Proposal;
  /** Nodes the canvas should bring into view; nonce re-triggers the same ids. */
  focus: { ids: string[]; nonce: number } | null;
  /**
   * Set while the assistant is still writing the proposal: how many of its
   * operations are drawn, and why the last one did not fit, if it did not.
   * A draft is looked at only; it cannot be applied or rejected.
   */
  draft?: { operations: number; error?: string };
  /** Operations of the proposal the owner left out, with what depends on them. */
  excluded?: number[];
  /**
   * Set when two versions of the build are compared instead: the canvas shows
   * `to` with what changed since `from`. Nothing can be applied or rejected.
   */
  comparison?: { from: VersionRef; to: VersionRef };
};

/**
 * A preview drawn again (the next draft, the proposal without some of its
 * operations) keeps the sizes React Flow measured for the cards of the one
 * before. A card the live canvas does not have would otherwise be hidden
 * until it is measured again, and blink.
 */
function keepPreviewSizes(nodes: Node[], previous: Node[] | undefined): Node[] {
  if (!previous) return nodes;
  const measured = new Map(previous.map(node => [node.id, node.measured]));
  return nodes.map(node => {
    const size = node.measured ? undefined : measured.get(node.id);
    return size ? { ...node, measured: size } : node;
  });
}

/** A proposal the assistant is still writing, as far as it got. */
export type DraftPreviewUpdate = {
  operations: number;
  diff?: ProposalDiff;
  build?: Build;
  error?: string;
};

/**
 * Where the camera goes once a build is opened and drawn: devices by id, or
 * the devices of some types. Set before navigating to the build ("Show" in
 * What's new); the canvas takes it when that build is ready and measured.
 */
export type PendingFocus = {
  buildId: string;
  ids?: string[];
  types?: HardwareType[];
  /** Select the first device found, so its fields show in the properties panel. */
  select?: boolean;
};

interface BuilderState {
  virtualHostId: string | null;
  openVirtualNetwork: (hostId: string | null) => void;
  updateVirtualNetwork: (hostId: string, network: VirtualNetwork) => void;
  // Data Logic
  availableServices: Service[];
  fetchServices: () => Promise<void>;
  hardwareNodes: HardwareNode[];
  tags: BuilderTag[];
  addTag: (tag: BuilderTag) => void;
  deleteTag: (tagId: string) => void;

  // Visual Logic (React Flow Source of Truth)
  nodes: Node[];
  edges: Edge[];
  onNodesChange: (changes: NodeChange[]) => void;
  onEdgesChange: (changes: EdgeChange[]) => void;
  updateEdge: (id: string, updates: Partial<Edge>) => void;
  /** Keeps the corners a user gave a cable, relative to its source port; null lets it find its own way again. */
  bendCable: (id: string, bends: Point[] | null) => void;
  onConnect: OnConnect;

  // Selection
  selectedNodeId: string | null;
  selectNode: (nodeId: string | null) => void;

  // Hardware Actions
  addHardware: (node: HardwareNode) => void;
  /** Adds several devices as one undo step; refused while a proposal is reviewed. */
  addHardwareBatch: (nodes: HardwareNode[]) => void;
  removeHardware: (nodeId: string) => void;
  updateHardware: (nodeId: string, updates: Partial<HardwareNode>) => void;
  duplicateHardware: (nodeId: string) => void;

  // ── Racks ──────────────────────────────────────────────────────────
  // Each is one undo step and refused during a review. Those that can be
  // refused return why (a toast or a field shows it), else null.
  /** Mounts a device at a place of a rack: from the canvas, another rack, or within its rack. `from` is where a dragged card started. */
  mountDevice: (deviceId: string, rackId: string, place: RackPlace, options?: { from?: { x: number; y: number } }) => string | null;
  /** Moves a mounted device to the next free units above or below it (a classic card one row). */
  moveInRack: (deviceId: string, direction: 'up' | 'down') => string | null;
  /** Mounts a card in a classic rack at a row, as the classic rack did (cards may overlap there). */
  mountClassic: (deviceId: string, rackId: string, slot: number, options?: { from?: { x: number; y: number } }) => string | null;
  /**
   * Redraws a classic rack to scale, as one undo step (migrateClassic).
   * Says what moved, or why it could not; lib/rack/switch-view.ts shows it.
   */
  migrateRack: (rackId: string) => RackSwitch;
  /** Switches every classic rack of the build, as one undo step. */
  migrateAllRacks: () => RackSwitch;
  /** Takes a device out of its rack and sets it down at an absolute position. */
  unmountDevice: (deviceId: string, at: { x: number; y: number }) => string | null;
  /** Changes how a mounted device sits: its units, height, face, width, depth, or a PDU's channel. */
  updateMount: (deviceId: string, patch: MountPatch) => string | null;
  /** Changes a rack's size (keeping unit numbers), width, numbering or rear. */
  updateRack: (rackId: string, patch: RackPatch) => string | null;
  addRackItem: (rackId: string, kind: RackItemKind, options?: Parameters<typeof addItem>[3]) => string | null;
  updateRackItem: (rackId: string, itemId: string, patch: ItemPatch) => string | null;
  removeRackItem: (rackId: string, itemId: string) => void;
  /** The accessory picked on the canvas; its rack is the selected node. */
  selectedRackItem: { rackId: string; itemId: string } | null;
  selectRackItem: (rackId: string, itemId: string | null) => void;
  /** Where something dragged over a rack would go. Not an undo step; set only when it changes. */
  rackDrop: RackDrop | null;
  setRackDrop: (drop: RackDrop | null) => void;

  addInternalComponent: (nodeId: string, component: HardwareComponent) => void;
  removeInternalComponent: (nodeId: string, componentId: string) => void;
  updateInternalComponent: (
    nodeId: string,
    componentId: string,
    updates: Partial<HardwareComponent>,
  ) => void;

  // VM / Container Management
  addVM: (nodeId: string, vm: VirtualMachine) => void;
  removeVM: (nodeId: string, vmId: string) => void;
  updateVM: (nodeId: string, vmId: string, updates: Partial<VirtualMachine>) => void;

  reassignAllIPs: () => Promise<void>;

  // What the open build is planned for, and its gaming plan as loaded. The plan
  // object is replaced only by a user edit: it is part of the autosave
  // fingerprint, and rebuilding it elsewhere would look like an unsaved change.
  buildKind: BuildKind;
  gamingPlan: Partial<GamingPlan>;
  setBuildKind: (kind: BuildKind) => void;
  setGamingPlan: (plan: GamingPlan) => void;

  // Build settings as loaded from the server. Keys this store does not manage
  // itself are sent back unchanged, because a save replaces the whole object.
  buildSettings: BuildSettings;
  /** Which steps of the setup guide are ticked off. Kept in the settings, so it is saved with the build. */
  setSetupDone: (stepIds: string[]) => void;
  /** The DNS domain of the network files. Kept in the settings, so it is saved with the build. */
  setLocalDomain: (domain: string) => void;
  /** The time zone of the generated .env files; trimmed, refused during a review. */
  setTimezone: (tz: string) => void;
  /** Which networks may reach which. Kept in the settings; refused during a review. */
  setTrafficRules: (rules: TrafficRule[]) => void;
  /** The backup jobs; null deletes settings.backups. Refused during a review. */
  setBackupJobs: (jobs: BackupJob[] | null) => void;
  /** IPv6 planning of the build; null removes it. Refused during a review. */
  setIPv6Settings: (settings: IPv6Settings | null) => void;

  // Visual Preferences
  edgePreferences: EdgePreferences;
  setEdgePreferences: (prefs: Partial<EdgePreferences>) => void;

  // Network Validation
  validationIssues: HardwareNodeValidationIssue[];
  validateNetwork: () => Promise<void>;

  // ── API Persistence ────────────────────────────────────────────────
  currentBuildId: string | null;
  currentRevision: number;
  /** "ready" once the graph below is the one of `currentBuildId`. Nothing is saved before that. */
  buildStatus: BuildStatus;
  setCurrentBuildId: (id: string | null) => void;
  clearCurrentBuild: () => void;

  // Save state, shared by the canvas header and the sidebar's project card.
  saveState: SaveState;
  lastSavedAt: number | null;
  saveError: string | null;
  /** False after the sync poll failed several times in a row. */
  serverReachable: boolean;
  setServerReachable: (reachable: boolean) => void;
  /** Compares the canvas with the last synced copy and updates `saveState`. */
  refreshSaveState: () => boolean;

  /** Nodes the canvas should bring into view (null: everything); nonce re-triggers. */
  canvasFocus: { ids: string[] | null; nonce: number } | null;
  requestCanvasFocus: (ids?: string[] | null) => void;
  /** Survives `openBuild` emptying the graph; cleared with the build. */
  pendingFocus: PendingFocus | null;
  setPendingFocus: (focus: PendingFocus | null) => void;
  /**
   * Turns the pending focus of `buildId` into `canvasFocus` on the devices of
   * it that exist (the whole canvas when none does). Call it only once that
   * build is loaded and its cards are measured.
   */
  takePendingFocus: (buildId: string) => void;

  // ── Layout ─────────────────────────────────────────────────────────
  /**
   * Arranges the canvas ("Polish"). The new positions are written at once and
   * are one undo step; the glide to them is only drawn. Returns what was done,
   * or null when nothing may be moved now (no build open, a proposal in review).
   */
  polishLayout: (style: LayoutStyle) => (LayoutResult & { arranged: LayoutGraph; moved: number }) | null;
  /** Moves top-level nodes to the given places and lets cables bent by hand find their own way. Returns how many of both changed. */
  applyLayout: (positions: LayoutResult['positions']) => number;
  /** Counts arrangements, so the canvas can animate each one once. */
  layoutMotion: number;

  projectName: string;
  setProjectName: (name: string) => void;

  loadBuild: (id: string, name: string, data: Build) => void;
  openBuild: (id: string) => Promise<void>;
  getBuildData: () => BuildData;

  /** Fingerprint of the topology as last loaded from or saved to the server. */
  lastSyncedFingerprint: string;
  hasUnsavedChanges: () => boolean;
  /** Loads a newer server revision when nothing local is waiting to be saved. */
  syncWithServer: (serverRevision: number) => Promise<boolean>;

  // ── LLM proposals ──────────────────────────────────────────────────
  proposalPreview: ProposalPreviewState | null;
  startProposalPreview: (proposal: Proposal) => void;
  endProposalPreview: () => void;
  /**
   * Draws the proposal the assistant is writing. It does not take the place
   * of a real proposal under review; the real one takes the place of a draft.
   */
  showDraftPreview: (draft: DraftPreviewUpdate) => void;
  /** Closes the preview if it is a draft. */
  endDraftPreview: () => void;
  /**
   * Leaves some operations of the proposal under review out. With `subset`
   * the canvas shows the build without them; without it only the choice is
   * recorded until the server has worked that build out, except that leaving
   * nothing out shows the whole proposal again at once.
   */
  setProposalSubset: (proposal: Proposal, subset: SubsetPreview | null, excluded: number[]) => void;
  focusProposalNodes: (ids: string[]) => void;
  /**
   * While a proposal is reviewed the canvas shows the preview graph. React Flow
   * still has to store what it measures for the cards it draws; nothing else
   * about a preview can change.
   */
  applyPreviewNodeChanges: (changes: NodeChange[]) => void;
  applyProposal: (proposalId: string, options?: { exclude?: number[]; auto?: boolean }) => Promise<void>;
  /** Shows a comparison of two versions on the canvas, read-only, like a proposal under review. */
  startVersionComparison: (comparison: VersionComparison) => void;
  /**
   * Makes a stored version the next revision of the open build. The canvas as
   * it was is one undo step away.
   */
  restoreVersion: (versionId: string) => Promise<void>;
  /** The devices of the proposal applied last, so the canvas can light them up once. */
  appliedGlow: { ids: string[]; nonce: number } | null;
  /** The path finder: the device it starts from and the one picked as the end. */
  pathTool: { fromId: string; toId: string | null } | null;
  startPath: (fromId: string) => void;
  setPathTarget: (toId: string | null) => void;
  endPath: () => void;
  /** The device whose failure the canvas shows; opening it closes the path tool. */
  blastRadius: { nodeId: string } | null;
  startBlastRadius: (nodeId: string) => void;
  endBlastRadius: () => void;
  /** Simple mode of the account: hides advanced controls. Not saved with the build. */
  simpleMode: boolean;
  setSimpleMode: (on: boolean) => void;

  // Undo / Redo
  historyPast: Snapshot[];
  historyFuture: Snapshot[];
  undo: () => void;
  redo: () => void;
}

export const useBuilderStore = create<BuilderState>()(
  persist(
    (set, get) => {
      /** Writes a rack edit as one undo step, or says why it cannot be made. `drag` puts a dragged card back where it started in that step. */
      const commitRackEdit = (
        edit: RackEdit,
        drag?: { deviceId: string; from: { x: number; y: number } },
      ): string | null => {
        const state = get();
        if (state.proposalPreview) return REVIEW_LOCKED;
        if ('error' in edit) return edit.error;
        // Put back where it was (a panel dropped on its own units): no undo step, and Redo stays.
        if (sameDevices(edit.hardware, state.hardwareNodes)) {
          set({ ...relayoutRacks(state.nodes, state.hardwareNodes, edit.racks), rackDrop: null });
          return null;
        }
        const before = drag
          ? { ...state, nodes: state.nodes.map(node => (node.id === drag.deviceId ? { ...node, position: drag.from } : node)) }
          : state;
        set({ ...recordEdit(before), ...withRackEdit(state, edit.hardware, edit.racks), rackDrop: null });
        return null;
      };
      /** Redraws classic racks to scale as one undo step, and says what moved. */
      const migrate = (rackIds: string[]): RackSwitch => {
        const state = get();
        const result = migrateClassic(state.hardwareNodes, rackIds);
        if ('error' in result) return result;
        const error = commitRackEdit(result);
        if (error) return { error };
        const names = result.racks.map(id => state.hardwareNodes.find(node => node.id === id)?.name ?? 'The rack');
        return { message: migrationMessage(names, result.moved, result.setDown) };
      };
      return {
      virtualHostId: null,
      openVirtualNetwork: hostId => {
        const host = get().hardwareNodes.find(node => node.id === hostId);
        if (host && !host.details?.virtual_network) {
          get().updateVirtualNetwork(host.id, initialVirtualNetwork(host));
        }
        set({ virtualHostId: host?.id ?? null, selectedNodeId: null });
      },
      updateVirtualNetwork: (hostId, network) => {
        const state = get();
        const host = state.hardwareNodes.find(node => node.id === hostId);
        if (!host) return;
        set(recordEdit(state));
        get().updateHardware(hostId, { details: { ...host.details, virtual_network: network } });
      },
      hardwareNodes: [],
      tags: [],
      addTag: tag =>
        set(state => {
          const tags = [...state.tags, tag];
          return { tags, buildSettings: { ...state.buildSettings, tags } };
        }),
      deleteTag: tagId =>
        set(state => {
          const tags = state.tags.filter(tag => tag.id !== tagId);
          const hardwareNodes = state.hardwareNodes.map(node => {
            const nodeTags = node.details?.tags ?? [];
            return nodeTags.includes(tagId)
              ? { ...node, details: { ...node.details, tags: nodeTags.filter(id => id !== tagId) } }
              : node;
          });
          const changed = new Map(
            hardwareNodes
              .filter((node, index) => node !== state.hardwareNodes[index])
              .map(node => [node.id, node]),
          );
          return {
            tags,
            hardwareNodes,
            nodes: state.nodes.map(node => {
              const hardware = changed.get(node.id);
              return hardware
                ? { ...node, data: { ...node.data, details: hardware.details } }
                : node;
            }),
            buildSettings: { ...state.buildSettings, tags },
          };
        }),
      nodes: [],
      edges: [],
      selectedNodeId: null,
      buildKind: 'homelab',
      gamingPlan: {},
      setBuildKind: kind => set({ buildKind: kind }),
      setGamingPlan: plan => set({ gamingPlan: plan }),
      buildSettings: {},
      setSetupDone: stepIds =>
        set(state => {
          // Nothing ticked and nothing stored: leave the object alone, or an
          // untouched build would look changed.
          if (stepIds.length === 0 && !('setupDone' in state.buildSettings)) return state;
          return { buildSettings: { ...state.buildSettings, setupDone: stepIds } };
        }),
      setLocalDomain: domain =>
        set(state => {
          const next = domain.trim().toLowerCase();
          if (next === (state.buildSettings.local_domain ?? '')) return state;
          return { buildSettings: { ...state.buildSettings, local_domain: next } };
        }),
      setTimezone: tz =>
        set(state => {
          if (state.proposalPreview) return state;
          const next = tz.trim();
          if (next === (state.buildSettings.timezone ?? '')) return state;
          return { buildSettings: { ...state.buildSettings, timezone: next } };
        }),
      setTrafficRules: rules =>
        set(state =>
          state.proposalPreview ? state : { buildSettings: { ...state.buildSettings, traffic: { rules } } },
        ),
      setBackupJobs: jobs =>
        set(state => {
          if (state.proposalPreview) return state;
          if (jobs === null) {
            if (!('backups' in state.buildSettings)) return state;
            const { backups: _removed, ...rest } = state.buildSettings;
            void _removed;
            return { buildSettings: rest };
          }
          return { buildSettings: { ...state.buildSettings, backups: { jobs } } };
        }),
      setIPv6Settings: settings =>
        set(state => {
          if (state.proposalPreview) return state;
          const next: BuildSettings = { ...state.buildSettings };
          if (settings) next.ipv6 = settings;
          else delete next.ipv6;
          return { buildSettings: next };
        }),
      historyPast: [],
      historyFuture: [],
      edgePreferences: {
        cards: 'panel',
        hiddenCardRows: [],
        cables: 'lanes',
        connectionStyle: 'strict',
        lineStyle: 'step',
        showPowerCables: true,
        ignoreNetworkLoops: false,
        showNetworkZones: true,
        showLanZones: false,
        showNatZones: true,
        showSiteZones: true,
        zoneOpacity: 0.7,
      },
      validationIssues: [],
      availableServices: [],
      fetchServices: async () => {
        try {
          set({ availableServices: await loadServices() });
        } catch (e) {
          console.error('Failed to fetch services', e);
        }
      },

      setEdgePreferences: prefs =>
        set(state => {
          const edgePreferences = { ...state.edgePreferences, ...prefs };
          guessCardsAs(edgePreferences.cards);
          return { edgePreferences };
        }),

      projectName: 'My Homelab',
      currentBuildId: null,
      currentRevision: 0,
      buildStatus: 'idle',
      saveState: 'saved',
      lastSavedAt: null,
      saveError: null,
      serverReachable: true,
      setServerReachable: reachable => {
        if (get().serverReachable !== reachable) set({ serverReachable: reachable });
      },
      refreshSaveState: () => {
        const state = get();
        const dirty = state.hasUnsavedChanges();
        // A running save reports its own outcome; a failed one stays failed
        // until the canvas is in sync again.
        if (state.saveState !== 'saving') {
          const next: SaveState = !dirty ? 'saved' : state.saveState === 'error' ? 'error' : 'unsaved';
          if (next !== state.saveState) {
            set({ saveState: next, ...(next === 'saved' ? { saveError: null } : {}) });
          }
        }
        return dirty;
      },
      canvasFocus: null,
      requestCanvasFocus: (ids = null) =>
        set(state => ({ canvasFocus: { ids, nonce: (state.canvasFocus?.nonce ?? 0) + 1 } })),
      pendingFocus: null,
      setPendingFocus: focus => set({ pendingFocus: focus }),
      takePendingFocus: buildId => {
        const { pendingFocus, currentBuildId, buildStatus, hardwareNodes } = get();
        if (!pendingFocus || pendingFocus.buildId !== buildId) return;
        if (currentBuildId !== buildId || buildStatus !== 'ready') return;
        const wanted = new Set(pendingFocus.ids ?? []);
        const ids = pendingFocus.types
          ? pendingFocus.types.flatMap(type =>
              hardwareNodes.filter(node => node.type === type).map(node => node.id),
            )
          : hardwareNodes.filter(node => wanted.has(node.id)).map(node => node.id);
        set({
          pendingFocus: null,
          ...(pendingFocus.select && ids.length > 0 ? { selectedNodeId: ids[0] } : {}),
        });
        get().requestCanvasFocus(ids.length > 0 ? ids : null);
      },

      layoutMotion: 0,
      polishLayout: style => {
        const state = get();
        if (state.proposalPreview || state.buildStatus !== 'ready') return null;
        const graph = layoutGraphFromFlow(state.nodes, state.edges, state.hardwareNodes);
        const result = computeLayout(graph, { style, cables: state.edgePreferences.cables });
        return { ...result, arranged: withPositions(graph, result.positions), moved: get().applyLayout(result.positions) };
      },
      applyLayout: positions => {
        const state = get();
        if (state.proposalPreview || state.buildStatus !== 'ready') return 0;
        const target = new Map(positions.map(position => [position.id, position]));
        let moved = 0;
        // Node objects are kept and only given a new position: React Flow hides
        // a node that comes back without its measured size. A device in a rack
        // stays where it is in the rack.
        const nodes = state.nodes.map(node => {
          const to = target.get(node.id);
          if (!to || node.parentId) return node;
          if (Math.abs(node.position.x - to.x) < 0.5 && Math.abs(node.position.y - to.y) < 0.5) {
            return node;
          }
          moved += 1;
          return { ...node, position: { x: to.x, y: to.y } };
        });
        // Corners set by hand fitted the old places.
        const edges = state.edges.map(edge => {
          if (!bendsOfEdge(edge)) return edge;
          moved += 1;
          return withBends(edge, null);
        });
        if (moved === 0) return 0;

        set({
          ...recordEdit(state),
          nodes,
          edges,
          hardwareNodes: withNodePositions(state.hardwareNodes, nodes),
          layoutMotion: state.layoutMotion + 1,
        });
        get().requestCanvasFocus(null);
        return moved;
      },
      lastSyncedFingerprint: '',
      proposalPreview: null,

      onNodesChange: changes => {
        const state = get();
        const mountedIds = new Set(state.nodes.filter(node => node.parentId).map(node => node.id));
        // A mounted device stands on its units whatever React Flow moved it to
        // (a drag, an arrow key): it goes back there, and the canvas decides on
        // drag stop whether it is mounted elsewhere or taken out. A device
        // dropped where the rack preview says it fits is mounted on drag stop.
        const pending = state.rackDrop?.fits ? state.rackDrop.deviceId : null;
        const snapBack = new Set<string>();
        const dragEnds = new Set<string>();
        for (const change of changes) {
          if (change.type !== 'position' || change.dragging) continue;
          if (mountedIds.has(change.id)) snapBack.add(change.id);
          else if (change.id !== pending) dragEnds.add(change.id);
        }
        const removals = changes.filter(c => c.type === 'remove');
        const snapRacks = racksOf(state.hardwareNodes, snapBack);
        if (dragEnds.size === 0 && removals.length === 0) {
          const nodes = applyNodeChanges(changes, state.nodes);
          set({ nodes: snapRacks.length > 0 ? relayoutRacks(nodes, state.hardwareNodes, snapRacks).nodes : nodes });
          return;
        }

        // The step keeps the dragged cards where the device list says they were
        // before the drag: React Flow moved them on every frame of it.
        const before = new Map(state.hardwareNodes.map(node => [node.id, node]));
        const step = recordEdit({
          ...state,
          nodes: state.nodes.map(node => {
            const device = dragEnds.has(node.id) ? before.get(node.id) : undefined;
            return device && (device.x !== node.position.x || device.y !== node.position.y)
              ? { ...node, position: { x: device.x, y: device.y } }
              : node;
          }),
        });
        let nodes = applyNodeChanges(changes, state.nodes);
        let hardwareNodes = state.hardwareNodes;
        let edges = state.edges;
        let selectedNodeId = state.selectedNodeId;
        const racks = new Set(snapRacks);
        let removedRacks: HardwareNode[] = [];
        let removedDevices = 0;

        if (removals.length > 0) {
          // React Flow deletes what is selected on the canvas; the device list
          // has to follow, together with whatever sat in a deleted rack.
          const gone = new Set(removals.map(change => (change as { id: string }).id));
          for (const node of state.hardwareNodes) {
            if (node.parent_id && gone.has(node.parent_id)) gone.add(node.id);
          }
          for (const rack of racksOf(state.hardwareNodes, gone)) if (!gone.has(rack)) racks.add(rack);
          nodes = nodes.filter(node => !gone.has(node.id));
          hardwareNodes = hardwareNodes.filter(node => !gone.has(node.id));
          edges = edges.filter(edge => !gone.has(edge.source) && !gone.has(edge.target));
          if (selectedNodeId && gone.has(selectedNodeId)) selectedNodeId = null;
          if (gone.has(useRackView.getState().rackId ?? '')) useRackView.getState().close();
          removedRacks = state.hardwareNodes.filter(node => node.type === 'rack' && gone.has(node.id));
          const rackIds = new Set(removedRacks.map(rack => rack.id));
          removedDevices = state.hardwareNodes.filter(node => node.parent_id && rackIds.has(node.parent_id)).length;
        }
        if (dragEnds.size > 0) hardwareNodes = withNodePositions(hardwareNodes, nodes, dragEnds);
        set({
          ...step,
          ...relayoutRacks(nodes, hardwareNodes, racks),
          edges,
          selectedNodeId,
        });
        announceRackRemoval(removedRacks, removedDevices, get().undo);
      },
      onEdgesChange: changes => {
        const removals = changes.filter(c => c.type === 'remove');
        if (removals.length > 0) {
          const state = get();
          set({ ...recordEdit(state), edges: applyEdgeChanges(changes, state.edges) });
        } else {
          set({ edges: applyEdgeChanges(changes, get().edges) });
        }
      },
      bendCable: (id, bends) =>
        set(state => ({
          ...recordEdit(state),
          edges: state.edges.map(edge => (edge.id === id ? withBends(edge, bends) : edge)),
        })),
      updateEdge: (id, updates) => {
        set(state => {
          const types = new Map(state.hardwareNodes.map(node => [node.id, node.type]));
          return {
            edges: state.edges.map(e => {
              if (e.id !== id) return e;
              const next = { ...e, ...updates };
              // A power cable stays a power cable whatever was picked.
              if (isPowerHandle(next.sourceHandle) || isPowerHandle(next.targetHandle)) {
                next.data = { ...next.data, connection_type: 'power' };
                return next;
              }
              // Some links have only one valid medium: keep it whatever was picked.
              const required = requiredConnectionType(types.get(next.source), types.get(next.target));
              if (required && next.data && next.data.connection_type !== required) {
                next.data = {
                  ...next.data,
                  connection_type: required,
                  wireless_standard:
                    required === 'wireless' ? next.data.wireless_standard || 'Wi-Fi 6' : '',
                };
              }
              return next;
            }),
          };
        });
      },
      onConnect: (connection: Connection) => {
        const state = get();
        if (isPowerHandle(connection.sourceHandle) || isPowerHandle(connection.targetHandle)) {
          const cable = normalizePowerConnection(connection);
          if (!cable) return;
          set({
            ...recordEdit(state),
            edges: addEdge(
              { ...cable, type: 'custom', data: { connection_type: 'power' } },
              state.edges,
            ),
            validationIssues: [],
          });
          reassignSoon(get);
          return;
        }
        const step = recordEdit(state);
        const hardwareById = new Map(state.hardwareNodes.map(n => [n.id, n]));
        const sourceHardware = connection.source ? hardwareById.get(connection.source) : undefined;
        const targetHardware = connection.target ? hardwareById.get(connection.target) : undefined;
        // A LAN table is always cabled, also when a wireless default would apply.
        const required = requiredConnectionType(sourceHardware?.type, targetHardware?.type);
        const isAccessPointLink =
          required !== 'ethernet' &&
          (sourceHardware?.type === 'access_point' || targetHardware?.type === 'access_point');

        const newEdges = addEdge(
          {
            ...connection,
            type: 'custom',
            data: {
              connection_type: isAccessPointLink ? 'wireless' : 'ethernet',
              speed: '1 GbE',
              subnet: '',
              wireless_standard: isAccessPointLink ? 'Wi-Fi 6' : '',
              direction: 'auto',
            },
          },
          state.edges,
        );
        set({ ...step, edges: newEdges, validationIssues: [] });
        // A new cable can change which network a device is in.
        reassignSoon(get);
      },

      // Selecting the rack of the picked accessory keeps it picked.
      selectNode: nodeId =>
        set(state => ({
          selectedNodeId: nodeId,
          selectedRackItem: state.selectedRackItem?.rackId === nodeId ? state.selectedRackItem : null,
        })),

      addHardware: rawNode => {
        const hardwareNode = placedHardware(rawNode);
        set(state => ({
          ...recordEdit(state),
          ...withAddedHardware(state, [hardwareNode]),
        }));
      },

      addHardwareBatch: batch => {
        const state = get();
        if (state.proposalPreview || batch.length === 0) return;
        set({
          ...recordEdit(state),
          ...withAddedHardware(state, batch.map(placedHardware)),
        });
      },

      removeHardware: nodeId => {
        const state = get();
        // A rack goes together with what is mounted in it.
        const removedNode = state.hardwareNodes.find(n => n.id === nodeId);
        const allRemovedIds = new Set([nodeId]);
        if (removedNode?.type === 'rack') {
          for (const n of state.hardwareNodes) {
            if (n.parent_id === nodeId) allRemovedIds.add(n.id);
          }
        }

        if (allRemovedIds.has(useRackView.getState().rackId ?? '')) useRackView.getState().close();
        // The rack a device leaves may lose its rear.
        set({
          ...recordEdit(state),
          ...relayoutRacks(
            state.nodes.filter(n => !allRemovedIds.has(n.id)),
            state.hardwareNodes.filter(n => !allRemovedIds.has(n.id)),
            removedNode?.parent_id ? [removedNode.parent_id] : [],
          ),
          edges: state.edges.filter(
            e => !allRemovedIds.has(e.source) && !allRemovedIds.has(e.target),
          ),
          selectedNodeId: allRemovedIds.has(state.selectedNodeId ?? '')
            ? null
            : state.selectedNodeId,
        });
        if (removedNode?.type === 'rack') announceRackRemoval([removedNode], allRemovedIds.size - 1, get().undo);
      },

      // A rack's settings and a mounted device's place have actions of their
      // own; anything else that changes how a rack is laid out still lays it out again.
      updateHardware: (nodeId, updates) =>
        set(state => {
          const before = state.hardwareNodes.find(n => n.id === nodeId);
          const racks = [before?.parent_id, updates.parent_id, before?.type === 'rack' ? nodeId : undefined].filter(
            (id): id is string => !!id,
          );
          return relayoutRacks(
            state.nodes.map(n => {
              if (n.id !== nodeId) return n;
              const newN = {
                ...n,
                data: { ...n.data, ...updates, label: updates.name ?? n.data.label },
              };
              if (updates.x !== undefined || updates.y !== undefined) {
                newN.position = { x: updates.x ?? n.position.x, y: updates.y ?? n.position.y };
              }
              if ('parent_id' in updates) {
                if (updates.parent_id) newN.parentId = updates.parent_id;
                else {
                  delete newN.parentId;
                  delete newN.extent;
                }
              }
              return newN;
            }),
            state.hardwareNodes.map(n => (n.id === nodeId ? { ...n, ...updates } : n)),
            racks,
          );
        }),

      duplicateHardware: nodeId => {
        const state = get();
        const orig = state.hardwareNodes.find(n => n.id === nodeId);
        if (!orig || state.proposalPreview) return;
        // A build has one Internet node: a copy would make every save fail.
        if (orig.type === 'internet') return;
        // A copy cannot be the same physical machine, nor hold the same parts:
        // the links to the owner's inventory stay with the original.
        const copyOf = (device: HardwareNode, changes: Partial<HardwareNode>) =>
          withFreshChildIds(
            asCopiedDevice({
              ...device,
              id: randomUUID(),
              ip: '',
              mac_address: '',
              vms: [],
              details: { ...device.details, virtual_network: undefined },
              ...changes,
            }),
          );

        if (orig.type === 'rack') {
          // A rack is copied with what is in it, beside it.
          const devices = devicesByRack(state.hardwareNodes).get(orig.id) ?? [];
          const spec = rackSpecOf(orig.details);
          const rack = copyOf(orig, {
            name: `${orig.name} (copy)`,
            x: orig.x + rackBox(spec, facesOf(spec, devices)).width + 40,
            y: orig.y,
          });
          const items = orig.details?.rack_items?.map(item => ({ ...item, id: randomUUID() }));
          const rackCopy = items ? { ...rack, details: { ...rack.details, rack_items: items } } : rack;
          let added = [rackCopy, ...devices.map(device => copyOf(device, { parent_id: rackCopy.id }))];
          // Nothing makes a new classic rack: the copy of one is drawn to scale.
          if (isClassicRack(orig.details)) {
            const migrated = migrateClassic([...state.hardwareNodes, ...added], [rackCopy.id]);
            if (!('error' in migrated)) added = migrated.hardware.slice(state.hardwareNodes.length);
          }
          set({
            ...recordEdit(state),
            ...withAddedHardware(state, added),
            selectedNodeId: rackCopy.id,
          });
          return;
        }

        let dup = copyOf(orig, { name: `${orig.name} (copy)`, x: orig.x + 40, y: orig.y + 40 });
        if (orig.parent_id) {
          // A mounted copy takes the free units nearest to the original; beside the rack when there are none.
          const place = placeForCopy(state.hardwareNodes, orig);
          const rack = state.hardwareNodes.find(node => node.id === orig.parent_id);
          if (place) {
            dup = { ...dup, details: { ...dup.details, rack_position: place.slot } };
          } else if (rack) {
            const devices = devicesByRack(state.hardwareNodes).get(rack.id) ?? [];
            const spec = rackSpecOf(rack.details);
            dup = {
              ...dup,
              parent_id: undefined,
              x: rack.x + rackBox(spec, facesOf(spec, devices)).width + 40,
              y: rack.y + orig.y,
              details: unmountedDetails(dup.details),
            };
          }
        }
        set({
          ...recordEdit(state),
          ...withAddedHardware(state, [dup]),
          selectedNodeId: dup.id,
        });
      },

      mountDevice: (deviceId, rackId, place, options) =>
        commitRackEdit(mountIn(get().hardwareNodes, deviceId, rackId, place), options?.from && { deviceId, from: options.from }),
      moveInRack: (deviceId, direction) => {
        const { hardwareNodes } = get();
        const rackId = hardwareNodes.find(node => node.id === deviceId)?.parent_id;
        const classic = isClassicRack(hardwareNodes.find(node => node.id === rackId)?.details);
        const result = commitRackEdit((classic ? nudgeClassic : nudge)(hardwareNodes, deviceId, direction));
        // React Flow may have moved the card by pixels: it stands on its units again.
        if (result) set(state => relayoutRacks(state.nodes, state.hardwareNodes, racksOf(state.hardwareNodes, [deviceId])));
        return result;
      },
      mountClassic: (deviceId, rackId, slot, options) =>
        commitRackEdit(mountClassic(get().hardwareNodes, deviceId, rackId, slot), options?.from && { deviceId, from: options.from }),
      migrateRack: rackId => migrate([rackId]),
      migrateAllRacks: () =>
        migrate(get().hardwareNodes.filter(node => node.type === 'rack' && isClassicRack(node.details)).map(node => node.id)),
      unmountDevice: (deviceId, at) => commitRackEdit(unmount(get().hardwareNodes, deviceId, at)),
      updateMount: (deviceId, patch) => commitRackEdit(updateMountOf(get().hardwareNodes, deviceId, patch)),
      updateRack: (rackId, patch) => commitRackEdit(updateRackSettings(get().hardwareNodes, rackId, patch)),
      addRackItem: (rackId, kind, options) => {
        const edit = addItem(get().hardwareNodes, rackId, kind, options);
        const result = commitRackEdit(edit);
        if (!result && edit.itemId) get().selectRackItem(rackId, edit.itemId);
        return result;
      },
      updateRackItem: (rackId, itemId, patch) => commitRackEdit(updateItem(get().hardwareNodes, rackId, itemId, patch)),
      removeRackItem: (rackId, itemId) => {
        if (commitRackEdit(removeItem(get().hardwareNodes, rackId, itemId))) return;
        set(state => (state.selectedRackItem?.itemId === itemId ? { selectedRackItem: null } : state));
      },
      selectedRackItem: null,
      // React Flow deletes what it has selected on Delete: while an accessory is
      // picked, no node is selected there, so only the accessory goes.
      selectRackItem: (rackId, itemId) =>
        set(state => ({
          selectedNodeId: rackId,
          selectedRackItem: itemId ? { rackId, itemId } : null,
          ...(itemId && state.nodes.some(node => node.selected)
            ? { nodes: state.nodes.map(node => (node.selected ? { ...node, selected: false } : node)) }
            : {}),
        })),
      rackDrop: null,
      setRackDrop: drop => {
        if (!sameDrop(get().rackDrop, drop)) set({ rackDrop: drop });
      },

      addInternalComponent: (nodeId, component) =>
        set(state => ({
          ...recordEdit(state),
          ...changeDevice(state, nodeId, device => ({
            internal_components: [...(device.internal_components || []), component],
          })),
        })),

      removeInternalComponent: (nodeId, componentId) =>
        set(state => ({
          ...recordEdit(state),
          // A removed disk leaves its pools; a pool left too small goes, with the guests' links to it.
          ...changeDevice(state, nodeId, device => {
            const next = withPoolsOfComponents({
              ...device,
              internal_components: (device.internal_components || []).filter(c => c.id !== componentId),
            });
            return { internal_components: next.internal_components, details: next.details, vms: next.vms };
          }),
        })),

      updateInternalComponent: (nodeId, componentId, updates) =>
        set(state =>
          changeDevice(state, nodeId, device => ({
            internal_components: (device.internal_components || []).map(c =>
              c.id === componentId ? { ...c, ...updates } : c,
            ),
          })),
        ),

      // ── VM Management ──────────────────────────────────────────────────
      addVM: (nodeId, rawVM) => {
        // A game from the catalog becomes a game server: LAN-only, for the usual
        // group, with the memory and cores that group needs.
        const game = get().availableServices.find(
          service => service.id === rawVM.details?.catalog_service_id,
        )?.game;
        let vm = rawVM;
        if (game && !rawVM.details?.game) {
          const instance = newGameInstance(game);
          const sizing = sizeServer(game, instance.players);
          vm = {
            ...rawVM,
            cpu_cores: sizing.cpu_cores,
            ram_mb: sizing.ram_mb,
            details: { ...(rawVM.details ?? {}), game: instance },
          };
        }
        set(state => {
          if (!state.hardwareNodes.some(n => n.id === nodeId)) return state;
          return {
            ...recordEdit(state),
            ...changeDevice(state, nodeId, host => ({ vms: [...(host.vms || []), vm] })),
          };
        });
        // The server gives the new guest its address.
        reassignSoon(get);
      },

      removeVM: (nodeId, vmId) => {
        set(state => ({
          ...recordEdit(state),
          ...changeDevice(state, nodeId, host => ({
            vms: (host.vms || []).filter(v => v.id !== vmId),
            details: {
              ...host.details,
              ...(host.details?.virtual_network
                ? {
                    virtual_network: removeVirtualEndpoints(
                      host.details.virtual_network,
                      new Set([vmId]),
                    ),
                  }
                : {}),
            },
          })),
        }));
        reassignSoon(get);
      },

      updateVM: (nodeId, vmId, updates) =>
        set(state => ({
          ...recordEdit(state),
          ...changeDevice(state, nodeId, host => ({
            vms: (host.vms || []).map(v => (v.id === vmId ? { ...v, ...updates } : v)),
          })),
        })),

      undo: () => {
        const state = get();
        if (state.proposalPreview || state.historyPast.length === 0) return;
        const past = [...state.historyPast];
        const snap = past.pop()!;
        set({
          historyPast: past,
          historyFuture: [stepBack(state, snap), ...state.historyFuture].slice(0, HISTORY_LIMIT),
          ...restoreStep(state, snap),
        });
      },

      redo: () => {
        const state = get();
        if (state.proposalPreview || state.historyFuture.length === 0) return;
        const future = [...state.historyFuture];
        const snap = future.shift()!;
        set({
          historyPast: [...state.historyPast, stepBack(state, snap)].slice(-HISTORY_LIMIT),
          historyFuture: future,
          ...restoreStep(state, snap),
        });
      },

      reassignAllIPs: () => {
        const mutation = async (retried = false): Promise<void> => {
          const { currentBuildId, currentRevision, projectName, getBuildData, buildStatus } = get();
          // An id without its graph (after a reload, or while another build is
          // being opened) must never be saved: that would store an empty canvas.
          if (!currentBuildId || buildStatus !== 'ready') {
            throw new Error('No build is open');
          }

          let sentSignature = '';
          try {
            // The backend saves this revision and calculates its network in one transaction.
            const data = getBuildData();
            const sentFingerprint = JSON.stringify(data);
            // The details of each device as they were sent, to tell edits made during the save.
            const sentDetails = new Map(get().hardwareNodes.map(node => [node.id, node.details]));
            sentSignature = graphSignature(data);
            set({ saveState: 'saving' });
            const response = await buildApi.updateTopology(currentBuildId, {
              name: projectName || 'Untitled Project',
              thumbnail: '',
              revision: currentRevision,
              ...data,
            });

            unconfirmedSave = null;
            if (get().currentBuildId !== currentBuildId) return;
            const build = response.build;

            // The addresses and derived details the server calculated, by node id.
            const fromServer = new Map<
              string,
              { ip?: string; vmIps: Map<string, string>; details: HardwareSpec }
            >();
            for (const node of build.nodes ?? []) {
              const details = parseDetails(node.details);
              delete details.virtual_network;
              fromServer.set(node.id, {
                ip: node.ip,
                vmIps: new Map((node.virtual_machines ?? []).map(vm => [vm.id, vm.ip || ''])),
                details,
              });
            }

            const hardwareNodesWithIPs = get().hardwareNodes.map(hn => {
              const entry = fromServer.get(hn.id);
              if (!entry) return hn;
              return {
                ...hn,
                ip: entry.ip,
                details: mergeServerDetails(hn.details, entry.details, hn.details !== sentDetails.get(hn.id)),
                vms: hn.vms?.map(vm => ({ ...vm, ip: entry.vmIps.get(vm.id) ?? vm.ip })),
              };
            });

            const reactFlowNodesWithIPs = get().nodes.map(rfn => {
              const entry = fromServer.get(rfn.id);
              if (!entry) return rfn;
              const data: Partial<HardwareNode> = rfn.data;
              return {
                ...rfn,
                data: {
                  ...rfn.data,
                  ip: entry.ip,
                  details: mergeServerDetails(
                    data.details,
                    entry.details,
                    data.details !== sentDetails.get(rfn.id),
                  ),
                  vms: (data.vms ?? []).map(vm => ({ ...vm, ip: entry.vmIps.get(vm.id) ?? vm.ip })),
                },
              };
            });

            // Edits made while the request was in flight are not on the server yet.
            const editedDuringSave = JSON.stringify(get().getBuildData()) !== sentFingerprint;
            set({
              hardwareNodes: hardwareNodesWithIPs,
              nodes: reactFlowNodesWithIPs,
              currentRevision: build.revision,
            });
            if (!editedDuringSave) {
              set({ lastSyncedFingerprint: JSON.stringify(get().getBuildData()) });
            }
            set({
              saveState: editedDuringSave ? 'unsaved' : 'saved',
              lastSavedAt: Date.now(),
              saveError: null,
              serverReachable: true,
            });

            if (response.validation) {
              set({ validationIssues: validationToIssues(response.validation) });
            }
          } catch (e) {
            if (get().currentBuildId !== currentBuildId) throw e;

            if (e instanceof ApiError && e.status === 409) {
              // Every later save would repeat the stale revision, so the newer
              // build has to be taken over here instead of failing until reload.
              let latest = (e.data as { build?: Build | null } | undefined)?.build ?? null;
              if (!latest) {
                latest = await buildApi.get(currentBuildId).catch(() => null);
              }
              if (latest && get().currentBuildId === currentBuildId) {
                const ours =
                  unconfirmedSave !== null &&
                  unconfirmedSave.buildId === currentBuildId &&
                  latest.revision === unconfirmedSave.revision + 1 &&
                  graphSignature({
                    kind: latest.kind,
                    nodes: latest.nodes ?? [],
                    edges: latest.edges ?? [],
                  }) === unconfirmedSave.signature;
                unconfirmedSave = null;
                if (ours && !retried) {
                  // The server has the save whose answer was lost. Nobody else
                  // changed the build: continue from its revision with the edits
                  // made since.
                  set({ currentRevision: latest.revision });
                  return mutation(true);
                }

                // A real change from elsewhere wins, but the canvas as it was
                // here stays one undo step away.
                const before = get();
                // Kind and plan are part of what was being saved; the name is
                // not edited here, so a rename made elsewhere stays.
                const mine: Snapshot = {
                  nodes: before.nodes,
                  edges: before.edges,
                  hardwareNodes: before.hardwareNodes,
                  meta: { buildKind: before.buildKind, gamingPlan: before.gamingPlan },
                };
                const past = before.historyPast;
                get().loadBuild(latest.id, latest.name, latest);
                set(withStep(past, mine));
                void get().validateNetwork();
                throw new BuildConflictError();
              }
            }

            if (!(e instanceof ApiError)) {
              // No answer at all: the save may or may not have reached the server.
              unconfirmedSave = {
                buildId: currentBuildId,
                revision: currentRevision,
                signature: sentSignature,
              };
            }
            set({
              saveState: 'error',
              saveError:
                e instanceof ApiError && e.status === 422 && e.message
                  ? e.message
                  : e instanceof ApiError
                    ? 'The server could not save this project.'
                    : 'The server could not be reached.',
            });
            console.error('Failed to save the build', e);
            throw e;
          }
        };
        return enqueueTopologyMutation(() => mutation());
      },

      validateNetwork: async () => {
        const { currentBuildId } = get();
        if (!currentBuildId) return;

        try {
          const response = await buildApi.validateNetwork(currentBuildId);
          // The build may have been closed or switched while the check ran.
          if (get().currentBuildId !== currentBuildId) return;
          set({ validationIssues: validationToIssues(response) });
        } catch (e) {
          console.error('Failed to validate network', e);
          set({ validationIssues: [] });
        }
      },

      // ── API Persistence ────────────────────────────────────────────────
      setCurrentBuildId: id => set({ currentBuildId: id }),
      clearCurrentBuild: () => {
        useRackView.getState().close();
        unconfirmedSave = null;
        set({
          virtualHostId: null,
          currentBuildId: null,
          currentRevision: 0,
          buildStatus: 'idle',
          saveState: 'saved',
          lastSavedAt: null,
          saveError: null,
          projectName: 'Untitled Project',
          nodes: [],
          edges: [],
          hardwareNodes: [],
          tags: [],
          selectedNodeId: null,
          validationIssues: [],
          buildKind: 'homelab',
          gamingPlan: {},
          buildSettings: {},
          historyPast: [],
          historyFuture: [],
          lastSyncedFingerprint: '',
          proposalPreview: null,
          canvasFocus: null,
          pendingFocus: null,
          appliedGlow: null,
          pathTool: null,
          blastRadius: null,
          rackDrop: null,
          selectedRackItem: null,
        });
      },
      setProjectName: name => set({ projectName: name }),

      loadBuild: (id, name, build: Build) => {
        const previous = get();
        const sameBuild = previous.currentBuildId === id && previous.buildStatus === 'ready';

        const { hardwareNodes, nodes: loadedNodes, edges: rfEdges } = mapBuildToFlow(build, { repair: false });
        // React Flow hides a node that has no measured size and forgets where
        // its handles are. Nodes that stay keep what was measured, so reloading
        // the same build does not blank the canvas for a frame.
        const previousNodes = sameBuild
          ? new Map(previous.nodes.map(node => [node.id, node]))
          : new Map<string, Node>();
        const rfNodes = loadedNodes.map(node => keepMeasured(node, previousNodes.get(node.id)));
        const stillThere = (nodeId: string | null) =>
          sameBuild && !!nodeId && rfNodes.some(node => node.id === nodeId);

        set({
          currentBuildId: id,
          buildStatus: 'ready',
          virtualHostId: null,
          currentRevision: build.revision,
          projectName: name,
          hardwareNodes,
          tags: build.settings?.tags || [],
          nodes: rfNodes,
          edges: rfEdges,
          buildKind: build.kind || 'homelab',
          gamingPlan: build.gaming_plan || {},
          buildSettings: build.settings || {},
          historyPast: [],
          historyFuture: [],
          selectedNodeId: stillThere(previous.selectedNodeId) ? previous.selectedNodeId : null,
          // Issues found for another build, or another revision, say nothing here.
          validationIssues: [],
          // A preview is drawn against the canvas it was opened on.
          proposalPreview: null,
          rackDrop: null,
          selectedRackItem: stillThere(previous.selectedRackItem?.rackId ?? null) ? previous.selectedRackItem : null,
          saveState: 'saved',
          saveError: null,
        });
        set({ lastSyncedFingerprint: JSON.stringify(get().getBuildData()) });
        // What a save would refuse in racks (devices on the same units, a VPS
        // in a rack) is repaired after that: the repair is a change, and autosave keeps it.
        const repaired = repairClashes(hardwareNodes);
        if (repaired !== hardwareNodes) {
          set(state => ({ ...withRackEdit(state, repaired, rackLayouts(repaired).keys()), saveState: 'unsaved' }));
        }
      },

      hasUnsavedChanges: () => {
        const state = get();
        if (!state.currentBuildId || state.buildStatus !== 'ready') return false;
        return JSON.stringify(state.getBuildData()) !== state.lastSyncedFingerprint;
      },

      syncWithServer: serverRevision => {
        let reloaded = false;
        return enqueueTopologyMutation(async () => {
          const { currentBuildId, currentRevision, buildStatus } = get();
          if (!currentBuildId || buildStatus !== 'ready' || serverRevision <= currentRevision) return;
          // A pending local edit is saved first; if that save is stale it adopts
          // the newer build through the conflict path.
          if (get().hasUnsavedChanges()) return;
          const build = await buildApi.get(currentBuildId);
          if (get().currentBuildId !== currentBuildId) return;
          if (build.revision <= get().currentRevision || get().hasUnsavedChanges()) return;
          get().loadBuild(build.id, build.name, build);
          void get().validateNetwork();
          reloaded = true;
        }).then(() => reloaded);
      },

      // ── LLM proposals ──────────────────────────────────────────────────
      startProposalPreview: proposal => {
        const state = get();
        const graph = buildProposalPreview(proposal, {
          hardwareNodes: state.hardwareNodes,
          nodes: state.nodes,
          edges: state.edges,
        });
        set({
          selectedNodeId: null,
          proposalPreview: {
            ...graph,
            proposal,
            focus: graph.changedNodeIds.length ? { ids: graph.changedNodeIds, nonce: 0 } : null,
          },
        });
      },

      endProposalPreview: () => set({ proposalPreview: null }),

      showDraftPreview: draft => {
        const state = get();
        const current = state.proposalPreview;
        if (state.buildStatus !== 'ready' || (current && !current.draft)) return;
        if (!draft.diff || !draft.build) {
          // The newest operation did not fit: the last good draft stays.
          if (current?.draft) {
            set({ proposalPreview: { ...current, draft: { ...current.draft, error: draft.error } } });
          }
          return;
        }
        const proposal: Proposal = {
          id: 'draft',
          build_id: state.currentBuildId ?? '',
          summary: '',
          source: 'chat',
          source_label: '',
          status: 'pending',
          status_reason: '',
          diff: draft.diff,
          preview: { build: draft.build },
          base_revision: 0,
          created_at: '',
        };
        const graph = buildProposalPreview(proposal, {
          hardwareNodes: state.hardwareNodes,
          nodes: state.nodes,
          edges: state.edges,
        });
        // The camera moves only for what this draft adds to the one before.
        const seen = new Set(current?.changedNodeIds);
        const fresh = graph.changedNodeIds.filter(id => !seen.has(id));
        set({
          selectedNodeId: null,
          proposalPreview: {
            ...graph,
            nodes: keepPreviewSizes(graph.nodes, current?.nodes),
            proposal,
            focus: fresh.length > 0 ? { ids: fresh, nonce: (current?.focus?.nonce ?? 0) + 1 } : (current?.focus ?? null),
            draft: { operations: draft.operations },
          },
        });
      },

      endDraftPreview: () => {
        if (get().proposalPreview?.draft) set({ proposalPreview: null });
      },

      setProposalSubset: (proposal, subset, excluded) => {
        const state = get();
        const current = state.proposalPreview;
        // An answer for a proposal that is no longer the one under review.
        if (current?.proposal !== proposal) return;
        if (!subset && excluded.length > 0) {
          set({ proposalPreview: { ...current, excluded } });
          return;
        }
        const graph = buildProposalPreview(
          subset ? { ...proposal, diff: subset.diff, preview: subset.preview } : proposal,
          { hardwareNodes: state.hardwareNodes, nodes: state.nodes, edges: state.edges },
        );
        set({
          proposalPreview: {
            ...current,
            ...graph,
            nodes: keepPreviewSizes(graph.nodes, current.nodes),
            excluded: excluded.length > 0 ? excluded : undefined,
          },
        });
      },

      applyPreviewNodeChanges: changes => {
        const measured = changes.filter(change => change.type === 'dimensions');
        if (measured.length === 0) return;
        set(state =>
          state.proposalPreview
            ? {
                proposalPreview: {
                  ...state.proposalPreview,
                  nodes: applyNodeChanges(measured, state.proposalPreview.nodes),
                },
              }
            : state,
        );
      },
      appliedGlow: null,
      pathTool: null,
      startPath: fromId => set({ pathTool: { fromId, toId: null }, blastRadius: null }),
      setPathTarget: toId =>
        set(state => (state.pathTool ? { pathTool: { ...state.pathTool, toId } } : state)),
      endPath: () => set({ pathTool: null }),
      blastRadius: null,
      startBlastRadius: nodeId => set({ blastRadius: { nodeId }, pathTool: null }),
      endBlastRadius: () => set({ blastRadius: null }),
      simpleMode: false,
      setSimpleMode: on => set(state => (state.simpleMode === on ? state : { simpleMode: on })),

      focusProposalNodes: ids =>
        set(state =>
          state.proposalPreview
            ? {
                proposalPreview: {
                  ...state.proposalPreview,
                  focus: { ids, nonce: (state.proposalPreview.focus?.nonce ?? 0) + 1 },
                },
              }
            : state,
        ),

      applyProposal: async (proposalId, options) => {
        // Anything edited but not saved yet must reach the server first, or the
        // reload after applying would silently drop it.
        if (get().hasUnsavedChanges()) {
          await get().reassignAllIPs();
        }
        return enqueueTopologyMutation(async () => {
          const { currentBuildId } = get();
          if (!currentBuildId) throw new Error('No build is open');
          const result = await proposalApi.apply(currentBuildId, proposalId, options);
          if (get().currentBuildId !== currentBuildId) return;

          const before = get();
          // A proposal can also rename the build or change its kind and plan,
          // so the undo step remembers those too.
          const snapshot: Snapshot = {
            nodes: before.nodes,
            edges: before.edges,
            hardwareNodes: before.hardwareNodes,
            meta: {
              projectName: before.projectName,
              buildKind: before.buildKind,
              gamingPlan: before.gamingPlan,
            },
          };
          const past = before.historyPast;
          const touched = before.proposalPreview?.changedNodeIds ?? [];
          get().loadBuild(result.build.id, result.build.name, result.build);
          // One undo step takes the canvas back to how it was before the proposal.
          set({
            ...withStep(past, snapshot),
            proposalPreview: null,
            validationIssues: validationToIssues(result.validation),
          });
          // Bring what was applied into view: new devices may be off screen.
          const applied = new Set(get().nodes.map(node => node.id));
          const visible = touched.filter(nodeId => applied.has(nodeId));
          if (visible.length > 0) {
            set(state => ({ appliedGlow: { ids: visible, nonce: (state.appliedGlow?.nonce ?? 0) + 1 } }));
            get().requestCanvasFocus(visible);
          }
        });
      },

      startVersionComparison: comparison => {
        const state = get();
        const liveById = new Map(state.nodes.map(node => [node.id, node]));
        const base = mapBuildToFlow(comparison.base);
        const proposal: Proposal = {
          id: `version:${comparison.from.id}:${comparison.to.id}`,
          build_id: state.currentBuildId ?? '',
          summary: `${comparison.from.label} → ${comparison.to.label}`,
          source: 'mcp',
          source_label: '',
          status: 'superseded',
          status_reason: '',
          base_revision: 0,
          diff: comparison.diff,
          preview: comparison.preview,
          created_at: comparison.to.created_at,
        };
        const graph = buildProposalPreview(proposal, {
          ...base,
          nodes: base.nodes.map(node => keepMeasured(node, liveById.get(node.id))),
        });
        set({
          selectedNodeId: null,
          proposalPreview: {
            ...graph,
            proposal,
            focus: graph.changedNodeIds.length ? { ids: graph.changedNodeIds, nonce: 0 } : null,
            comparison: { from: comparison.from, to: comparison.to },
          },
        });
      },

      restoreVersion: async versionId => {
        // Edits not saved yet become part of the build the restore replaces,
        // so Undo can bring them back.
        if (get().hasUnsavedChanges()) {
          await get().reassignAllIPs();
        }
        return enqueueTopologyMutation(async () => {
          const { currentBuildId, currentRevision } = get();
          if (!currentBuildId) throw new Error('No build is open');
          const before = get();
          const snapshot: Snapshot = {
            nodes: before.nodes,
            edges: before.edges,
            hardwareNodes: before.hardwareNodes,
            meta: { buildKind: before.buildKind, gamingPlan: before.gamingPlan },
          };
          const past = before.historyPast;
          try {
            const result = await versionsApi.restore(currentBuildId, versionId, currentRevision);
            if (get().currentBuildId !== currentBuildId) return;
            get().loadBuild(result.build.id, result.build.name, result.build);
            set({
              ...withStep(past, snapshot),
              proposalPreview: null,
              validationIssues: validationToIssues(result.validation),
            });
            get().requestCanvasFocus(null);
          } catch (e) {
            if (!(e instanceof ApiError) || e.status !== 409 || get().currentBuildId !== currentBuildId) throw e;
            // Saved elsewhere in between: take that build over, keep ours one undo step away.
            const latest = (e.data as { build?: Build | null } | undefined)?.build ?? null;
            if (!latest) throw e;
            get().loadBuild(latest.id, latest.name, latest);
            set({ ...withStep(past, snapshot), proposalPreview: null });
            void get().validateNetwork();
            throw new BuildConflictError();
          }
        });
      },

      openBuild: id =>
        // Queued behind pending saves so the loaded revision already contains them.
        enqueueTopologyMutation(async () => {
          const opened = get();
          if (opened.currentBuildId !== id || opened.buildStatus !== 'ready') {
            // Another build, or this one after a page reload: there is no graph
            // for it here yet, and what is left of the previous one must not be
            // shown or saved under the new id.
            unconfirmedSave = null;
            useRackView.getState().close();
            set({
              currentBuildId: id,
              buildStatus: 'loading',
              currentRevision: 0,
              virtualHostId: null,
              nodes: [],
              edges: [],
              hardwareNodes: [],
              selectedNodeId: null,
              validationIssues: [],
              historyPast: [],
              historyFuture: [],
              proposalPreview: null,
              saveState: 'saved',
              saveError: null,
              ...(opened.currentBuildId !== id
                ? {
                    projectName: '',
                    buildKind: 'homelab' as BuildKind,
                    gamingPlan: {},
                    buildSettings: {},
                    tags: [],
                  }
                : {}),
            });
          }
          try {
            const build = await buildApi.get(id);
            // The user may have moved on to another build while this one loaded.
            if (get().currentBuildId !== id) return;
            get().loadBuild(build.id, build.name, build);
            void get().validateNetwork();
          } catch (error) {
            if (get().currentBuildId === id && get().buildStatus === 'loading') {
              set({ buildStatus: 'error' });
            }
            throw error;
          }
        }),

      getBuildData: () => {
        const state = get();
        const hwMap = new Map(state.hardwareNodes.map(n => [n.id, n]));

        // Construct the payload structure exactly matching backend DTO definitions
        const nodesPayload = state.nodes.map((rfn): SavedNode => {
          const hw = hwMap.get(rfn.id);
          const data: Partial<HardwareNode> = rfn.data ?? {};
          return {
            id: rfn.id,
            type: data.type || hw?.type || '',
            name: data.name || hw?.name || '',
            x: rfn.position.x,
            y: rfn.position.y,
            power_draw: Number(data.power_draw ?? hw?.power_draw ?? 0) || 0,
            ip: data.ip || hw?.ip || '',
            mac_address: data.mac_address || hw?.mac_address || '',
            details: data.details || hw?.details || {},
            vms: data.vms || hw?.vms || [],
            internal_components: data.internal_components || hw?.internal_components || [],
            parent_id: hw?.parent_id || undefined,
          };
        });

        const edgesPayload = state.edges.map(e => {
          const power = e.data?.connection_type === 'power';
          return {
            source: e.source,
            source_handle: e.sourceHandle || '',
            target: e.target,
            target_handle: e.targetHandle || '',
            type: (e.data?.connection_type as string) || 'ethernet',
            speed: power ? '' : (e.data?.speed as string) || '1 GbE',
            subnet: power ? '' : (e.data?.subnet as string) || '',
            wireless_standard: power ? '' : (e.data?.wireless_standard as string) || '',
            direction: power ? 'auto' : (e.data?.direction as string) || 'auto',
            bends: [...(bendsOfEdge(e) ?? [])],
          };
        });

        const validNodeIDs = new Set(nodesPayload.map(n => n.id));
        const sanitizedEdgesPayload = edgesPayload.filter(
          e => validNodeIDs.has(e.source) && validNodeIDs.has(e.target),
        );

        return {
          kind: state.buildKind,
          // An untouched plan is not sent, so the server keeps what it has.
          ...(Object.keys(state.gamingPlan).length > 0 ? { gaming_plan: state.gamingPlan } : {}),
          nodes: nodesPayload,
          edges: sanitizedEdgesPayload,
          services: [],
          settings: state.buildSettings,
        };
      },
      };
    },
    {
      // Only which project is open survives a reload. Its canvas is read from
      // the server again: a copy kept here would be shown, and trusted, long
      // after it stopped being true.
      name: WORKSPACE_STORAGE_KEY,
      storage: workspaceStorage,
      partialize: state => ({
        currentBuildId: state.currentBuildId,
        projectName: state.projectName,
        buildKind: state.buildKind,
      }),
    },
  ),
);

// Earlier versions kept a whole canvas under this key.
try {
  localStorage.removeItem(LEGACY_STORAGE_KEY);
} catch {
  // Storage can be unavailable (private mode); nothing to clean up then.
}
