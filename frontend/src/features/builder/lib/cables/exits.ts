import type { Point } from '../layout/types';
import { isUpright, type CableEnd } from './around';
import { EXIT_PITCH } from './distances';

/** A cable with the parts of it that run inside racks. */
export interface CableWithLegs {
  a: CableEnd;
  b: CableEnd;
  /** From the port of a device in a rack to `a`, where the cable leaves the rack; empty for a card. */
  from: Point[];
  /** From `b` to the port of a device in a rack; empty for a card. */
  to: Point[];
}

/** One end of a cable at the side of a rack. */
interface Exit {
  end: CableEnd;
  far: CableEnd;
  leg: Point[];
  outward: boolean;
  /** The ends of other cables in its bundle that leave at the same height: they stay with it. */
  mates: Exit[];
}

/** Exits that are spread around one height. */
interface Cluster {
  y: number;
  exits: Exit[];
}

/** Joins exits that would get in each other's way once they are spread. */
function clustersOf(exits: Exit[], pitch: number): Cluster[] {
  const clusters: Cluster[] = [];
  for (const exit of exits.toSorted((a, b) => a.end.y - b.end.y)) {
    let cluster: Cluster = { y: exit.end.y, exits: [exit] };
    for (;;) {
      const above = clusters[clusters.length - 1];
      if (!above || cluster.y - above.y >= ((above.exits.length + cluster.exits.length) / 2) * pitch) break;
      clusters.pop();
      const count = above.exits.length + cluster.exits.length;
      cluster = {
        y: (above.y * above.exits.length + cluster.y * cluster.exits.length) / count,
        exits: [...above.exits, ...cluster.exits],
      };
    }
    clusters.push(cluster);
  }
  return clusters;
}

/**
 * The cables of one device, and of all that go through one tray, leave their
 * rack at one height. Each gets a height of its own there, so that none
 * crosses another: going up, the one that turns off first is highest; going
 * down, it is lowest. Cables with the same entry in `bundles` keep one height
 * together. Changes the cables in place.
 */
export function spreadExits(
  cables: readonly CableWithLegs[],
  pitch = EXIT_PITCH,
  bundles: ReadonlyArray<string | undefined> = [],
): void {
  const sides = new Map<string, Exit[]>();
  const firsts = new Map<string, Exit>();
  cables.forEach(({ a, b, from, to }, i) => {
    for (const exit of [
      { end: a, far: b, leg: from, outward: true, mates: [] },
      { end: b, far: a, leg: to, outward: false, mates: [] },
    ]) {
      if (exit.leg.length === 0) continue;
      const key = `${exit.end.box}|${exit.end.side}`;
      const bundle = bundles[i] && `${key}|${bundles[i]}|${Math.round(exit.end.y)}`;
      const first = bundle && firsts.get(bundle);
      if (first) {
        first.mates.push(exit);
        continue;
      }
      if (bundle) firsts.set(bundle, exit);
      const list = sides.get(key);
      if (list) list.push(exit);
      else sides.set(key, [exit]);
    }
  });
  // One that goes to the side of another rack turns off right away.
  const away = ({ end, far }: Exit) => (isUpright(far.side) ? Math.abs(far.x - end.x) + 1 : 0.5);
  for (const { y, exits } of [...sides.values()].flatMap(side => clustersOf(side, pitch))) {
    if (exits.length < 2) continue;
    const goesUp = ({ far }: Exit) => far.y < y;
    exits.sort((m, n) => {
      if (goesUp(m) !== goesUp(n)) return goesUp(m) ? -1 : 1;
      return goesUp(m) ? away(m) - away(n) : away(n) - away(m);
    });
    exits.forEach((exit, i) => {
      for (const { end, leg, outward } of [exit, ...exit.mates]) {
        const height = end.y;
        end.y = y + (i - (exits.length - 1) / 2) * pitch;
        // The run that leads out of the rack moves along.
        for (const point of outward ? leg.toReversed() : leg) {
          if (Math.abs(point.y - height) > 0.5) break;
          point.y = end.y;
        }
      }
    });
  }
}
