import type { Rect } from '../layout/types';

/** A card or rack cables have to go around. */
export type Box = Rect & { id: string };

/** Side of a cell, in canvas pixels: about the size of a card. */
const CELL = 256;

/** The cards by place, so a cable only looks at those near it. */
export class BoxGrid {
  private readonly cells = new Map<string, Box[]>();
  private readonly seen = new Map<Box, number>();
  private query = 0;

  constructor(boxes: readonly Box[]) {
    for (const box of boxes) {
      this.seen.set(box, 0);
      this.eachCell(box.x, box.y, box.x + box.width, box.y + box.height, key => {
        const cell = this.cells.get(key);
        if (cell) cell.push(box);
        else this.cells.set(key, [box]);
      });
    }
  }

  /** The boxes in the cells a rectangle touches, each once: a superset of those that touch it. */
  near(x1: number, y1: number, x2: number, y2: number): Box[] {
    const query = ++this.query;
    const found: Box[] = [];
    this.eachCell(x1, y1, x2, y2, key => {
      for (const box of this.cells.get(key) ?? []) {
        if (this.seen.get(box) === query) continue;
        this.seen.set(box, query);
        found.push(box);
      }
    });
    return found;
  }

  private eachCell(x1: number, y1: number, x2: number, y2: number, visit: (key: string) => void): void {
    for (let row = Math.floor(y1 / CELL); row <= Math.floor(y2 / CELL); row++) {
      for (let column = Math.floor(x1 / CELL); column <= Math.floor(x2 / CELL); column++) visit(`${column},${row}`);
    }
  }
}
