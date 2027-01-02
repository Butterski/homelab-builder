import { simplifyRoute } from '../layout/route';
import type { Point } from '../layout/types';
import { dependsOn, routeAround, runsNear, type CableEnd } from './around';
import { bentRoute } from './bends';
import { BoxGrid, type Box } from './box-grid';
import { LanePass, type LaneCable } from './lanes';

/** A cable to route. */
export interface RouterCable {
  /** The same for as long as the cable joins the same two ports (`cableKey`). An edge id will not do: every save makes new ones. */
  key: string;
  /** The two ports it joins. */
  ports: readonly [string, string];
  a: CableEnd;
  b: CableEnd;
  /** Corners the user set, where they are on the canvas. */
  corners?: readonly Point[];
  /** The bundle it may join (`bundleIds`). Without one it has a lane of its own. */
  bundle?: string;
}

/** The key of the cable between two ports. */
export const cableKey = (ports: readonly [string, string]) => ports.join('>');

/** What the router remembers of a cable: its way before lanes. */
interface Known {
  cable: RouterCable;
  points: readonly Point[];
  reach: number;
  held: boolean;
  trunk: string | null;
  /** False once a card that could have changed the way has moved. */
  settled: boolean;
}

const sameEnd = (a: CableEnd, b: CableEnd) => a.x === b.x && a.y === b.y && a.side === b.side && a.box === b.box && a.width === b.width;
const samePoints = (a: readonly Point[] | undefined, b: readonly Point[] | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((point, i) => point.x === b[i].x && point.y === b[i].y));
const samePlace = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Routes all cables of one canvas: each around the cards, then side by side
 * where they share a way. One router belongs to one canvas and remembers what
 * it did, so dragging a card costs what the card touches and not what is on
 * the canvas.
 *
 * While a card is dragged, a cable it does not run into keeps its way, also
 * where a shorter one has opened. Once the drag ends every way is what it would
 * be on a canvas just opened: what is drawn never depends on what was moved
 * before.
 */
export class CableRouter {
  private known = new Map<string, Known>();
  private boxes = new Map<string, Box>();
  private grid = new BoxGrid([]);
  private readonly passes = [new LanePass('x'), new LanePass('y'), new LanePass('x')];
  private readonly simplified = new WeakMap<readonly Point[], readonly Point[]>();

  /** The corners of each cable, by key. A cable that did not change gets the same array as before. */
  route(cables: readonly RouterCable[], boxes: readonly Box[], moving = false): Map<string, readonly Point[]> {
    const moved = this.follow(boxes);
    const uses = new Map<string, number>();
    for (const { ports } of cables) for (const port of ports) uses.set(port, (uses.get(port) ?? 0) + 1);
    const known = new Map<string, Known>();
    let laned: LaneCable[] = cables.map(cable => {
      const trunk = cable.ports.find(port => (uses.get(port) ?? 0) > 1) ?? null;
      const last = this.known.get(cable.key);
      const own = last && last.trunk === trunk && this.stillHolds(last, cable, moved, moving) ? last : this.wayOf(cable, trunk, last);
      known.set(cable.key, own);
      return { key: cable.key, points: own.points, held: own.held, trunk, bundle: cable.bundle ?? null };
    });
    this.known = known;
    for (const pass of this.passes) laned = pass.apply(laned, this.grid, moved);
    return new Map(laned.map(({ key, points }) => [key, this.simplify(points)]));
  }

  /** Takes over where the cards stand now. Returns those that moved, where they were and where they are. */
  private follow(boxes: readonly Box[]): Box[] {
    const moved: Box[] = [];
    const now = new Map(boxes.map(box => [box.id, box]));
    for (const box of boxes) {
      const last = this.boxes.get(box.id);
      if (last && samePlace(last, box)) continue;
      moved.push(box);
      if (last) moved.push(last);
    }
    for (const [id, last] of this.boxes) if (!now.has(id)) moved.push(last);
    if (moved.length > 0) this.grid = new BoxGrid(boxes);
    this.boxes = now;
    return moved;
  }

  private stillHolds(last: Known, cable: RouterCable, moved: readonly Box[], moving: boolean): boolean {
    if (!sameEnd(last.cable.a, cable.a) || !sameEnd(last.cable.b, cable.b) || !samePoints(last.cable.corners, cable.corners)) {
      return false;
    }
    if (last.held) return true;
    if (last.settled && moved.some(box => dependsOn(cable.a, cable.b, last.reach, box))) last.settled = false;
    return last.settled || (moving && !moved.some(box => runsNear(last.points, box)));
  }

  private wayOf(cable: RouterCable, trunk: string | null, last: Known | undefined): Known {
    const bent = cable.corners && bentRoute(cable.a, cable.b, cable.corners);
    // Cables of one port have to start at the same point, so none of them is straightened past it.
    const ends = [cable.a, cable.b].map(end => (trunk ? { ...end, width: 0 } : end));
    const way = bent ? { points: bent, reach: 0 } : routeAround(ends[0], ends[1], this.grid);
    // The same way keeps its array, so the lanes it is in need not be worked out again.
    const points = last && samePoints(last.points, way.points) ? last.points : way.points;
    return { cable, points, reach: way.reach, held: !!bent, trunk, settled: true };
  }

  private simplify(points: readonly Point[]): readonly Point[] {
    let simple = this.simplified.get(points);
    if (!simple) {
      simple = simplifyRoute([...points]);
      this.simplified.set(points, simple);
    }
    return simple;
  }
}
