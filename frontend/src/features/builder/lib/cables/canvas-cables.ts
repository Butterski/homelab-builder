import { Position, useReactFlowStoreApi, type Edge, type HandleBounds, type InternalNode, type ReactFlowStoreApi } from '@xyflow/react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { HardwareType } from '../../../../types';
import { outsideEnds, rackCablePath, rackRouteOf } from '../cable-path';
import { handleName } from '../interface-handles';
import { simplifyRoute } from '../layout/route';
import type { CableMode, Point, Side } from '../layout/types';
import { RACK_CABLE_KEY, type RackCable } from '../rack/cables';
import { isClassicRack } from '../rack/geometry';
import type { CableEnd } from './around';
import { bendsOfEdge } from './bend-data';
import { bendsOf, cornersOf } from './bends';
import type { Box } from './box-grid';
import { cutsOf, pathOf, type Cut, type LaidCable } from './drawing';
import { EXIT_PITCH } from './distances';
import { spreadExits } from './exits';
import { cableLook, portAddress, type CableLook } from './look';
import { CableRouter, cableKey, type RouterCable } from './router';
import { TAG_PITCH } from './tags';

// All cables of one canvas, worked out together. React Flow still draws one
// element per cable and keeps selection, the keyboard and deleting; each
// element takes its line from here (lane-edge.tsx), and the layer over them
// shows what is traced (cable-layer.tsx).
//
// It listens to React Flow's own stores instead of rendering with React, so
// the cables of a dragged card are in the same frame as the card.

/** One end of a cable, for its tag: where it is, and what is plugged in there. */
export interface DrawnEnd {
  device: string;
  /** The port it is on, as `device:handle`. */
  port: string;
  /** Width of the port; 0 where the cable comes out of a rack. */
  width: number;
  x: number;
  y: number;
  side: Side;
  /** The device and port at the other end. */
  far: string;
  farPort: string;
  /** The address set on this port of a router or firewall. */
  address: string;
}

export interface DrawnCable {
  /** The id React Flow knows it by: another one after every save. */
  id: string;
  /** The same for as long as it joins the same two ports. */
  key: string;
  look: CableLook;
  /** Its line, with a hole where another cable lies over it. */
  path: string;
  /** The same line without holes. */
  whole: string;
  /** The parts inside racks alone, for when only tags are drawn outside. */
  legs: string;
  /** Its corners outside racks; empty for a cable that stays inside one. */
  points: readonly Point[];
  /** Source and target. */
  ends: readonly [DrawnEnd, DrawnEnd];
  /** Both ends are in one rack: it runs in the rack's channels and is drawn by direct-edge.tsx. */
  inside: boolean;
  /** Its corners were set by hand. */
  bent: boolean;
}

/** What the pointer or the keyboard is on. Cables go by their key: ids change under the pointer when the build is saved. */
export type Trace = { cable: string } | { port: string } | { device: string };

export interface CableState {
  cables: ReadonlyMap<string, DrawnCable>;
  /** Ids of the cables that are selected, or whose device is. */
  marked: ReadonlySet<string>;
  trace: Trace | null;
  /** Ids of the cables that are traced. */
  traced: ReadonlySet<string>;
  /** The cable whose run is being pulled, and its corners so far. */
  bending: { key: string; corners: Point[] } | null;
  /** Where the selected cable was clicked: its buttons go there. */
  pressed: { key: string; at: Point; wheel?: boolean } | null;
}

const NONE: ReadonlySet<string> = new Set();

/** What the cables need of a card. Replaced by a new one when any of it changes. */
interface Placed {
  x: number;
  y: number;
  width: number;
  height: number;
  handles: InternalNode['internals']['handleBounds'];
  data: Record<string, unknown>;
  parentId: string | undefined;
  /** The card or rack its cables go around and end at. */
  box: string;
}

