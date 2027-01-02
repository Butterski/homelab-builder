import type { Point } from '../layout/types';
import type { Box, BoxGrid } from './box-grid';
import { bundleWidth, CLEAR, PITCH, STUB } from './distances';

// Cables that share a way are put side by side, each in a lane of its own, in
// the order that makes them cross least. One pass handles the runs along one
// axis; router.ts makes three.

/** Lanes closer than this read as one line: a channel too narrow for it is left crowded. */
const MIN_PITCH = 2;
/** Lanes are pressed together down to this share of their pitch before their order is given up. */
const CROWDED = 0.6;
/** A run is never moved further than this. */
const FURTHEST = 400;
/** Two runs whose ends are this close are kept apart as if they met. */
const END_GAP = 4;
/** Further apart than this many lanes, two runs do not share a channel. */
const CHANNEL_LANES = 3;
/** How near its end another cable may turn without counting as a full crossing. */
const CORNER = 2;
/** Two runs cross no more often than this; two bundles count as if. */
const MOST_CROSSINGS = 6;
/** Outweighs every crossing two runs can have. */
const SETTLED = 9;

/** A straight run of one cable. `at` is where it lies across its axis, `from` and `to` how far it reaches along it. */
interface Run {
  cable: string;
  /** The corner it ends at: it joins `points[index - 1]` and `points[index]`. */
  index: number;
  trunk: string | null;
  bundle: string | null;
  at: number;
  from: number;
  to: number;
  /** Where the cable goes on at each end: -1 towards smaller `at`, 1 towards larger, 0 into a port. */
  fromTurn: number;
  toTurn: number;
  /** How far it may be moved; both equal to `at` for a run that is fixed. */
  min: number;
  max: number;
  /** Its lane. */
  placed: number;
  /** The runs it was last placed with. */
  channel: readonly Run[] | null;
  /** In a run that stands for a bundle: the runs in it, and half its thickness. */
  mates?: readonly Run[];
  half?: number;
}

/** A cable as a pass takes it: its corners, and whether they may be moved. */
export interface LaneCable {
  key: string;
  points: readonly Point[];
  held: boolean;
  /** A port it shares with other cables: the radio of an access point. They run on one line and branch off it. */
  trunk: string | null;
  /** Runs of one bundle that share a line stay on one line. Null to give every cable a lane. */
  bundle: string | null;
}

const isFixed = (run: Run) => run.min === run.max;
const overlap = (a: Run, b: Run) => a.from < b.to + END_GAP && b.from < a.to + END_GAP;
const meet = (a: Run, b: Run) => overlap(a, b) && (a.trunk === null || a.trunk !== b.trunk);
/** Two runs of one bundle on one line. */
const areMates = (a: Run, b: Run) => a.bundle !== null && a.bundle === b.bundle && Math.abs(a.at - b.at) < 0.01 && overlap(a, b);

/**
 * Puts one run in the place of those that share a line and a bundle. Takes and
 * returns runs sorted by `at`, then by `from`.
 */
function asBundles(runs: readonly Run[]): readonly Run[] {
  if (runs.every(run => run.bundle === null)) return runs;
  const groups: Run[][] = [];
  for (const run of runs) {
    const own = groups.find(group => group.some(mate => areMates(mate, run)));
    if (own) own.push(run);
    else groups.push([run]);
  }
  return groups.map(mates => {
    if (mates.length === 1) return mates[0];
    const min = Math.max(...mates.map(run => run.min));
    const max = Math.min(...mates.map(run => run.max));
    const half = bundleWidth(mates.length) / 2;
    // A bundle keeps its edge, not its middle, clear of what its cables keep clear of.
    const middle = (min + max) / 2;
    return {
      ...mates[0],
      from: Math.min(...mates.map(run => run.from)),
      to: Math.max(...mates.map(run => run.to)),
      min: min === max ? min : Math.min(min + half, middle),
      max: min === max ? max : Math.max(max - half, middle),
      mates,
      half,
    };
  });
}

