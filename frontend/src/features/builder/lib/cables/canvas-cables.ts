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
import { bundleIds, bundlesOf, byBundle, type BundlePiece, type Solo } from './bundles';
import { cutsOf, pathOf, type Cut, type LaidCable } from './drawing';
import { EXIT_PITCH } from './distances';
import { spreadExits } from './exits';
import { cableFacts, cableLook, portAddress, type CableLook } from './look';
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
  /** The card or rack it comes out of. */
  box: string;
  /** The device and port at the other end. */
  far: string;
  farPort: string;
  /** The address set on this port of a router or firewall. */
  address: string;
}

/** A piece of a bundle, drawn with the first of its cables. */
export interface DrawnBundle {
  path: string;
  /** The same line without holes. */
  whole: string;
  width: number;
  color: string;
  /** The cables in it, by key. */
  cables: readonly string[];
}

/** A line of what is shown over the cables. */
export interface LitLine {
  key: string;
  d: string;
  look: Pick<CableLook, 'color' | 'width' | 'dash' | 'round'>;
}

export interface DrawnCable {
  /** The id React Flow knows it by: another one after every save. */
  id: string;
  /** The same for as long as it joins the same two ports. */
  key: string;
  look: CableLook;
  /** Its line where it runs on its own, with a hole where another cable lies over it. */
  path: string;
  /** Where it takes the pointer: the same line without holes. */
  hit: string;
  /** The bundles drawn with it. */
  bundles: readonly DrawnBundle[];
  /** Its line from end to end. */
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
export type Trace = { cable: string } | { cables: readonly string[] } | { port: string } | { device: string };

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

/** What a cable is drawn of: its own pieces, and those of the bundles it is the first in. */
interface Parts {
  solos: readonly (LaidCable | Solo)[];
  pieces: readonly TintedPiece[];
}
type TintedPiece = BundlePiece & { color: string };
const NO_PARTS: Parts = { solos: [], pieces: [] };
const sameList = <T>(a: readonly T[], b: readonly T[]) => a === b || (a.length === b.length && a.every((entry, i) => entry === b[i]));

/** The corners of a bundle are rounder than those of a cable, or its inner edge would fold. */
const roundnessOf = (width: number) => Math.max(7, width * 0.75);
/** How much of its colour a bundle has, in percent: the cables that come out of it stand out. */
const BUNDLE_TINT = 55;
/** A piece shorter than this is plain: right under a hub the cables in it change with every port. */
const SHORTEST_TINTED = 80;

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
  private racked: { plans: readonly Plan[]; bundles: ReadonlyArray<string | undefined>; pitch: number; legs: Map<Plan, Legged> } = {
    plans: [],
    bundles: [],
    pitch: 0,
    legs: new Map(),
  };
  /** The bundle each cable may join; empty unless cables are drawn in bundles. */
  private bundles: ReadonlyMap<string, string> = new Map();
  /** How each cable looks, by key, for the bundle it is in. */
  private looks: ReadonlyMap<string, CableLook> = new Map();
  /** What the cables of each bundle were taken apart into. */
  private apart = new Map<string, { cables: readonly LaidCable[]; parts: ReadonlyMap<string, Parts> }>();
  /** What each drawn cable was made of, to tell whether it has to be made again. */
  private readonly made = new WeakMap<
    DrawnCable,
    { plan: Plan; legged: Legged; points: readonly Point[]; laid: LaidCable; parts: Parts; cuts: ReadonlyArray<readonly Cut[]> }
  >();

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

