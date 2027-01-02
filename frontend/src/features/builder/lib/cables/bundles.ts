import type { Medium, Point } from '../layout/types';
import { bundleWidth } from './distances';
import type { LaidCable } from './drawing';
import type { CableEnd } from './around';

// Cables of one device that run together are drawn as one thick cable, the way
// they are tied together in a real rack. Each comes out of it where it turns
// off to its own device.

/** How far a cable is drawn inside the bundle it comes out of: enough for its rounded corner. */
const OVERLAP = 14;

interface Ended {
  key: string;
  a: Pick<CableEnd, 'box'>;
  b: Pick<CableEnd, 'box'>;
}

/** What is tied together with what. A tunnel and a radio link are no cables. */
const TIED: Record<Medium, 'data' | 'power' | null> = { ethernet: 'data', power: 'power', wireless: null, vpn: null };

/**
 * The bundle each cable may join, by key: that of the card or rack at the end
 * where more cables come together. Power never runs in one bundle with data.
 * `mediumOf` is null for a cable that is to stay out.
 */
export function bundleIds<T extends Ended>(cables: readonly T[], mediumOf: (cable: T) => Medium | null): Map<string, string> {
  const tied = cables.flatMap(cable => {
    const medium = mediumOf(cable);
    const kind = medium && TIED[medium];
    return kind ? [{ key: cable.key, first: `${cable.a.box}|${kind}`, second: `${cable.b.box}|${kind}` }] : [];
  });
  const sizes = new Map<string, number>();
  for (const { first, second } of tied) for (const id of [first, second]) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  return new Map(tied.map(({ key, first, second }) => [key, sizes.get(second)! > sizes.get(first)! ? second : first]));
}

/** A piece of a cable that runs on its own. */
export interface Solo extends LaidCable {
  /** The same piece without its start inside a bundle: only here it takes the pointer. */
  own: readonly Point[];
}

/** A piece of a bundle with the same cables in it from end to end. */
export interface BundlePiece extends LaidCable {
  /** The cables in it, by key. */
  cables: readonly string[];
}

export interface Bundled {
  /** By cable. */
  solos: ReadonlyMap<string, readonly Solo[]>;
  /** By the first of the cables in each piece. */
  pieces: ReadonlyMap<string, readonly BundlePiece[]>;
}

/** Cables by the bundle they may join; one that was bent by hand runs on its own. */
export function byBundle<T extends { key: string }>(cables: Iterable<T>, ids: ReadonlyMap<string, string>, isBent: (cable: T) => boolean): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const cable of cables) {
    const id = isBent(cable) ? cable.key : (ids.get(cable.key) ?? cable.key);
    const group = groups.get(id);
    if (group) group.push(cable);
    else groups.set(id, [cable]);
  }
  return groups;
}

/** A stretch of one cable, either shared with the cables in `shared` or its own. */
interface Stretch {
  points: Point[];
  shared: readonly number[] | null;
  id: string;
}

const isLevel = (p: Point, q: Point) => Math.abs(p.y - q.y) < 0.01;
const lineOf = (p: Point, q: Point) => (isLevel(p, q) ? `x${Math.round(p.y * 50)}` : `y${Math.round(p.x * 50)}`);

/** A point `by` from `end` on the way back to `before`. */
function backFrom(end: Point, before: Point, by: number): Point {
  const length = Math.hypot(end.x - before.x, end.y - before.y);
  const share = length > by ? by / length : 1;
  return { x: end.x + (before.x - end.x) * share, y: end.y + (before.y - end.y) * share };
}

