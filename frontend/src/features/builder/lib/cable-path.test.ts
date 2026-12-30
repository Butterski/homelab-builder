import { Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { labelTransform, rackCableLook, rackCablePath, type DrawnPath } from './cable-path';
import type { HardwareType } from '../../../types';
import { rectsOverlap, segmentCutsRect, segmentsOf } from './layout/geometry';
import { cableRoute, simplifyRoute } from './layout/route';
import type { Point, Rect, Side } from './layout/types';
import { rackCableRoute, type Leg, type MountedEnd } from './rack/cables';
import { mountOf, mountRect, panelHandles, rackBox, rackSpecOf, type RackFace } from './rack/geometry';

const RACK = { x: 400, y: 100 };
const spec = rackSpecOf({ rack_size: 12 });
const width = rackBox(spec, ['front']).width;

/** A switch in slot `slot` of a one-face rack at RACK, cabled at `handle`. */
function switchEnd(slot: number, handle: string): MountedEnd {
  const details = { rack_position: slot, ports: 8 };
  const mount = { ...mountOf('switch', details), slot };
  const panel = mountRect(spec, ['front'], mount)!;
  const found = panelHandles('switch', details, mount, panel).find(entry => entry.id === handle)!;
  return {
    rackId: 'rack',
    rack: { ...RACK, spec, faces: ['front'], strips: [] },
    mount,
    handle: { side: found.side, x: RACK.x + panel.x + found.x, y: RACK.y + panel.y + found.y },
  };
}

describe('rackCablePath', () => {
  it('puts the badge of a cable leaving a rack beyond the column the cables turn in, reaching away from it', () => {
    const toRight = rackCableRoute(switchEnd(2, 'eth0'), { point: { x: RACK.x + width + 300, y: 600 } });
    const right = rackCablePath(toRight, { path: 'M0 0L1 1', labelX: RACK.x + width + 10, labelY: 500 });
    expect(right).toMatchObject({ labelX: RACK.x + width + 26, align: 'above-right' });
    expect(labelTransform(right)).toMatch(/^translate\(0%, -100%\)/);

    const toLeft = rackCableRoute({ point: { x: RACK.x - 300, y: 600 } }, switchEnd(2, 'target-0'));
    const left = rackCablePath(toLeft, { path: 'M0 0L1 1', labelX: RACK.x - 10, labelY: 500 });
    expect(left).toMatchObject({ labelX: RACK.x - 26, align: 'above-left' });
    expect(labelTransform(left)).toMatch(/^translate\(-100%, -100%\)/);
  });

  it('stands the badge of a cable to a card over the card\'s uplink', () => {
    const card = { x: RACK.x - 300, y: 900, position: Position.Top };
    const route = rackCableRoute(switchEnd(2, 'eth0'), { point: card });
    if (route.inside || !route.source) throw new Error('the cable leaves the rack');
    const exit = { ...route.source.exit, position: Position.Left };
    const drawn = rackCablePath(route, { path: 'M0 0L1 1', labelX: 0, labelY: 0 }, { source: exit, target: card });
    expect(drawn).toMatchObject({ labelX: card.x, labelY: card.y - 26, align: 'above' });
    expect(labelTransform(drawn)).toMatch(/^translate\(-50%, -100%\)/);
  });

  it('puts the badge of a cable that stays in its rack beside the rack, not over it', () => {
    const inside = rackCableRoute(switchEnd(1, 'eth0'), switchEnd(5, 'target-0'));
    const drawn = rackCablePath(inside, null);
    expect(drawn.labelX < RACK.x || drawn.labelX > RACK.x + width).toBe(true);
  });

  it('leaves the badge of a cable between two cards where React Flow put it', () => {
    const plain = { path: 'M0 0L1 1', labelX: 50, labelY: 60 };
    expect(labelTransform(rackCablePath(null, plain))).toBe('translate(-50%, -50%) translate(50px,60px)');
  });
});

describe('rackCableLook', () => {
  const quiet = { inRack: true, power: false, highlighted: false, pointedAt: false };

  it('shows the badge of a cable inside a rack only while it or one of its devices is pointed at or selected', () => {
    expect(rackCableLook(quiet).badge).toBe(false);
    expect(rackCableLook({ ...quiet, pointedAt: true }).badge).toBe(true);
    expect(rackCableLook({ ...quiet, highlighted: true }).badge).toBe(true);
    // Outside a rack the usual rules decide.
    expect(rackCableLook({ ...quiet, inRack: false }).badge).toBeNull();
  });

  it('draws a power cable inside a rack faint until it or one of its devices is selected', () => {
    expect(rackCableLook({ ...quiet, power: true }).muted).toBe(true);
    expect(rackCableLook({ ...quiet, power: true, pointedAt: true }).muted).toBe(true);
    expect(rackCableLook({ ...quiet, power: true, highlighted: true }).muted).toBe(false);
    expect(rackCableLook({ ...quiet, power: true, inRack: false }).muted).toBe(false);
    expect(rackCableLook(quiet).muted).toBe(false);
  });

  it('dashes the second and further power feeds of a device, wherever they run', () => {
    const feed = (targetHandle: string) =>
      rackCableLook({ ...quiet, inRack: false, power: true, sourceHandle: 'pwr-out-3', targetHandle }).dashed;
    expect(feed('pwr-in-0')).toBe(false);
    expect(feed('pwr-in-1')).toBe(true);
    expect(feed('pwr-in-2')).toBe(true);
    // A cable drawn from the inlet to the socket counts the same.
    expect(rackCableLook({ ...quiet, power: true, sourceHandle: 'pwr-in-1', targetHandle: 'pwr-out-0' }).dashed).toBe(true);
    expect(rackCableLook({ ...quiet, sourceHandle: 'eth1', targetHandle: 'target-0' }).dashed).toBe(false);
  });
});

describe('badges of the cables leaving one side of a rack', () => {
  // The critic's case: a 24U rack with a 24-port switch near the top cabled
  // to six cameras below (three left of the rack, three under it) and two
  // access points beside it, a modem above feeding the switch's uplink, and
  // two servers cabled to cards left and right of the rack. No cable runs
  // over a card, as on a canvas Polish arranged.
  const at = { x: 1000, y: 300 };
  const big = rackSpecOf({ rack_size: 24 });
  const box = { ...at, ...rackBox(big, ['front']) };
  const place = { ...at, spec: big, faces: ['front'] as RackFace[], strips: [] };

  function mounted(type: HardwareType, details: Record<string, unknown>, handle: string): MountedEnd {
    const mount = { ...mountOf(type, details), slot: details.rack_position as number };
    const panel = mountRect(big, ['front'], mount)!;
    const found = panelHandles(type, details, mount, panel).find(entry => entry.id === handle)!;
    return { rackId: 'rack', rack: place, mount, handle: { side: found.side, x: at.x + panel.x + found.x, y: at.y + panel.y + found.y } };
  }
  const sw = (handle: string) => mounted('switch', { rack_position: 1, ports: 24 }, handle);
  const pve = (handle: string) => mounted('server', { rack_position: 8, rack_units: 2 }, handle);
  const nas = (handle: string) => mounted('nas', { rack_position: 14, rack_units: 2 }, handle);
  /** The uplink on top of a 220 px card standing at x, y. */
  const uplink = (x: number, y: number) => ({ point: { x: x + 110, y: y - 3 }, side: 'top' as Side });
  const below = box.y + box.height + 150;
  const cables: Array<[MountedEnd | { point: Point; side: Side }, MountedEnd | { point: Point; side: Side }]> = [
    [{ point: { x: at.x + 150, y: 100 }, side: 'bottom' }, sw('target-0')],
    [sw('eth0'), uplink(100, below)],
    [sw('eth1'), uplink(360, below)],
    [sw('eth2'), uplink(620, below)],
    [sw('eth3'), uplink(at.x + 20, below)],
    [sw('eth4'), uplink(at.x + 280, below)],
    [sw('eth5'), uplink(at.x + 540, below)],
    [sw('eth6'), uplink(500, 650)],
    [sw('eth7'), uplink(-150, 900)],
    [pve('eth0'), uplink(-500, 1100)],
    [nas('eth0'), uplink(box.x + box.width + 200, 800)],
  ];

  /** The cable from end to end as drawn with step lines, and its badge as a rectangle of 110 × 18 px. */
  function drawn([from, to]: (typeof cables)[number]) {
    const route = rackCableRoute('rack' in from ? from : { point: from.point }, 'rack' in to ? to : { point: to.point });
    if (route.inside) throw new Error('the cable stays in the rack');
    const outer = (leg: Leg | null, end: (typeof cables)[number][number]) =>
      leg ? { point: leg.exit, side: leg.side as Side } : (end as { point: Point; side: Side });
    const a = outer(route.source, from);
    const b = outer(route.target, to);
    const points = [
      ...(route.source?.points ?? []),
      ...cableRoute(a.point, a.side, b.point, b.side),
      ...(route.target?.points.toReversed() ?? []),
    ];
    const position = { top: Position.Top, bottom: Position.Bottom, left: Position.Left, right: Position.Right };
    const badge = rackCablePath(route, { path: 'M0 0', labelX: 0, labelY: 0 }, {
      source: { ...a.point, position: position[a.side] },
      target: { ...b.point, position: position[b.side] },
    });
    const [w, h] = [110, 18];
    const align = badge.align ?? '';
    const rect: Rect = {
      x: align.endsWith('left') ? badge.labelX - w : align.endsWith('right') ? badge.labelX : badge.labelX - w / 2,
      y: align.startsWith('above') ? badge.labelY - h : badge.labelY - h / 2,
      width: w,
      height: h,
    };
    return { segments: segmentsOf(simplifyRoute(points)), rect };
  }

  it('puts every badge where no other cable runs through it, outside the rack and apart from each other', () => {
    const all = cables.map(drawn);
    const wrong: string[] = [];
    all.forEach((cable, i) => {
      if (rectsOverlap(cable.rect, box)) wrong.push(`badge ${i} is on the rack`);
      all.forEach((other, j) => {
        if (i === j) return;
        if (other.segments.some(segment => segmentCutsRect(segment, cable.rect))) wrong.push(`cable ${j} runs through badge ${i}`);
        if (j > i && rectsOverlap(cable.rect, other.rect)) wrong.push(`badges ${i} and ${j} overlap`);
      });
    });
    expect(wrong).toEqual([]);
  });
});

describe('badges of the cables between two racks, and inside one', () => {
  // The critic's aisle: Switch A in rack A cabled to Switch B, Proxmox B1,
  // Proxmox B2 and NAS B in rack B, which stands 120 px to its right.
  const spec24 = rackSpecOf({ rack_size: 24 });
  const rackWidth = rackBox(spec24, ['front']).width;
  const places = {
    a: { x: 0, y: 0, spec: spec24, faces: ['front'] as RackFace[], strips: [] },
    b: { x: rackWidth + 120, y: 0, spec: spec24, faces: ['front'] as RackFace[], strips: [] },
  };
  function device(rack: 'a' | 'b', type: HardwareType, details: Record<string, unknown>, handle: string): MountedEnd {
    const mount = { ...mountOf(type, details), slot: details.rack_position as number };
    const panel = mountRect(spec24, ['front'], mount)!;
    const found = panelHandles(type, details, mount, panel).find(entry => entry.id === handle)!;
    const place = places[rack];
    return { rackId: rack, rack: place, mount, handle: { side: found.side, x: place.x + panel.x + found.x, y: place.y + panel.y + found.y } };
  }
  const switchA = (port: number) => device('a', 'switch', { rack_position: 2, ports: 24 }, `eth${port}`);
  const inB: Array<[HardwareType, Record<string, unknown>]> = [
    ['switch', { rack_position: 2, ports: 24 }],
    ['server', { rack_position: 5, rack_units: 2 }],
    ['server', { rack_position: 8, rack_units: 2 }],
    ['nas', { rack_position: 12, rack_units: 2 }],
  ];
  const [w, h] = [110, 18];
  const rectOf = (badge: DrawnPath): Rect => {
    const align = badge.align ?? '';
    return {
      x: align.endsWith('left') ? badge.labelX - w : align.endsWith('right') ? badge.labelX : badge.labelX - w / 2,
      y: align.startsWith('above') ? badge.labelY - h : badge.labelY - h / 2,
      width: w,
      height: h,
    };
  };

  it('puts each badge at the rack of the device it feeds, on its own cable, none on another', () => {
    const badges = inB.map(([type, details], port) => {
      const far = device('b', type, details, 'target-0');
      const route = rackCableRoute(switchA(port), far);
      if (route.inside || !route.target) throw new Error('the cable leaves rack A for rack B');
      const badge = rackCablePath(route, { path: 'M0 0', labelX: 0, labelY: 0 });
      // Drawn the other way round, from the device to the switch, it stands at the same place.
      const reversed = rackCablePath(rackCableRoute(far, switchA(port)), { path: 'M0 0', labelX: 0, labelY: 0 });
      expect(reversed).toMatchObject({ labelX: badge.labelX, labelY: badge.labelY, align: badge.align });
      // Just above the cable's own way into rack B, at that device's height.
      expect(badge).toMatchObject({ labelX: route.target.exit.x - 26, labelY: route.target.exit.y - 3, align: 'above-left' });
      return rectOf(badge);
    });
    for (let i = 0; i < badges.length; i++) {
      for (let j = i + 1; j < badges.length; j++) expect(rectsOverlap(badges[i], badges[j]), `badges ${i} and ${j}`).toBe(false);
    }
  });

  it('stands the badges of a pointed-at switch\'s cables in its rack at their far devices, apart', () => {
    const inA: Array<[HardwareType, Record<string, unknown>, string]> = [
      ['server', { rack_position: 4, rack_units: 2, nic_count: 2 }, 'target-0'],
      ['server', { rack_position: 4, rack_units: 2, nic_count: 2 }, 'nic-1'],
      ['server', { rack_position: 6, rack_units: 2 }, 'target-0'],
      ['server', { rack_position: 8, rack_units: 2 }, 'target-0'],
      ['nas', { rack_position: 10, rack_units: 2 }, 'target-0'],
      ['minipc', { rack_position: 12, rack_half: 'left' }, 'target-0'],
      ['minipc', { rack_position: 12, rack_half: 'right' }, 'target-0'],
      ['minipc', { rack_position: 13 }, 'target-0'],
    ];
    const badges = inA.map(([type, details, handle], port) => {
      const far = device('a', type, details, handle);
      // The switch is pointed at: the badge stands at the other end, either way the cable was drawn.
      const fromSwitch = rackCablePath(rackCableRoute(switchA(port), far), null, undefined, 'target');
      const toSwitch = rackCablePath(rackCableRoute(far, switchA(port)), null, undefined, 'source');
      expect(toSwitch).toMatchObject({ labelX: fromSwitch.labelX, labelY: fromSwitch.labelY });
      expect(fromSwitch.labelY).toBe(far.handle.y);
      return rectOf(fromSwitch);
    });
    for (let i = 0; i < badges.length; i++) {
      expect(rectsOverlap(badges[i], { x: 0, y: 0, ...rackBox(spec24, ['front']) }), `badge ${i} on the rack`).toBe(false);
      for (let j = i + 1; j < badges.length; j++) expect(rectsOverlap(badges[i], badges[j]), `badges ${i} and ${j}`).toBe(false);
    }
  });
});