    this.bundles =
      this.mode === 'bundles'
        ? bundleIds([...plans.values()], ({ edge, inside }) => (inside === null ? cableFacts(edge.data).kind : null))
        : new Map();
    this.looks = new Map(this.mode === 'bundles' ? [...plans.values()].map(({ key, look }) => [key, look]) : []);
    const legs = this.legsOf([...plans.values()]);
    const inputs: RouterCable[] = [];
    for (const plan of plans.values()) {
      if (plan.inside !== null) continue;
      const { a, b } = legs.get(plan) ?? plan;
      const [from, to] = plan.key.split('>') as [string, string];
      inputs.push({ key: plan.key, ports: [from, to], a, b, corners: this.cornersFor(plan), bundle: this.bundles.get(plan.key) });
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
    const parts = this.partsOf(plans, laid);
    const cuts = cutsOf([...parts.values()].flatMap(({ solos, pieces }) => [...solos, ...pieces]));

    const cables = new Map<string, DrawnCable>();
    let changed = before.size !== plans.size;
    for (const [id, plan] of plans) {
      const last = before.get(id);
      const line = laid.get(id);
      const legged = legs.get(plan) ?? plan;
      const points = routes.get(plan.key) ?? [];
      const mine = parts.get(id) ?? NO_PARTS;
      const own = [...mine.solos, ...mine.pieces].map(({ key }) => cuts.get(key) ?? NO_CUTS);
      const made = this.madeOf(last);
      if (
        last &&
        made &&
        made.plan === plan &&
        made.laid === line &&
        sameList(made.parts.solos, mine.solos) &&
        sameList(made.parts.pieces, mine.pieces) &&
        made.cuts.every((entry, i) => sameCuts(entry, own[i]))
      ) {
        cables.set(id, last);
        continue;
      }
      changed = true;
      const cable = this.drawn(id, plan, legged, points, line, mine, own);
      if (line) this.made.set(cable, { plan, legged, points, laid: line, parts: mine, cuts: own });
      cables.set(id, cable);
    }
    if (!changed) return;
    this.store.setState(({ trace }) => ({ cables, traced: this.tracedBy(trace, cables) }));
  }

  private madeOf(cable: DrawnCable | undefined) {
    return cable && this.made.get(cable);
  }

  /** What each cable is drawn of, by id: itself, or the pieces of it that are in no bundle and the bundles it comes first in. */
  private partsOf(plans: ReadonlyMap<string, Plan>, laid: ReadonlyMap<string, LaidCable>): Map<string, Parts> {
    if (this.mode !== 'bundles') return new Map([...laid].map(([id, line]) => [id, { solos: [line], pieces: [] }]));
    const ids = new Map([...laid].map(([id, { key }]) => [key, id]));
    const isBent = ({ key }: LaidCable) => {
      const plan = plans.get(ids.get(key) ?? '');
      return !!plan && !!this.cornersFor(plan);
    };
    const apart: typeof this.apart = new Map();
    const all = new Map<string, Parts>();
    for (const [bundle, cables] of byBundle(laid.values(), this.bundles, isBent)) {
      const last = this.apart.get(bundle);
      let parts = last?.parts;
      if (!parts || !last || !sameList(last.cables, cables)) {
        const { solos, pieces } = bundlesOf(cables);
        parts = new Map(
          cables.map(({ key }) => {
            const now: Parts = {
              solos: solos.get(key) ?? [],
              pieces: (pieces.get(key) ?? []).map(piece => ({ ...piece, color: colorOf(piece, this.looks) })),
            };
            // One cable of a bundle has moved: what it leaves as it was is not drawn again.
            const before = last?.parts.get(key);
            return [key, before && sameParts(before, now) ? before : now];
          }),
        );
      }
      apart.set(bundle, { cables, parts });
      for (const [key, own] of parts) all.set(ids.get(key)!, own);
    }
    this.apart = apart;
    return all;
  }

  /** The lines that show some of the cables over the others; what runs in one bundle is one line there as well. */
  linesOf(shown: readonly DrawnCable[]): LitLine[] {
    if (this.mode !== 'bundles' || shown.length < 2) return shown.map(({ id, whole, look }) => ({ key: id, d: whole, look }));
    const looks = new Map(shown.map(({ key, look }) => [key, look]));
    const laid = shown.flatMap(cable => this.madeOf(cable)?.laid ?? []);
    const bent = new Set(shown.flatMap(({ key, bent: isBent }) => (isBent ? [key] : [])));
    const thick: LitLine[] = [];
    const thin: LitLine[] = shown.flatMap(cable => (cable.inside ? [{ key: cable.id, d: cable.whole, look: cable.look }] : []));
    for (const group of byBundle(laid, this.bundles, ({ key }) => bent.has(key)).values()) {
      const { solos, pieces } = bundlesOf(group);
      for (const piece of [...pieces.values()].flat()) {
        thick.push({
          key: piece.key,
          d: pathOf(piece.points, [], roundnessOf(piece.width)),
          look: { color: colorOf(piece, looks), width: piece.width },
        });
      }
      for (const [key, own] of solos) thin.push({ key, d: own.map(({ points }) => pathOf(points)).join(''), look: looks.get(key)! });
    }
    return [...thick, ...thin];
  }