/** Takes the cables of one bundle apart into what they share and what each has alone. */
export function bundlesOf(cables: readonly LaidCable[]): Bundled {
  const lines = new Map<string, Array<{ cable: number; from: number; to: number }>>();
  cables.forEach(({ points }, cable) => {
    for (let i = 1; i < points.length; i++) {
      const [p, q] = [points[i - 1], points[i]];
      const [m, n] = isLevel(p, q) ? [p.x, q.x] : [p.y, q.y];
      const line = lineOf(p, q);
      const run = { cable, from: Math.min(m, n), to: Math.max(m, n) };
      const runs = lines.get(line);
      if (runs) runs.push(run);
      else lines.set(line, [run]);
    }
  });
  /** On each line, where the cables in it change, and which there are in between. */
  const parts = new Map<string, Array<{ from: number; to: number; shared: number[] }>>();
  for (const [line, runs] of lines) {
    if (runs.length < 2) continue;
    const marks = [...new Set(runs.flatMap(({ from, to }) => [from, to]))].sort((m, n) => m - n).filter((mark, i, all) => i === 0 || mark - all[i - 1] > 0.02);
    const list: Array<{ from: number; to: number; shared: number[] }> = [];
    for (let i = 1; i < marks.length; i++) {
      const middle = (marks[i - 1] + marks[i]) / 2;
      const shared = [...new Set(runs.filter(run => run.from < middle && run.to > middle).map(run => run.cable))];
      if (shared.length > 1) list.push({ from: marks[i - 1], to: marks[i], shared });
    }
    if (list.length > 0) parts.set(line, list);
  }

  const solos = new Map<string, readonly Solo[]>();
  const pieces = new Map<string, readonly BundlePiece[]>();
  cables.forEach((cable, index) => {
    const stretches = stretchesOf(cable.points, index, parts);
    const alone: Solo[] = [];
    const shared: BundlePiece[] = [];
    stretches.forEach((stretch, i) => {
      if (stretch.shared === null) {
        const points = [...stretch.points];
        const before = stretches[i - 1]?.points;
        const after = stretches[i + 1]?.points;
        if (before) points.unshift(backFrom(points[0], before[before.length - 2], OVERLAP));
        if (after) points.push(backFrom(points[points.length - 1], after[1], OVERLAP));
        alone.push({ ...cable, key: `${cable.key}~${i}`, points, own: stretch.points });
      } else if (stretch.shared[0] === index) {
        shared.push({
          key: `${cable.key}=${i}`,
          points: [
            ...cornerTo(stretch.points[0], stretch.points[1], stretches[i - 1]),
            ...stretch.points.slice(1, -1),
            ...cornerTo(stretch.points[stretch.points.length - 1], stretch.points[stretch.points.length - 2], stretches[i + 1]),
          ],
          width: bundleWidth(stretch.shared.length),
          low: cable.low,
          ports: [],
          cables: stretch.shared.map(at => cables[at].key),
        });
      }
    });
    solos.set(cable.key, alone);
    if (shared.length > 0) pieces.set(cable.key, shared);
  });
  return { solos, pieces };
}

/**
 * The end of a piece, moved on by half the piece that goes on at a right angle
 * from it: together they fill the corner. (A round end would do that as well,
 * and cover the cables that turn off there.)
 */
function cornerTo(end: Point, before: Point, next: Stretch | undefined): Point[] {
  if (!next?.shared) return [end];
  const level = isLevel(before, end);
  const isNear = (point: Point) => Math.abs(point.x - end.x) + Math.abs(point.y - end.y) < 0.02;
  const beyond = isNear(next.points[0]) ? next.points[1] : next.points[next.points.length - 2];
  if (isLevel(end, beyond) === level) return [end];
  const by = bundleWidth(next.shared.length) / 2;
  return [{ x: end.x + (level ? Math.sign(end.x - before.x) * by : 0), y: end.y + (level ? 0 : Math.sign(end.y - before.y) * by) }];
}

/** One cable from end to end, cut where the cables it runs with change. */
function stretchesOf(
  points: readonly Point[],
  index: number,
  parts: ReadonlyMap<string, ReadonlyArray<{ from: number; to: number; shared: number[] }>>,
): Stretch[] {
  const stretches: Stretch[] = [];
  const go = (from: Point, to: Point, shared: readonly number[] | null) => {
    if (Math.abs(from.x - to.x) + Math.abs(from.y - to.y) < 0.02) return;
    const id = shared ? shared.join() : '';
    const last = stretches[stretches.length - 1];
    if (last && last.id === id) last.points.push(to);
    else stretches.push({ points: [from, to], shared, id });
  };
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]];
    const level = isLevel(p, q);
    const [start, end] = level ? [p.x, q.x] : [p.y, q.y];
    const at = (value: number): Point => (value === start ? p : value === end ? q : level ? { x: value, y: p.y } : { x: p.x, y: value });
    const [least, most] = [Math.min(start, end), Math.max(start, end)];
    const own = (parts.get(lineOf(p, q)) ?? []).filter(part => part.from > least - 0.03 && part.to < most + 0.03 && part.shared.includes(index));
    if (start > end) own.reverse();
    let here = start;
    for (const { from, to, shared } of own) {
      const [near, far] = (start < end ? [from, to] : [to, from]).map(value => Math.min(most, Math.max(least, value)));
      go(at(here), at(near), null);
      go(at(near), at(far), shared);
      here = far;
    }
    go(at(here), q, null);
  }
  for (const stretch of stretches) stretch.points = withoutStraightOnes(stretch.points);
  return stretches;
}

/** Leaves out corners that are none: where a stretch was put together from parts of one run. */
const withoutStraightOnes = (points: readonly Point[]): Point[] =>
  points.filter((point, i) => {
    const [before, after] = [points[i - 1], points[i + 1]];
    return !before || !after || isLevel(before, point) !== isLevel(point, after);
  });