/** A cable before it is routed. */
interface Plan {
  edge: Edge;
  source: Placed;
  target: Placed;
  key: string;
  look: CableLook;
  a: CableEnd;
  b: CableEnd;
  from: readonly Point[];
  to: readonly Point[];
  /** The ports themselves; `a` and `b` are where it leaves a rack. */
  port: Point;
  farPort: Point;
  inside: string | null;
}

/** The parts of a plan that depend on the other cables of its racks. */
type Legged = Pick<Plan, 'a' | 'b' | 'from' | 'to'>;

const SIDES: Record<Position, Side> = {
  [Position.Top]: 'top',
  [Position.Bottom]: 'bottom',
  [Position.Left]: 'left',
  [Position.Right]: 'right',
};

/** Where a cable meets a port: the middle of its outer edge. */
function portAt(card: Placed, handle: string): { x: number; y: number; position: Position; width: number } | null {
  const find = (handles: HandleBounds[] | null | undefined) => handles?.find(entry => entry.id === handle);
  const port = find(card.handles?.source) ?? find(card.handles?.target);
  if (!port) return null;
  const x = card.x + port.x;
  const y = card.y + port.y;
  const { position, width, height } = port;
  if (position === Position.Top) return { x: x + width / 2, y, position, width };
  if (position === Position.Bottom) return { x: x + width / 2, y: y + height, position, width };
  return { x: position === Position.Left ? x : x + width, y: y + height / 2, position, width };
}

function planOf(edge: Edge, source: Placed, target: Placed): Plan | null {
  const sourceHandle = edge.sourceHandle || 'eth0';
  const targetHandle = edge.targetHandle || 'target-0';
  const from = portAt(source, sourceHandle);
  const to = portAt(target, targetHandle);
  if (!from || !to) return null;
  const route = rackRouteOf(edge.data?.[RACK_CABLE_KEY] as RackCable | undefined, {
    sourceHandle,
    targetHandle,
    sourceX: from.x,
    sourceY: from.y,
    targetX: to.x,
    targetY: to.y,
    sourceAt: source,
    targetAt: target,
  });
  const ends = route && !route.inside ? outsideEnds(route, from, to) : { source: from, target: to };
  const end = (at: { x: number; y: number; position: Position }, card: Placed, port: typeof from): CableEnd => ({
    x: at.x,
    y: at.y,
    side: SIDES[at.position],
    box: card.box,
    ...(at === port ? { width: port.width } : {}),
  });
  return {
    edge,
    source,
    target,
    key: cableKey([`${edge.source}:${sourceHandle}`, `${edge.target}:${targetHandle}`]),
    look: cableLook(edge, source.data, target.data),
    a: end(ends.source, source, from),
    b: end(ends.target, target, to),
    from: route && !route.inside ? (route.source?.points ?? []) : [],
    to: route && !route.inside ? (route.target?.points ?? []).toReversed() : [],
    port: { x: from.x, y: from.y },
    farPort: { x: to.x, y: to.y },
    inside: route?.inside ? rackCablePath(route, null).path : null,
  };
}

const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const sameRoute = (a: readonly Point[], b: readonly Point[]) => a === b || (a.length === b.length && a.every((point, i) => samePoint(point, b[i])));
const sameCuts = (a: readonly Cut[], b: readonly Cut[]) =>
  a === b || (a.length === b.length && a.every((cut, i) => cut.index === b[i].index && cut.at === b[i].at && cut.half === b[i].half));
const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(id => b.has(id));
const NO_CUTS: readonly Cut[] = [];

export class CanvasCables {
  readonly store = createStore<CableState>()(() => ({
    cables: new Map(),
    marked: NONE,
    trace: null,
    traced: NONE,
    bending: null,
    pressed: null,
  }));

  /** Stores the corners a user gave a cable, or takes them away. Absent on a canvas that is only looked at. */
  onBend?: (id: string, bends: Point[] | null) => void;

