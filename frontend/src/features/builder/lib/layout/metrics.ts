import {
  boundsOf,
  crossingOf,
  rectsOverlap,
  segmentCutsRect,
  segmentBox,
  segmentLength,
  segmentsOf,
  type Segment,
} from './geometry';
import { cableRoute, isWrapped, simplifyRoute } from './route';
import type { Forest } from './structure';
import type { LayoutMetrics, Point, Rect, Side } from './types';
import type { Link, LinkEnd, RackExit, UnitGraph } from './units';
import { commonSide, type ExitChoice, type Leg } from '../rack/cables';
import type { RackSide } from '../rack/geometry';

/** An end of a cable with its unit at its place: where the part between units starts, and the way there from a rack's device. */
interface PlacedEnd {
  point: Point;
  side: Side;
  /** From the handle of a device in a rack to `point`; empty for a card. */
  leg: Point[];
}

function placeEnd(end: LinkEnd, other: LinkEnd, at: Map<string, Point>, common: RackSide | null): PlacedEnd {
  const origin = at.get(end.unit) as Point;
  if (!end.rack) return { point: pointOf(end.unit, end.at, at), side: end.side, leg: [] };
  // The side facing the other end's handle, or the one both ends of a cable
  // between two racks over each other take.
  const toward = pointOf(other.unit, other.rack?.handleAt ?? other.at, at);
  const side = common ?? (toward.x < origin.x + end.rack.middleX ? 'left' : 'right');
  const leg = end.rack[side];
  return {
    point: { x: origin.x + leg.exit.x, y: origin.y + leg.exit.y },
    side,
    leg: leg.points.map(point => ({ x: origin.x + point.x, y: origin.y + point.y })),
  };
}

/** A rack end's exits where its unit stands, as `commonSide` takes them. */
function choiceOf(end: LinkEnd, exits: RackExit, at: Map<string, Point>): ExitChoice {
  const origin = at.get(end.unit) as Point;
  const moved = (leg: Leg): Leg => ({
    ...leg,
    exit: { x: origin.x + leg.exit.x, y: origin.y + leg.exit.y },
    points: leg.points.map(point => ({ x: origin.x + point.x, y: origin.y + point.y })),
  });
  return { x: origin.x, width: 2 * exits.middleX, left: moved(exits.left), right: moved(exits.right) };
}

/** Both ends of a cable placed: the part between units runs from `from.point` to `to.point`. */
export function placeLink(link: Link, at: Map<string, Point>): { from: PlacedEnd; to: PlacedEnd } {
  const { from, to } = link;
  const common =
    from.rack && to.rack ? commonSide(choiceOf(from, from.rack, at), choiceOf(to, to.rack, at)) : null;
  return { from: placeEnd(from, to, at, common), to: placeEnd(to, from, at, common) };
}

/**
 * Where a cable runs, with its units at the given places, point by point as the
 * canvas computes it: inside a rack along its channels and trays, between units
 * as React Flow's step path.
 */
export function rawRouteOf(link: Link, at: Map<string, Point>): Point[] {
  const { from, to } = placeLink(link, at);
  const between = cableRoute(from.point, from.side, to.point, to.side);
  if (from.leg.length === 0 && to.leg.length === 0) return between;
  return [...from.leg, ...between, ...to.leg.toReversed()];
}

/**
 * The same with corner points only. A straight drop has to be one run, or a
 * cable crossing it at the height of a corner that is not there would go
 * unnoticed.
 */
export function routeOf(link: Link, at: Map<string, Point>): Point[] {
  return simplifyRoute(rawRouteOf(link, at));
}

/** Every card on the canvas with the unit it belongs to. */
export function cardsOf(graph: UnitGraph, at: Map<string, Point>): Array<Rect & { unit: string; nodeId: string }> {
  const cards: Array<Rect & { unit: string; nodeId: string }> = [];
  for (const id of graph.order) {
    const unit = graph.units.get(id);
    const origin = at.get(id);
    if (!unit || !origin) continue;
    for (const card of unit.cards) {
      cards.push({
        unit: id,
        nodeId: card.nodeId,
        x: origin.x + card.x,
        y: origin.y + card.y,
        width: card.width,
        height: card.height,
      });
    }
  }
  return cards;
}

/**
 * Measures a layout the way a person judges it: do cards overlap, do cables
 * cross, does a cable run over a card. Everything is computed from the routes
 * the canvas draws, so "no crossings" here means none on screen.
 *
 * Two things are counted apart, because no arrangement of the cards can change
 * them. "Tree" numbers are about the cables the layout is built on, and the
 * layout keeps them at zero. "Other" numbers are about the rest: links that
 * close a loop, power feeds and tunnels across branches, and what happens
 * inside a rack, where devices keep their slots: a cable into the third device
 * passes the two above it and crosses what leaves them. Likewise a cable is
 * never held against the cards of its own two units.
 */