/** What it costs, in crossings, to put `a` on the smaller side of `b`. */
function costBefore(a: Run, b: Run): number {
  if (a.mates || b.mates) {
    let sum = 0;
    for (const own of a.mates ?? [a]) for (const other of b.mates ?? [b]) sum += costBefore(own, other);
    return sum;
  }
  let cost = 0;
  /** A cable that turns towards `other` at `x` crosses it, or ends on its end. */
  const turning = (x: number, other: Run) => {
    if (x <= other.from - CORNER || x >= other.to + CORNER) return;
    cost += x > other.from + CORNER && x < other.to - CORNER ? 1 : 1.5;
  };
  if (a.fromTurn > 0) turning(a.from, b);
  if (a.toTurn > 0) turning(a.to, b);
  if (b.fromTurn < 0) turning(b.from, a);
  if (b.toTurn < 0) turning(b.to, a);
  return cost;
}

/**
 * Which of two runs comes first where there is no choice: above zero for `a`.
 * The cards may leave only one way round. A run at a port stays where it is,
 * and another one stays on its side of it, if there is room for a lane there.
 */
function settledOrder(a: Run, b: Run): number | null {
  const [aFirst, bFirst] = [b.max - a.min, a.max - b.min];
  if (aFirst < 0 || bFirst < 0) return aFirst < bFirst ? -SETTLED : SETTLED;
  if ((!isFixed(a) && !isFixed(b)) || Math.abs(a.at - b.at) <= 1) return null;
  if (aFirst < MIN_PITCH * 2 || bFirst < MIN_PITCH * 2) return aFirst < bFirst ? -SETTLED : SETTLED;
  return a.at < b.at ? SETTLED : -SETTLED;
}

/**
 * Runs in the order of their lanes, from what crosses least; `before[i]` are
 * those that must lie ahead of run `i`. The runs in `early` go first wherever
 * they can, whatever that crosses.
 */
function orderOf(runs: readonly Run[], early: ReadonlySet<number>): { order: number[]; before: number[][] } {
  const count = runs.length;
  const wanted: Array<Array<{ then: number; weight: number }>> = runs.map(() => []);
  const incoming = new Array<number>(count).fill(0);
  const outgoing = new Array<number>(count).fill(0);
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const [a, b] = [runs[i], runs[j]];
      if (!meet(a, b)) continue;
      // Above zero: `a` comes first.
      let better = Math.max(-MOST_CROSSINGS, Math.min(MOST_CROSSINGS, costBefore(b, a) - costBefore(a, b)));
      if (early.has(i) !== early.has(j)) better = early.has(i) ? SETTLED : -SETTLED;
      better = settledOrder(a, b) ?? better;
      // The runs are sorted, so equal ones keep their order.
      if (better === 0) better = 0.01;
      const [first, then, weight] = better > 0 ? [i, j, better] : [j, i, -better];
      wanted[first].push({ then, weight });
      outgoing[first] += weight;
      incoming[then] += weight;
    }
  }
  const order: number[] = [];
  const left = new Set(runs.keys());
  while (left.size > 0) {
    let best = -1;
    let least = Infinity;
    for (const i of left) {
      // Nothing left that wants to be ahead of it, else the one that least is.
      const score = incoming[i] > 1e-6 ? incoming[i] * 1000 - outgoing[i] : -1e9 - outgoing[i];
      if (score < least) [best, least] = [i, score];
    }
    left.delete(best);
    order.push(best);
    for (const { then, weight } of wanted[best]) incoming[then] -= weight;
  }
  const before: number[][] = runs.map(() => []);
  order.forEach((i, rank) => {
    for (let earlier = 0; earlier < rank; earlier++) if (meet(runs[i], runs[order[earlier]])) before[i].push(order[earlier]);
  });
  return { order, before };
}