  private readonly flow: ReactFlowStoreApi;
  private readonly router = new CableRouter();
  private mode: CableMode = 'lanes';
  private edges: readonly Edge[] = [];
  private placed = new Map<string, Placed>();
  private boxes: Box[] = [];
  private moving = false;
  private bending: CableState['bending'] = null;
  private plans = new Map<string, Plan>();
  private racked: { plans: readonly Plan[]; pitch: number; legs: Map<Plan, Legged> } = { plans: [], pitch: 0, legs: new Map() };
  /** What each drawn cable was made of, to tell whether it has to be made again. */
  private readonly made = new WeakMap<DrawnCable, { plan: Plan; legged: Legged; points: readonly Point[]; laid: LaidCable; cuts: readonly Cut[] }>();

  constructor(flow: ReactFlowStoreApi) {
    this.flow = flow;
  }

  /** Follows the canvas until the returned function is called. */
  follow(mode: CableMode): () => void {
    this.mode = mode;
    this.edges = [];
    this.update();
    const stops = [this.flow.nodesStore.subscribe(this.update), this.flow.edgesStore.subscribe(this.update)];
    return () => stops.forEach(stop => stop());
  }

  /** Hands corners set by hand to `onBend` until the returned function is called. */
  takeBends(onBend: CanvasCables['onBend']): () => void {
    this.onBend = onBend;
    return () => {
      this.onBend = undefined;
    };
  }

  trace(trace: Trace | null): void {
    this.store.setState(state => ({ trace, traced: this.tracedBy(trace, state.cables) }));
  }

  /** Shows a cable through these corners until it is called with null. */
  bend(bending: CableState['bending']): void {
    this.store.setState({ bending });
    this.update();
  }

  /** `wheel` opens the choice of a medium there. */
  press(key: string, at: Point, wheel = false): void {
    this.store.setState({ pressed: { key, at, wheel } });
  }

  /** The corners of a cable as they are stored with it. */
  bendsFor(key: string, corners: readonly Point[]): Point[] {
    const plan = [...this.plans.values()].find(entry => entry.key === key);
    return plan ? bendsOf(plan.port, corners) : [];
  }

  private readonly update = (): void => {
    const { edges } = this.flow.edgesStore.getState();
    const { bending } = this.store.getState();
    const cardsChanged = this.readCards();
    if (cardsChanged || edges !== this.edges || bending !== this.bending) {
      this.bending = bending;
      this.drawAgain(edges);
    }
    this.edges = edges;
    this.mark(edges);
  };

  /** Takes over where the cards are. True when something a cable depends on has changed. */
  private readCards(): boolean {
    const lookup = this.flow.nodesStore.getState().nodeLookup;
    const placed = new Map<string, Placed>();
    let changed = lookup.size !== this.placed.size;
    let moving = false;
    for (const [id, node] of lookup) {
      if (node.dragging) moving = true;
      const { positionAbsolute, handleBounds } = node.internals;
      const width = node.measured.width ?? 0;
      const height = node.measured.height ?? 0;
      const parent = node.parentId ? lookup.get(node.parentId) : undefined;
      // A classic rack is a column of cards: each of them is a card to go around.
      const box = parent && !isClassicRack(parent.data.details) ? parent.id : id;
      let card = this.placed.get(id);
      if (
        !card ||
        card.x !== positionAbsolute.x ||
        card.y !== positionAbsolute.y ||
        card.width !== width ||
        card.height !== height ||
        card.handles !== handleBounds ||
        card.data !== node.data ||
        card.box !== box
      ) {
        card = { x: positionAbsolute.x, y: positionAbsolute.y, width, height, handles: handleBounds, data: node.data, parentId: node.parentId, box };
        changed = true;
      }
      placed.set(id, card);
    }
    // The end of a drag changes no card, and lets every cable take its shortest way.
    if (moving !== this.moving) changed = true;
    this.moving = moving;
    this.placed = placed;
    if (changed) {
      this.boxes = [];
      for (const [id, { x, y, width, height, box, data }] of placed) {
        if (box !== id || width === 0 || height === 0 || isClassicRack(data.details)) continue;
        this.boxes.push({ id, x, y, width, height });
      }
    }
    return changed;
  }

