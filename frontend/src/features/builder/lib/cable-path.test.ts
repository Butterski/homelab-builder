import { Position, type Edge } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { labelTransform, RACK_BADGE_MAX_PX, rackCableLook, rackCablePath, type DrawnPath } from './cable-path';
import type { HardwareType } from '../../../types';
import { rectsOverlap, segmentCutsRect, segmentsOf } from './layout/geometry';
import { cableRoute, simplifyRoute } from './layout/route';
import type { Point, Rect, Side } from './layout/types';
import {
  RACK_CABLE_KEY,
  rackCableRoute,
  rackedEnds,
  withRackCables,
  type Leg,
  type MountedEnd,
  type RackCable,
  type StripRows,
} from './rack/cables';
import { mountOf, mountRect, panelHandles, rackBox, rackSpecOf, unitTop, type RackFace } from './rack/geometry';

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

describe('badges of the two half-width devices of one unit', () => {
  // A 24U rack, showing both faces unless told otherwise; two half-width
  // mini PCs share U12 on the front, a switch at the top of the front face.
  const at = { x: 1000, y: 300 };
  const big = rackSpecOf({ rack_size: 24 });
  const both: RackFace[] = ['front', 'rear'];
  const box = (faces = both) => ({ ...at, ...rackBox(big, faces) });
  /** The vertical strips of the rack; with one face only those of the front. */
  const strips: StripRows[] = [
    { face: 'front', side: 'left', slot: 0, units: 4 },
    { face: 'front', side: 'left', slot: 5, units: 4 },
    { face: 'front', side: 'left', slot: 10, units: 10 },
    { face: 'front', side: 'right', slot: 10, units: 10 },
    { face: 'rear', side: 'left', slot: 10, units: 10 },
    { face: 'rear', side: 'right', slot: 2, units: 6 },
  ];
  function mounted(type: HardwareType, details: Record<string, unknown>, handle: string, faces = both): MountedEnd {
    const mount = { ...mountOf(type, details), slot: details.rack_position as number };
    const panel = mountRect(big, faces, mount)!;
    const found = panelHandles(type, details, mount, panel).find(entry => entry.id === handle)!;
    const place = { ...at, spec: big, faces, strips: strips.filter(strip => faces.includes(strip.face)) };
    return { rackId: 'rack', rack: place, mount, handle: { side: found.side, x: at.x + panel.x + found.x, y: at.y + panel.y + found.y } };
  }
  const sw = (port: number, faces = both) => mounted('switch', { rack_position: 1, ports: 48 }, `eth${port}`, faces);
  /** A half-width mini PC at its uplink, or a half-width 8-port switch at a port. */
  const half = (side: 'left' | 'right', faces = both, type: 'minipc' | 'switch' = 'minipc') =>
    type === 'minipc'
      ? mounted('minipc', { rack_position: 12, rack_half: side }, 'target-0', faces)
      : mounted('switch', { rack_position: 12, rack_half: side, ports: 8 }, 'eth0', faces);
  /** A badge as a rectangle: 110 × 18 px at a way out of the rack, at most RACK_BADGE_MAX_PX × 17 px inside it. */
  const rectOf = (badge: DrawnPath, h = 18, w = 110): Rect => {
    const align = badge.align ?? '';
    return {
      x: align.endsWith('left') ? badge.labelX - w : align.endsWith('right') ? badge.labelX : badge.labelX - w / 2,
      y: align.startsWith('above') ? badge.labelY - h : align.startsWith('below') ? badge.labelY : badge.labelY - h / 2,
      width: w,
      height: h,
    };
  };
  const h = 18;
  /** The badge of the pointed-at switch's cable to `far`, drawn either way round: the same. */
  function markOf(far: MountedEnd, port: number, faces = both, column = 0): DrawnPath {
    const one = rackCablePath(rackCableRoute(sw(port, faces), far), null, undefined, 'target', column);
    const other = rackCablePath(rackCableRoute(far, sw(port, faces)), null, undefined, 'source', column);
    expect(other).toMatchObject({ labelX: one.labelX, labelY: one.labelY, align: one.align });
    return one;
  }
  function expectApart(badges: DrawnPath[], faces = both) {
    const rects = badges.map(badge => rectOf(badge, 17, RACK_BADGE_MAX_PX));
    for (let i = 0; i < rects.length; i++) {
      expect(rectsOverlap(rects[i], box(faces)), `badge ${i} on the rack`).toBe(false);
      for (let j = i + 1; j < rects.length; j++) expect(rectsOverlap(rects[i], rects[j]), `badges ${i} and ${j}`).toBe(false);
    }
  }

  it('with one face, stands the badges of a pointed-at switch\'s cables to the pair on opposite sides, at their device', () => {
    const front: RackFace[] = ['front'];
    const badges = (['left', 'right'] as const).map((side, port) => {
      const badge = markOf(half(side, front), port, front);
      expect(badge).toMatchObject({ labelY: half(side, front).handle.y, align: side });
      return badge;
    });
    expectApart(badges, front);
  });

  it('with both faces, stands the pair on the front\'s side, the left half over the middle of the unit, the right half under it', () => {
    const middle = at.y + unitTop(12) + 18;
    const [left, right] = [markOf(half('left'), 0), markOf(half('right'), 1)];
    expect(left).toMatchObject({ labelX: at.x - 6, labelY: middle - 0.5, align: 'above-left' });
    expect(right).toMatchObject({ labelX: at.x - 6, labelY: middle + 0.5, align: 'below-left' });
    expectApart([left, right]);
  });

  it('with both faces, keeps apart every badge of a pointed-at switch, whatever stands at one height', () => {
    const far: MountedEnd[] = [
      // The case left open: a right half on the front and a full-width device on the rear, one height.
      half('right'),
      mounted('server', { rack_position: 12, rack_units: 1, rack_face: 'rear', rack_depth: 'half' }, 'target-0'),
      // Two pairs of halves in units one over the other, and a 1U device under them.
      half('left'),
      mounted('minipc', { rack_position: 13, rack_half: 'left' }, 'target-0'),
      mounted('minipc', { rack_position: 13, rack_half: 'right' }, 'target-0'),
      mounted('server', { rack_position: 14, rack_units: 1 }, 'target-0'),
      mounted('server', { rack_position: 11, rack_units: 1 }, 'target-0'),
      // Vertical strips: a socket at the height of those devices, on either face and side,
      // and two short ones over each other in one channel.
      ...strips.map(({ face, side, slot, units }) =>
        mounted('pdu', { rack_position: slot, rack_face: face, rack_mount: 'side', rack_side: side, rack_units: units }, 'pwr-out-2'),
      ),
    ];
    const badges = far.map((end, port) => markOf(end, port));
    // The rear device stands on the rear's side; the strips over or under the rack.
    expect(badges[1]).toMatchObject({ labelX: box().x + box().width + 6, align: 'right' });
    for (const strip of badges.slice(7)) expect(strip.align).toMatch(/^(above|below)-/);
    expectApart(badges);
  });

  it.each([
    ['mini PCs, one face', ['front'] as RackFace[], 'minipc'],
    ['mini PCs, both faces', both, 'minipc'],
    ['switches, one face', ['front'] as RackFace[], 'switch'],
    ['switches, both faces', both, 'switch'],
  ] as const)('keeps apart the badges of the pair\'s cables to a card beside the rack, each on its own way out (%s)', (_, faces, type) => {
    // Both cabled to ports of a switch card left of the rack and lower down.
    const card = { point: { x: at.x - 400, y: at.y + 900 } };
    const badges = (['left', 'right'] as const).map(side => {
      const route = rackCableRoute(half(side, faces, type), card);
      if (route.inside || !route.source) throw new Error('the cable leaves the rack');
      const leg = route.source;
      const badge = rackCablePath(route, { path: 'M0 0', labelX: 0, labelY: 0 }, {
        source: { ...leg.exit, position: Position.Left },
        target: { ...card.point, position: Position.Bottom },
      });
      expect(leg.side).toBe('left');
      const rect = rectOf(badge, h);
      // Standing on the way out, 3 px over the line.
      expect(rect.y + h).toBe(leg.exit.y - 3);
      expect(rect.x + rect.width).toBe(leg.exit.x - 26);
      return { rect, exit: leg.exit };
    });
    expect(rectsOverlap(badges[0].rect, badges[1].rect)).toBe(false);
    for (const { rect } of badges) expect(rectsOverlap(rect, box(faces))).toBe(false);
  });

  // The parallel cables of two devices, numbered as the canvas numbers them (`withRackCables`).
  function columnsOf(devices: Array<{ id: string; type: HardwareType; details: Record<string, unknown> }>, edges: Edge[]) {
    const ends = rackedEnds([
      { id: 'rack', name: 'Rack', type: 'rack', details: { rack_size: 24 } },
      ...devices.map(device => ({ ...device, name: device.id, parent_id: 'rack' })),
    ]);
    return new Map(withRackCables(edges, ends).map(edge => [edge.id, (edge.data?.[RACK_CABLE_KEY] as RackCable).parallel ?? 0]));
  }
  const switchDetails = { rack_position: 1, ports: 48 };
  /** 1U servers at U-rows 9, 10 and 11, each on the switch by its uplink, its second NIC and its BMC. */
  const servers = [9, 10, 11].map(slot => ({ id: `s${slot}`, type: 'server' as HardwareType, details: { rack_position: slot, nic_count: 2, bmc: true } }));
  const parallel: Edge[] = servers.flatMap(({ id }, n) =>
    (['target-0', 'nic-1', 'bmc'] as const).map((handle, k) => ({
      id: `${id}-${handle}`,
      source: n % 2 ? id : 'sw',
      target: n % 2 ? 'sw' : id,
      sourceHandle: n % 2 ? handle : `eth${3 * n + k}`,
      targetHandle: n % 2 ? `eth${3 * n + k}` : handle,
    })),
  );

  it.each([['one face', ['front'] as RackFace[]], ['both faces', both]])(
    'stands the badges of three parallel cables in columns of their own, whichever end is pointed at (%s)',
    (_, faces) => {
      const columns = columnsOf([{ id: 'sw', type: 'switch', details: switchDetails }, ...servers], parallel);
      const serverEnd = (id: string, handle: string) =>
        mounted('server', servers.find(server => server.id === id)!.details, handle, faces);
      const switchEnd = (handle: string) => mounted('switch', switchDetails, handle, faces);
      const endsOf = (edge: Edge) => {
        const [serverId, serverHandle, switchHandle] =
          edge.source === 'sw' ? [edge.target, edge.targetHandle!, edge.sourceHandle!] : [edge.source, edge.sourceHandle!, edge.targetHandle!];
        return { server: serverEnd(serverId, serverHandle), port: switchEnd(switchHandle) };
      };
      // The switch pointed at: the badges stand at the servers' ears, three to a unit.
      const atServers = parallel.map(edge => {
        const { server, port } = endsOf(edge);
        return rackCablePath(rackCableRoute(port, server), null, undefined, 'target', columns.get(edge.id));
      });
      expect(new Set(parallel.map(edge => columns.get(edge.id)))).toEqual(new Set([0, 1, 2]));
      expectApart(atServers, faces);
      // One server pointed at: its three badges stand at the switch's ports, all in one row.
      const atSwitch = parallel.filter(edge => edge.id.startsWith('s10-')).map(edge => {
        const { server, port } = endsOf(edge);
        return rackCablePath(rackCableRoute(server, port), null, undefined, 'target', columns.get(edge.id));
      });
      expect(new Set(atSwitch.map(badge => badge.labelY)).size).toBe(1);
      expectApart(atSwitch, faces);
    },
  );

  it('keeps apart the parallel cables of a half-width device and the other half of its unit, with both faces shown', () => {
    const left = { rack_position: 12, rack_half: 'left', nic_count: 2 };
    const right = { rack_position: 12, rack_half: 'right' };
    const edges: Edge[] = [
      { id: 'l0', source: 'sw', target: 'left', sourceHandle: 'eth0', targetHandle: 'target-0' },
      { id: 'l1', source: 'left', target: 'sw', sourceHandle: 'nic-1', targetHandle: 'eth1' },
      { id: 'r0', source: 'sw', target: 'right', sourceHandle: 'eth2', targetHandle: 'target-0' },
    ];
    const columns = columnsOf(
      [
        { id: 'sw', type: 'switch', details: switchDetails },
        { id: 'left', type: 'minipc', details: left },
        { id: 'right', type: 'minipc', details: right },
      ],
      edges,
    );
    expect(Object.fromEntries(columns)).toEqual({ l0: 0, l1: 1, r0: 0 });
    const badges = [
      markOf(mounted('minipc', left, 'target-0'), 0, both, columns.get('l0')),
      markOf(mounted('minipc', left, 'nic-1'), 1, both, columns.get('l1')),
      markOf(mounted('minipc', right, 'target-0'), 2, both, columns.get('r0')),
    ];
    expect(badges[1]).toMatchObject({ labelX: badges[0].labelX - RACK_BADGE_MAX_PX - 6, align: 'above-left' });
    expectApart(badges);
  });
});