/** Gives each run of a channel its lane, `pitch` apart or as far as there is room. */
function placeChannel(channel: readonly Run[], pitch: number): void {
  for (const run of channel) run.placed = run.at;
  if (channel.length < 2) return;
  const runs = asBundles(channel);
  const halfOf = (i: number) => runs[i].half ?? 0;
  const first = Math.min(...runs.map(run => run.at));
  const early = new Set<number>();
  let { order, before } = orderOf(runs, early);
  for (let gap = pitch; ; ) {
    const place = new Array<number>(runs.length).fill(0);
    const late: number[] = [];
    for (const i of order) {
      const run = runs[i];
      place[i] = run.at;
      if (isFixed(run)) continue;
      place[i] = Math.max(run.min, first, Math.min(run.at, run.max));
      for (const ahead of before[i]) place[i] = Math.max(place[i], place[ahead] + gap + halfOf(ahead) + halfOf(i));
      if (place[i] > run.max && !early.has(i)) late.push(i);
    }
    // And back: a run that would leave its room pushes those ahead of it.
    const limit = runs.map(run => run.max);
    let fits = true;
    for (const i of order.toReversed()) {
      place[i] = Math.min(place[i], limit[i]);
      if (place[i] < runs[i].min - 0.01) fits = false;
      for (const ahead of before[i]) limit[ahead] = Math.min(limit[ahead], place[i] - gap - halfOf(ahead) - halfOf(i));
    }
    if (!fits && gap >= MIN_PITCH) {
      if (gap > pitch * CROWDED || late.length === 0) {
        gap *= 0.8;
        continue;
      }
      // One run with little room behind many others would press all of them
      // together. It goes ahead of them instead: a crossing is easier to
      // follow than lines that touch.
      for (const i of late) early.add(i);
      ({ order, before } = orderOf(runs, early));
      gap = pitch;
      continue;
    }
    runs.forEach((run, i) => {
      if (isFixed(run)) return;
      const placed = Math.min(run.max, Math.max(run.min, place[i]));
      for (const mate of run.mates ?? [run]) mate.placed = placed;
    });
    return;
  }
}

/** What a pass remembers of a cable. */
interface Laned {
  cable: LaneCable;
  runs: Run[];
  result: readonly Point[];
}

/**
 * Moves every free run along one axis into a lane. It remembers what it did:
 * a channel whose runs are the same objects as last time is not worked out
 * again, and a cable none of whose runs moved gets the same array of points.
 */
export class LanePass {
  private known = new Map<string, Laned>();
  private readonly along: 'x' | 'y';
  private readonly across: 'x' | 'y';
  private readonly pitch: number;

  constructor(along: 'x' | 'y', pitch = PITCH) {
    this.along = along;
    this.across = along === 'x' ? 'y' : 'x';
    this.pitch = pitch;
  }

  /** `moved` holds every card that stands elsewhere than in the last call, where it was and where it is. */
  apply(cables: readonly LaneCable[], boxes: BoxGrid, moved: readonly Box[]): LaneCable[] {
    const known = new Map<string, Laned>();
    const runs: Run[] = [];
    for (const cable of cables) {
      const last = this.known.get(cable.key);
      const same =
        last &&
        last.cable.points === cable.points &&
        last.cable.held === cable.held &&
        last.cable.trunk === cable.trunk &&
        last.cable.bundle === cable.bundle &&
        !last.runs.some(run => this.isTouched(run, moved));
      const laned = same
        ? last
        : { cable, runs: this.runsOf(cable, boxes), result: cable.points };
      known.set(cable.key, laned);
      for (const run of laned.runs) runs.push(run);
    }
    this.known = known;
    runs.sort((a, b) => a.at - b.at || a.from - b.from || (a.cable < b.cable ? -1 : a.cable > b.cable ? 1 : a.index - b.index));
    const placedAgain = new Set<string>();
    for (const channel of this.channelsOf(runs)) {
      const last = channel[0].channel;
      if (last && last.length === channel.length && channel.every((run, i) => run === last[i])) continue;
      placeChannel(channel, this.pitch);
      for (const run of channel) {
        run.channel = channel;
        placedAgain.add(run.cable);
      }
    }
    return cables.map(cable => {
      const laned = known.get(cable.key) as Laned;
      if (placedAgain.has(cable.key)) laned.result = this.withLanes(laned);
      return laned.result === cable.points ? cable : { ...cable, points: laned.result };
    });
  }