  private drawAgain(edges: readonly Edge[]): void {
    const plans = new Map<string, Plan>();
    const keys = new Set<string>();
    for (const edge of edges) {
      const source = this.placed.get(edge.source);
      const target = this.placed.get(edge.target);
      if (edge.hidden || !source || !target) continue;
      const last = this.plans.get(edge.id);
      const plan = last && last.edge === edge && last.source === source && last.target === target ? last : planOf(edge, source, target);
      if (!plan) continue;
      // A proposal may replace the cable between two ports: both are drawn.
      while (keys.has(plan.key)) plan.key += '+';
      keys.add(plan.key);
      plans.set(edge.id, plan);
    }
    this.plans = plans;

    const legs = this.legsOf([...plans.values()]);
    const inputs: RouterCable[] = [];
    for (const plan of plans.values()) {
      if (plan.inside !== null) continue;
      const { a, b } = legs.get(plan) ?? plan;
      const [from, to] = plan.key.split('>') as [string, string];
      inputs.push({ key: plan.key, ports: [from, to], a, b, corners: this.cornersFor(plan) });
    }
    const routes = this.router.route(inputs, this.boxes, this.moving);

    const before = this.store.getState().cables;
    const laid = new Map<string, LaidCable>();
    for (const [id, plan] of plans) {
      const points = routes.get(plan.key);
      if (!points) continue;
      const legged = legs.get(plan) ?? plan;
      const made = this.madeOf(before.get(id));
      laid.set(
        id,
        made && made.plan === plan && made.legged === legged && made.points === points
          ? made.laid
          : {
              key: plan.key,
              points: simplifyRoute([...legged.from, ...points, ...legged.to]),
              width: plan.look.width,
              low: plan.look.power,
              ports: [`${plan.edge.source}:${plan.edge.sourceHandle}`, `${plan.edge.target}:${plan.edge.targetHandle}`],
            },
      );
    }
    const cuts = cutsOf([...laid.values()]);

    const cables = new Map<string, DrawnCable>();
    let changed = before.size !== plans.size;
    for (const [id, plan] of plans) {
      const last = before.get(id);
      const line = laid.get(id);
      const legged = legs.get(plan) ?? plan;
      const points = routes.get(plan.key) ?? [];
      const own = cuts.get(plan.key) ?? NO_CUTS;
      const made = this.madeOf(last);
      if (last && made && made.plan === plan && made.laid === line && sameCuts(made.cuts, own)) {
        cables.set(id, last);
        continue;
      }
      changed = true;
      const cable = this.drawn(id, plan, legged, points, line, own);
      if (line) this.made.set(cable, { plan, legged, points, laid: line, cuts: own });
      cables.set(id, cable);
    }
    if (!changed) return;
    this.store.setState(({ trace }) => ({ cables, traced: this.tracedBy(trace, cables) }));
  }

  private madeOf(cable: DrawnCable | undefined) {
    return cable && this.made.get(cable);
  }

  /** The legs of the cables that end in racks: spread where several leave at one height. */
  private legsOf(all: readonly Plan[]): Map<Plan, Legged> {
    const plans = all.filter(plan => plan.from.length > 0 || plan.to.length > 0);
    // A tag needs the height of a line of text, a lane only that of a few pixels.
    const pitch = this.mode === 'tags' ? TAG_PITCH : EXIT_PITCH;
    const last = this.racked;
    if (pitch === last.pitch && plans.length === last.plans.length && plans.every((plan, i) => plan === last.plans[i])) return last.legs;
    const copies = plans.map(plan => ({
      a: { ...plan.a },
      b: { ...plan.b },
      from: plan.from.map(point => ({ ...point })),
      to: plan.to.map(point => ({ ...point })),
    }));
    spreadExits(copies, pitch);
    const legs = new Map<Plan, Legged>();
    plans.forEach((plan, i) => {
      const before = last.legs.get(plan);
      const now = copies[i];
      legs.set(plan, before && sameRoute(before.from, now.from) && sameRoute(before.to, now.to) ? before : now);
    });
    this.racked = { plans, pitch, legs };
    return legs;
  }

