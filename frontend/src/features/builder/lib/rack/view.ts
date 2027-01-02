import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../../types';
import { heatBtuPerHour, nodePowerWatts } from '../power-totals';
import { devicesByRack } from './canvas';
import { deviceUnitsOf, isClassicMountable, isRackable, rackSpecOf, type RackFace, type RackHalf, type RackWidth } from './geometry';
import { clashes, facesOf, mirroredHalf, rackContents, usedUnits } from './occupancy';

// What a rack card and the panels in it show of the graph around them. The
// canvas works it out once per graph and hands each card its own part, so no
// card scans the build.

/** A full-depth device seen from the other face: drawn hatched, without handles. */
export interface DepthShadow {
  id: string;
  name: string;
  face: RackFace;
  slot: number;
  units: number;
  half: RackHalf | null;
}

export interface RackView {
  faces: RackFace[];
  used: Record<RackFace, number>;
  watts: number;
  heatBtu: number;
  shadows: DepthShadow[];
  /** Accessories that take the same units as something else. */
  clashIds: string[];
  /** Compared instead of the object: equal keys draw the same card. */
  key: string;
}

/** What a mounted device's panel needs of its rack and its cables. */
export interface PanelView {
  rackWidth: RackWidth;
  /** It takes the same units as something else. */
  clash: boolean;
}

export interface RackCanvas {
  racks: Map<string, RackView>;
  panels: Map<string, PanelView>;
  /** The cards in classic racks, with the units each is capped to. */
  classicCards: Map<string, number>;
}

/**
 * `ignored` are devices drawn but not counted: during a review, those the
 * proposal removes, which stand as ghosts beside what takes their place.
 */
export function rackCanvas(hardware: readonly HardwareNode[], ignored: ReadonlySet<string> = new Set()): RackCanvas {
  const racks = new Map<string, RackView>();
  const panels = new Map<string, PanelView>();
  const classicCards = new Map<string, number>();
  const byRack = devicesByRack(hardware);
  for (const rack of hardware) {
    if (rack.type !== 'rack') continue;
    const spec = rackSpecOf(rack.details);
    if (spec.style === 'classic') {
      // As the classic card counted them: every card's units added up (they may overlap), and their heat.
      let used = 0;
      let watts = 0;
      for (const device of byRack.get(rack.id) ?? []) {
        if (!isClassicMountable(device.type)) continue;
        const units = deviceUnitsOf(device.type, device.details, 'classic');
        classicCards.set(device.id, units);
        if (ignored.has(device.id)) continue;
        used += units;
        watts += nodePowerWatts(device);
      }
      const view = {
        faces: ['front'] as RackFace[],
        used: { front: used, rear: 0 },
        watts: Math.round(watts),
        heatBtu: heatBtuPerHour(watts),
        shadows: [],
        clashIds: [],
      };
      racks.set(rack.id, { ...view, key: JSON.stringify(view) });
      continue;
    }
    const drawn = (byRack.get(rack.id) ?? []).filter(device => isRackable(device.type));
    const devices = drawn.filter(device => !ignored.has(device.id));
    const faces = facesOf(spec, devices);
    const contents = rackContents(spec, devices);
    const clashing = new Set<string>();
    for (const [a, b] of clashes(contents)) {
      clashing.add(a.id);
      clashing.add(b.id);
    }
    let watts = 0;
    for (const device of devices) watts += nodePowerWatts(device);
    const shadows: DepthShadow[] = [];
    if (faces.length > 1) {
      for (const block of contents.blocks) {
        if (block.kind !== 'device' || block.depth !== 'full') continue;
        shadows.push({
          id: block.id,
          name: block.name,
          face: block.face === 'front' ? 'rear' : 'front',
          slot: block.slot,
          units: block.units,
          half: mirroredHalf(block.half),
        });
      }
    }
    for (const device of drawn) {
      panels.set(device.id, { rackWidth: spec.width, clash: clashing.has(device.id) });
    }
    const view = {
      faces,
      used: { front: usedUnits(spec, contents.blocks, 'front'), rear: usedUnits(spec, contents.blocks, 'rear') },
      watts: Math.round(watts),
      heatBtu: heatBtuPerHour(watts),
      shadows,
      clashIds: spec.items.filter(item => clashing.has(item.id)).map(item => item.id),
    };
    racks.set(rack.id, { ...view, key: JSON.stringify(view) });
  }
  return { racks, panels, classicCards };
}

const cabledBefore = new WeakMap<readonly Edge[], Map<string, string>>();

/**
 * The handles of each device that carry a cable, as one sorted string per
 * device ("eth0,eth3,pwr-out-1"), built once per array of cables.
 */
export function cabledHandles(edges: readonly Edge[]): Map<string, string> {
  const before = cabledBefore.get(edges);
  if (before) return before;
  const sets = new Map<string, Set<string>>();
  const add = (node: string, handle: string | null | undefined) => {
    if (!handle) return;
    const set = sets.get(node);
    if (set) set.add(handle);
    else sets.set(node, new Set([handle]));
  };
  for (const edge of edges) {
    add(edge.source, edge.sourceHandle);
    add(edge.target, edge.targetHandle);
  }
  const joined = new Map<string, string>();
  for (const [node, set] of sets) joined.set(node, [...set].sort().join(','));
  cabledBefore.set(edges, joined);
  return joined;
}

/** The worst validation issue of each device. */
export function issueLevels(issues: readonly HardwareNodeValidationIssue[]): Map<string, 'error' | 'warning'> {
  const levels = new Map<string, 'error' | 'warning'>();
  for (const issue of issues) {
    if (!issue.node_id) continue;
    if (issue.type === 'error') levels.set(issue.node_id, 'error');
    else if (issue.type === 'warning' && !levels.has(issue.node_id)) levels.set(issue.node_id, 'warning');
  }
  return levels;
}