export function measureLayout(
  graph: UnitGraph,
  forest: Forest,
  at: Map<string, Point>,
): LayoutMetrics {
  const cards = cardsOf(graph, at);

  // Pairs are found through a grid of cells instead of comparing everything
  // with everything; each candidate pair is still checked exactly, so the
  // counts are the same.
  const cardGrid = new CellGrid();
  cards.forEach((card, index) => cardGrid.add(index, card));
  let overlaps = 0;
  cardGrid.forEachPair((i, j) => {
    if (cards[i].unit !== cards[j].unit && rectsOverlap(cards[i], cards[j])) overlaps += 1;
  });

  const rackBox = (id: string): Rect | null => {
    const unit = graph.units.get(id);
    const origin = at.get(id);
    if (!unit?.isRack || !origin) return null;
    return { x: origin.x, y: origin.y, width: unit.width, height: unit.height };
  };

  const cables = graph.links.map(link => {
    const { from, to } = placeLink(link, at);
    return {
      link,
      tree: forest.tree.has(link.id),
      segments: segmentsOf(routeOf(link, at)),
      wrapped: isWrapped(from.point, from.side, to.point, to.side),
    };
  });

  // Two cables can only cross where runs of theirs share a cell.
  const runGrid = new CellGrid();
  cables.forEach((cable, index) => {
    for (const segment of cable.segments) runGrid.add(index, segmentBox(segment, 1));
  });
  let treeCrossings = 0;
  let otherCrossings = 0;
  runGrid.forEachPair((i, j) => {
    const points = crossingsOf(cables[i].segments, cables[j].segments);
    if (points.length === 0) return;
    // Racks both cables are plugged into.
    const first = cables[i].link;
    const second = cables[j].link;
    const racks = [first.from.unit, first.to.unit]
      .filter(id => id === second.from.unit || id === second.to.unit)
      .map(rackBox)
      .filter((box): box is Rect => box !== null);
    for (const point of points) {
      const inRack = racks.some(
        box =>
          point.x > box.x &&
          point.x < box.x + box.width &&
          point.y > box.y &&
          point.y < box.y + box.height,
      );
      if (cables[i].tree && cables[j].tree && !inRack) treeCrossings += 1;
      else otherCrossings += 1;
    }
  });

  let treeCableHits = 0;
  let otherCableHits = 0;
  let cableLength = 0;
  // The card a cable was last checked against, so each card counts once per cable.
  const checkedFor = new Int32Array(cards.length).fill(-1);
  cables.forEach((cable, index) => {
    for (const segment of cable.segments) cableLength += segmentLength(segment);
    for (const segment of cable.segments) {
      cardGrid.forEachNear(segmentBox(segment, 1), cardIndex => {
        if (checkedFor[cardIndex] === index) return;
        checkedFor[cardIndex] = index;
        const card = cards[cardIndex];
        if (card.unit === cable.link.from.unit || card.unit === cable.link.to.unit) return;
        if (!cable.segments.some(run => segmentCutsRect(run, card))) return;
        if (cable.tree) treeCableHits += 1;
        else otherCableHits += 1;
      });
    }
  });

  return {
    overlaps,
    treeCrossings,
    otherCrossings,
    treeCableHits,
    otherCableHits,
    wrappedCables: cables.filter(cable => cable.wrapped).length,
    bounds: boundsOf(cards),
    cableLength: Math.round(cableLength),
  };
}

function pointOf(unit: string, offset: Point, at: Map<string, Point>): Point {
  const origin = at.get(unit) as Point;
  return { x: origin.x + offset.x, y: origin.y + offset.y };
}

function crossingsOf(first: Segment[], second: Segment[]): Point[] {
  const points: Point[] = [];
  for (const a of first) {
    for (const b of second) {
      const point = crossingOf(a, b);
      if (point) points.push(point);
    }
  }
  return points;
}

/** Width and height of a cell of the grid, in canvas pixels: about two cards. */
const CELL = 512;
/** Keeps cell keys unique for any coordinate a canvas can have. */
const CELL_SPAN = 1 << 20;

/**
 * Items (by index) registered in every cell their box touches, edges included,
 * so two boxes that meet share a cell.
 */
class CellGrid {
  private cells = new Map<number, number[]>();

  add(index: number, box: Rect) {
    const x0 = Math.floor(box.x / CELL);
    const x1 = Math.floor((box.x + box.width) / CELL);
    const y0 = Math.floor(box.y / CELL);
    const y1 = Math.floor((box.y + box.height) / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const key = (cx + CELL_SPAN / 2) * CELL_SPAN + (cy + CELL_SPAN / 2);
        const items = this.cells.get(key);
        if (!items) this.cells.set(key, [index]);
        else if (items[items.length - 1] !== index) items.push(index);
      }
    }
  }

  /** Every pair of items that share a cell, once, the lower index first. */
  forEachPair(visit: (i: number, j: number) => void) {
    const seen = new Set<number>();
    for (const items of this.cells.values()) {
      for (let a = 0; a < items.length; a++) {
        for (let b = a + 1; b < items.length; b++) {
          const i = Math.min(items[a], items[b]);
          const j = Math.max(items[a], items[b]);
          if (i === j) continue;
          const key = i * 0x100000 + j;
          if (seen.has(key)) continue;
          seen.add(key);
          visit(i, j);
        }
      }
    }
  }

  /** Every item in a cell the box touches; an item may come more than once. */
  forEachNear(box: Rect, visit: (index: number) => void) {
    const x0 = Math.floor(box.x / CELL);
    const x1 = Math.floor((box.x + box.width) / CELL);
    const y0 = Math.floor(box.y / CELL);
    const y1 = Math.floor((box.y + box.height) / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const items = this.cells.get((cx + CELL_SPAN / 2) * CELL_SPAN + (cy + CELL_SPAN / 2));
        if (items) for (const index of items) visit(index);
      }
    }
  }
}