  private cornersFor({ key, edge, port }: Plan): readonly Point[] | undefined {
    if (this.bending?.key === key) return this.bending.corners;
    const bends = bendsOfEdge(edge);
    return bends && cornersOf(port, bends);
  }

  private drawn(
    id: string,
    plan: Plan,
    { a, b, from, to }: Legged,
    points: readonly Point[],
    line: LaidCable | undefined,
    cuts: readonly Cut[],
  ): DrawnCable {
    const { edge, source, target, look, inside } = plan;
    const sourceHandle = edge.sourceHandle || 'eth0';
    const targetHandle = edge.targetHandle || 'target-0';
    const nameOf = ({ data }: Placed) => String(data.name ?? data.label ?? '');
    const endAt = (
      end: CableEnd,
      [device, handle, card]: [string, string, Placed],
      [farHandle, farCard]: [string, Placed],
    ): DrawnEnd => ({
      device,
      port: `${device}:${handle}`,
      width: end.width ?? 0,
      x: end.x,
      y: end.y,
      side: end.side,
      far: nameOf(farCard),
      farPort: handleName(farCard.data.type as HardwareType, farHandle),
      address: look.power ? '' : portAddress(card.data, handle),
    });
    const whole = inside ?? pathOf(line?.points ?? []);
    return {
      id,
      key: plan.key,
      look,
      path: cuts.length > 0 ? pathOf(line?.points ?? [], cuts) : whole,
      whole,
      legs: inside ?? `${pathOf(from)}${pathOf(to)}`,
      points,
      ends: [
        endAt(a, [edge.source, sourceHandle, source], [targetHandle, target]),
        endAt(b, [edge.target, targetHandle, target], [sourceHandle, source]),
      ],
      inside: inside !== null,
      bent: !!this.cornersFor(plan),
    };
  }

  /** Takes over what is selected. */
  private mark(edges: readonly Edge[]): void {
    const lookup = this.flow.nodesStore.getState().nodeLookup;
    const marked = new Set<string>();
    for (const edge of edges) {
      if (edge.selected || lookup.get(edge.source)?.selected || lookup.get(edge.target)?.selected) marked.add(edge.id);
    }
    const before = this.store.getState().marked;
    if (!sameIds(before, marked)) this.store.setState({ marked: marked.size > 0 ? marked : NONE });
  }

  private tracedBy(trace: Trace | null, cables: ReadonlyMap<string, DrawnCable>): ReadonlySet<string> {
    if (!trace) return NONE;
    const ids = new Set<string>();
    for (const { id, key, ends } of cables.values()) {
      if (
        'cable' in trace
          ? key === trace.cable
          : 'port' in trace
            ? ends.some(end => end.port === trace.port)
            : ends.some(end => end.device === trace.device)
      ) {
        ids.add(id);
      }
    }
    return ids.size > 0 ? ids : NONE;
  }
}

const canvases = new WeakMap<ReactFlowStoreApi, CanvasCables>();

/** The cables of the canvas these stores belong to. */
function cablesOf(flow: ReactFlowStoreApi): CanvasCables {
  let cables = canvases.get(flow);
  if (!cables) {
    cables = new CanvasCables(flow);
    canvases.set(flow, cables);
  }
  return cables;
}

/** The cables of the canvas a component is in. */
export const useCanvasCables = (): CanvasCables => cablesOf(useReactFlowStoreApi());

/** A piece of what is drawn. `select` runs for every cable on every change, so it has to be cheap (pitfall 42). */
export const useCableState = <T>(select: (state: CableState) => T): T => useStore(useCanvasCables().store, select);