  /** The runs of a cable along this axis, with the room each has between the cards. */
  private runsOf({ key, points, held, trunk, bundle }: LaneCable, boxes: BoxGrid): Run[] {
    const { along, across } = this;
    const runs: Run[] = [];
    for (let index = 1; index < points.length; index++) {
      const [p, q] = [points[index - 1], points[index]];
      if (Math.abs(p[across] - q[across]) > 0.01) continue;
      const turn = (corner: Point, beyond: Point | undefined) => (beyond ? Math.sign(beyond[across] - corner[across]) : 0);
      const turns = [turn(p, points[index - 2]), turn(q, points[index + 1])];
      const [fromTurn, toTurn] = p[along] <= q[along] ? turns : turns.reverse();
      const at = p[across];
      const run: Run = {
        cable: key,
        index,
        trunk,
        bundle: held ? null : bundle,
        at,
        from: Math.min(p[along], q[along]),
        to: Math.max(p[along], q[along]),
        fromTurn,
        toTurn,
        min: at,
        max: at,
        placed: at,
        channel: null,
      };
      // The runs at the two ports, and those of a cable bent by hand, stay.
      if (index > 1 && index < points.length - 1 && !held) this.giveRoom(run, points, boxes);
      runs.push(run);
    }
    return runs;
  }

  /** How far a run may be moved: up to the cards on either side, and not onto the stub of a port it hangs on. */
  private giveRoom(run: Run, points: readonly Point[], boxes: BoxGrid): void {
    const { along, across } = this;
    const [size, depth] = along === 'x' ? (['width', 'height'] as const) : (['height', 'width'] as const);
    let min = run.at - FURTHEST;
    let max = run.at + FURTHEST;
    const near =
      along === 'x' ? boxes.near(run.from - CLEAR, min, run.to + CLEAR, max) : boxes.near(min, run.from - CLEAR, max, run.to + CLEAR);
    for (const box of near) {
      if (box[along] - CLEAR >= run.to || box[along] + box[size] + CLEAR <= run.from) continue;
      if (box[across] + box[depth] <= run.at + 0.01) min = Math.max(min, box[across] + box[depth] + CLEAR);
      else if (box[across] >= run.at - 0.01) max = Math.min(max, box[across] - CLEAR);
    }
    const keepStub = (port: Point, length: number) => {
      if (run.at > port[across]) min = Math.max(min, port[across] + length);
      else if (run.at < port[across]) max = Math.min(max, port[across] - length);
    };
    if (run.index === 2) keepStub(points[0], STUB);
    if (run.index === points.length - 2) keepStub(points[points.length - 1], STUB);
    run.min = Math.min(min, run.at);
    run.max = Math.max(max, run.at);
  }

  /** Whether a card that moved can change the room of a run. */
  private isTouched(run: Run, moved: readonly Box[]): boolean {
    const { along, across } = this;
    const [size, depth] = along === 'x' ? (['width', 'height'] as const) : (['height', 'width'] as const);
    return moved.some(
      box =>
        box[along] - CLEAR < run.to &&
        box[along] + box[size] + CLEAR > run.from &&
        box[across] < run.at + FURTHEST &&
        box[across] + box[depth] > run.at - FURTHEST,
    );
  }

  /** Sorted runs in groups that could meet: side by side, and no more than a few lanes apart. */
  private channelsOf(runs: readonly Run[]): Run[][] {
    const group = runs.map((_, i) => i);
    const rootOf = (i: number): number => {
      while (group[i] !== i) {
        group[i] = group[group[i]];
        i = group[i];
      }
      return i;
    };
    for (let i = 0; i < runs.length; i++) {
      for (let j = i + 1; j < runs.length && runs[j].at - runs[i].at < CHANNEL_LANES * this.pitch; j++) {
        if (meet(runs[i], runs[j]) || areMates(runs[i], runs[j])) group[rootOf(j)] = rootOf(i);
      }
    }
    const channels = new Map<number, Run[]>();
    runs.forEach((run, i) => {
      const root = rootOf(i);
      const channel = channels.get(root);
      if (channel) channel.push(run);
      else channels.set(root, [run]);
    });
    return [...channels.values()];
  }

  /** The cable's corners with its runs in their lanes: the array it had when nothing moved. */
  private withLanes({ cable, runs, result }: Laned): readonly Point[] {
    const { across } = this;
    const moved = cable.points.map(point => ({ ...point }));
    for (const run of runs) {
      moved[run.index - 1][across] = run.placed;
      moved[run.index][across] = run.placed;
    }
    const isSame = result.length === moved.length && result.every((point, i) => point.x === moved[i].x && point.y === moved[i].y);
    return isSame ? result : moved;
  }
}
