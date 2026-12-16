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
import type { LayoutMetrics, Point, Rect } from './types';
import type { Link, UnitGraph } from './units';

/** Where a cable runs, with its units at the given places, point by point as the canvas computes it. */
export function rawRouteOf(link: Link, at: Map<string, Point>): Point[] {
  return cableRoute(
    pointOf(link.from.unit, link.from.at, at),
    link.from.side,
    pointOf(link.to.unit, link.to.at, at),
    link.to.side,
  );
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

  const cables = graph.links.map(link => ({
    link,
    tree: forest.tree.has(link.id),
    segments: segmentsOf(routeOf(link, at)),
    wrapped: isWrapped(
      pointOf(link.from.unit, link.from.at, at),
      link.from.side,
      pointOf(link.to.unit, link.to.at, at),
      link.to.side,
    ),
  }));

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