  /** The ids of cables, by key. */
  idsOf(keys: readonly string[]): string[] {
    const wanted = new Set(keys);
    return [...this.store.getState().cables.values()].flatMap(({ id, key }) => (wanted.has(key) ? [id] : []));
  }

  /** The legs of the cables that end in racks: spread where several leave at one height. */
  private legsOf(all: readonly Plan[]): Map<Plan, Legged> {
    const plans = all.filter(plan => plan.from.length > 0 || plan.to.length > 0);
    // A tag needs the height of a line of text, a lane only that of a few pixels.
    const pitch = this.mode === 'tags' ? TAG_PITCH : EXIT_PITCH;
    const bundles = plans.map(({ key }) => this.bundles.get(key));
    const last = this.racked;
    if (pitch === last.pitch && sameList(plans, last.plans) && sameList(bundles, last.bundles)) return last.legs;
    const copies = plans.map(plan => ({
      a: { ...plan.a },
      b: { ...plan.b },
      from: plan.from.map(point => ({ ...point })),
      to: plan.to.map(point => ({ ...point })),
    }));
    spreadExits(copies, pitch, bundles);
    const legs = new Map<Plan, Legged>();
    plans.forEach((plan, i) => {
      const before = last.legs.get(plan);
      const now = copies[i];
      legs.set(plan, before && sameRoute(before.from, now.from) && sameRoute(before.to, now.to) ? before : now);
    });
    this.racked = { plans, bundles, pitch, legs };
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
    { solos, pieces }: Parts,
    cuts: ReadonlyArray<readonly Cut[]>,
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
      box: end.box,
      far: nameOf(farCard),
      farPort: handleName(farCard.data.type as HardwareType, farHandle),
      address: look.power ? '' : portAddress(card.data, handle),
    });
    const whole = inside ?? pathOf(line?.points ?? []);
    const isWhole = solos.length === 1 && solos[0] === line;
    return {
      id,
      key: plan.key,
      look,
      path: inside ?? (isWhole && cuts[0].length === 0 ? whole : solos.map(({ points: own }, i) => pathOf(own, cuts[i])).join('')),
      hit: inside ?? (isWhole ? whole : solos.map(solo => pathOf('own' in solo ? solo.own : solo.points)).join('')),
      bundles: pieces.map((piece, i) => {
        const roundness = roundnessOf(piece.width);
        return {
          path: pathOf(piece.points, cuts[solos.length + i], roundness),
          whole: pathOf(piece.points, [], roundness),
          width: piece.width,
          color: `color-mix(in srgb, ${piece.color} ${BUNDLE_TINT}%, var(--background))`,
          cables: piece.cables,
        };
      }),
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
          : 'cables' in trace
            ? trace.cables.includes(key)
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

function sameParts(a: Parts, b: Parts): boolean {
  const sameLine = (m: LaidCable, n: LaidCable) => m.key === n.key && m.width === n.width && sameRoute(m.points, n.points);
  return (
    a.solos.length === b.solos.length &&
    a.pieces.length === b.pieces.length &&
    a.solos.every((solo, i) => sameLine(solo, b.solos[i])) &&
    a.pieces.every((piece, i) => sameLine(piece, b.pieces[i]) && piece.color === b.pieces[i].color && sameList(piece.cables, b.pieces[i].cables))
  );
}

/** The colour the cables of a piece have in common, else that of a plain cable. */
function colorOf({ cables, points, low }: BundlePiece, looks: ReadonlyMap<string, CableLook>): string {
  const color = looks.get(cables[0])?.color;
  const length = points.reduce((sum, { x, y }, i) => (i === 0 ? 0 : sum + Math.abs(x - points[i - 1].x) + Math.abs(y - points[i - 1].y)), 0);
  const isShared = color && (low || length >= SHORTEST_TINTED) && cables.every(key => looks.get(key)?.color === color);
  return isShared ? color : 'var(--cable)';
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
