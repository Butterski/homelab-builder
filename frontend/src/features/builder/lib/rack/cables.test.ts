import type { Edge } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { HardwareType } from '../../../../types';
import { segmentCutsRect, segmentsOf } from '../layout/geometry';
import { cableRoute } from '../layout/route';
import type { Side } from '../layout/types';
import {
  exitLeg,
  LANE_PITCH_PX,
  laneX,
  panelHandleSide,
  plinthY,
  RACK_CABLE_KEY,
  rackCableRoute,
  rackedEnds,
  sideTowards,
  withRackCables,
  TRAY_Y,
  type CableEnd,
  type MountedEnd,
  type Point,
  type RackCable,
  type RackPlace,
} from './cables';
import {
  elevationWidth,
  faceLeft,
  mountOf,
  mountRect,
  PANEL_INSET_PX,
  RACK_BODY_TOP,
  RACK_DUCT_PX,
  RACK_EQUIPMENT_PX,
  RACK_RAIL_PX,
  RACK_UNIT_PX,
  stripRect,
  panelHandles,
  rackBox,
  rackItemsOf,
  rackSpecOf,
  unitTop,
  unitsRect,
  type Rect,
  type RackFace,
} from './geometry';

const RACK_AT = { x: 1000, y: 500 };

interface Device {
  id: string;
  type: HardwareType;
  details: Record<string, unknown>;
}

/** A rack with devices in it, and what the router needs to know about each of their handles. */
function rackWith(
  devices: Device[],
  faces: RackFace[],
  details: Record<string, unknown> = {},
  at: Point = RACK_AT,
  rackId = 'rack',
) {
  const spec = rackSpecOf({ rack_size: 12, ...details });
  const mounts = new Map(devices.map(device => [device.id, mountOf(device.type, device.details)]));
  const place: RackPlace = {
    ...at,
    spec,
    faces,
    strips: devices.flatMap(device => {
      const mount = mounts.get(device.id)!;
      return mount.side ? [{ face: mount.face, side: mount.side, slot: mount.slot!, units: mount.units }] : [];
    }),
  };
  const panelOf = (id: string) => mountRect(spec, faces, mounts.get(id)!)!;
  const end = (id: string, handle: string): MountedEnd => {
    const device = devices.find(entry => entry.id === id)!;
    const mount = { ...mounts.get(id)!, slot: mounts.get(id)!.slot! };
    const panel = panelOf(id);
    const found = panelHandles(device.type, device.details, mount, panel).find(entry => entry.id === handle)!;
    return {
      rackId,
      rack: place,
      mount,
      handle: { side: found.side, x: at.x + panel.x + found.x, y: at.y + panel.y + found.y },
    };
  };
  /** Every panel, strip and accessory, in canvas coordinates. */
  const panels: Rect[] = [
    ...devices.map(device => panelOf(device.id)),
    ...rackItemsOf(details.rack_items, spec.size).map(item => unitsRect(spec, faces, item)),
  ].map(rect => ({ ...rect, x: rect.x + at.x, y: rect.y + at.y }));
  return { spec, place, end, panels, panelOf };
}

/** The whole route of a cable as one list of points. */
function pointsOf(source: CableEnd, target: CableEnd): Point[] {
  const route = rackCableRoute(source, target);
  if (route.inside) return route.points;
  return [...(route.source?.points ?? []), ...(route.target?.points.toReversed() ?? [])];
}

/** The route of a cable between two devices of one rack. */
function insidePoints(source: CableEnd, target: CableEnd): Point[] {
  const route = rackCableRoute(source, target);
  if (!route.inside) throw new Error('the cable leaves the rack');
  return route.points;
}

function expectOrthogonal(points: Point[]) {
  for (const segment of segmentsOf(points)) {
    expect(segment.a.x === segment.b.x || segment.a.y === segment.b.y, JSON.stringify(segment)).toBe(true);
  }
}

const server: Device = { id: 'server', type: 'server', details: { rack_position: 6, rack_units: 2 } };
const core: Device = { id: 'core', type: 'switch', details: { rack_position: 1, ports: 24 } };

/** Both faces, full and half-width devices, two strips and accessories. */
function crowdedRack(at: Point = RACK_AT, rackId = 'rack') {
  const devices: Device[] = [
    { id: 'router', type: 'router', details: { rack_position: 0, ports: 4 } },
    { id: 'core', type: 'switch', details: { rack_position: 2, ports: 24 } },
    { id: 'left', type: 'switch', details: { rack_position: 4, rack_half: 'left', ports: 4 } },
    { id: 'right', type: 'sbc', details: { rack_position: 4, rack_half: 'right' } },
    { id: 'server', type: 'server', details: { rack_position: 6, rack_units: 2, nic_count: 2, bmc: true } },
    { id: 'nas', type: 'nas', details: { rack_position: 9, rack_units: 2, rack_face: 'rear', rack_depth: 'half' } },
    { id: 'rear-half', type: 'switch', details: { rack_position: 1, rack_face: 'rear', rack_half: 'right', ports: 4 } },
    { id: 'ups', type: 'ups', details: { rack_position: 10, rack_units: 2 } },
    { id: 'strip', type: 'pdu', details: { rack_position: 3, rack_mount: 'side', rack_side: 'left', rack_units: 6 } },
    { id: 'rear-strip', type: 'pdu', details: { rack_position: 0, rack_face: 'rear', rack_mount: 'side', rack_side: 'right', rack_units: 10 } },
  ];
  const items = [
    { id: 'patch', kind: 'patch_panel', position: 3, units: 1 },
    { id: 'blank', kind: 'blank', position: 8, units: 1 },
    { id: 'brush', kind: 'brush', position: 5, units: 1, face: 'rear' },
  ];
  return { rack: rackWith(devices, ['front', 'rear'], { rack_items: items }, at, rackId), devices };
}

/** Every handle of every device in a rack. */
function allEnds(rack: ReturnType<typeof rackWith>, devices: Device[]): MountedEnd[] {
  return devices.flatMap(device => {
    const panel = rack.panelOf(device.id);
    return panelHandles(device.type, device.details, mountOf(device.type, device.details), panel).map(handle =>
      rack.end(device.id, handle.id),
    );
  });
}

describe('panelHandleSide', () => {
  it('puts every handle on the edge panelHandles puts it on', () => {
    const cases: Device[] = [
      core,
      { ...server, details: { ...server.details, nic_count: 2, bmc: true } },
      { id: 'half', type: 'sbc', details: { rack_position: 0, rack_half: 'right' } },
      { id: 'strip', type: 'pdu', details: { rack_position: 0, rack_mount: 'side', rack_side: 'left', rack_units: 6 } },
      { id: 'ups', type: 'ups', details: { rack_position: 0, rack_half: 'left' } },
    ];
    for (const device of cases) {
      const mount = { ...mountOf(device.type, device.details), slot: 0 };
      for (const handle of panelHandles(device.type, device.details, mount, { width: 100, height: 26 })) {
        expect(panelHandleSide(handle.id, mount), `${device.id} ${handle.id}`).toBe(handle.side);
      }
    }
  });
});

describe('rackedEnds', () => {
  const devices = (rack: Record<string, unknown>) => [
    { id: 'rack', name: 'Rack', type: 'rack', details: { rack_size: 12, ...rack } },
    { id: 'sw', name: 'Switch', type: 'switch', parent_id: 'rack', details: { rack_position: 3 } },
    { id: 'pc', name: 'PC', type: 'pc' },
  ];
  const cables = [{ id: 'c', source: 'sw', target: 'pc', sourceHandle: 'eth0', targetHandle: 'target-0' }];

  it('hands a cable what it needs of the rack of a mounted device', () => {
    const ends = rackedEnds(devices({}));
    expect(ends.get('sw')).toMatchObject({ rackId: 'rack', faces: ['front'], mount: { slot: 3, face: 'front' } });
    const [drawn] = withRackCables(cables, ends);
    expect(drawn.data?.[RACK_CABLE_KEY]).toMatchObject({ source: { rackId: 'rack' } });
    // Nothing changed: the same object, so the cable does not render again.
    expect(withRackCables(cables, rackedEnds(devices({})))[0]).toBe(drawn);
  });

  it('numbers the parallel cables inside a rack between two devices, the same way whichever way they were drawn', () => {
    const crowd = [
      { id: 'rack', name: 'Rack', type: 'rack', details: { rack_size: 12 } },
      { id: 'sw', name: 'Switch', type: 'switch', parent_id: 'rack', details: { rack_position: 0, ports: 24 } },
      { id: 'srv', name: 'Server', type: 'server', parent_id: 'rack', details: { rack_position: 2, nic_count: 2, bmc: true } },
      { id: 'nas', name: 'NAS', type: 'nas', parent_id: 'rack', details: { rack_position: 4 } },
    ];
    const ends = rackedEnds(crowd);
    const parallelOf = (edges: Edge[]) =>
      Object.fromEntries(withRackCables(edges, ends).map(edge => [edge.id, (edge.data?.[RACK_CABLE_KEY] as RackCable).parallel ?? 0]));
    const three: Edge[] = [
      { id: 'b', source: 'sw', target: 'srv', sourceHandle: 'eth5', targetHandle: 'bmc' },
      { id: 'n', source: 'srv', target: 'sw', sourceHandle: 'nic-1', targetHandle: 'eth3' },
      { id: 'u', source: 'sw', target: 'srv', sourceHandle: 'eth1', targetHandle: 'target-0' },
      { id: 'lone', source: 'sw', target: 'nas', sourceHandle: 'eth2', targetHandle: 'target-0' },
    ];
    // The uplink first, then the second NIC, then the BMC; a lone cable has no place.
    expect(parallelOf(three)).toEqual({ u: 0, n: 1, b: 2, lone: 0 });
    // In another order and drawn the other way round: the same places.
    const turned = three.toReversed().map(edge =>
      edge.id === 'u'
        ? { ...edge, source: edge.target, target: edge.source, sourceHandle: edge.targetHandle, targetHandle: edge.sourceHandle }
        : edge,
    );
    expect(parallelOf(turned)).toEqual({ u: 0, n: 1, b: 2, lone: 0 });
  });

  it('leaves a classic rack out: a cable from a card in it is an ordinary card cable', () => {
    const ends = rackedEnds(devices({ rack_style: 'classic' }));
    expect(ends.size).toBe(0);
    expect(withRackCables(cables, ends)).toBe(cables);
  });
});

describe('laneX', () => {
  it('spreads the lanes evenly over the part of a channel a strip leaves free', () => {
    for (const faces of [['front'], ['front', 'rear']] as RackFace[][]) {
      for (const face of faces) {
        const spec = rackSpecOf({});
        const left = faceLeft(spec, faces, face);
        const strip = stripRect(spec, faces, { slot: 0, units: 1, face, side: 'left' });
        const xs = [0, 1, 2, 3].map(lane => laneX(spec, faces, { face, side: 'left' }, lane));
        // Clear of the strip and of the rail, with the same room between them.
        expect(xs[0]).toBeGreaterThan(strip.x + strip.width + 2);
        expect(xs[3]).toBeLessThan(left + RACK_DUCT_PX - 2);
        expect(new Set(xs.slice(1).map((x, i) => Math.round((x - xs[i]) * 1000)))).toEqual(new Set([Math.round(LANE_PITCH_PX * 1000)]));
        // The right channel mirrors the left one.
        const right = [0, 1, 2, 3].map(lane => laneX(spec, faces, { face, side: 'right' }, lane));
        right.forEach((x, lane) => expect(2 * left + elevationWidth(spec.width) - x).toBeCloseTo(xs[lane], 9));
      }
    }
  });
});

describe('rackCableRoute', () => {
  it('runs a cable between two devices of one rack down one lane of one channel', () => {
    const rack = rackWith([core, server], ['front']);
    const points = insidePoints(rack.end('core', 'eth3'), rack.end('server', 'target-0'));
    expectOrthogonal(points);
    // Down into the seam under the switch, to the lane of slot 1 in the left
    // channel, down that lane to the seam under the server, along it to the
    // gap beside the server, and up into its left ear.
    const lane = RACK_AT.x + laneX(rack.spec, ['front'], { face: 'front', side: 'left' }, 1);
    const seam = RACK_AT.y + unitTop(2);
    const serverSeam = RACK_AT.y + unitTop(8);
    const panelX = RACK_AT.x + rack.panelOf('server').x;
    const ear = rack.end('server', 'target-0').handle.y;
    expect(points).toContainEqual({ x: lane, y: seam });
    expect(points).toContainEqual({ x: lane, y: serverSeam });
    expect(points.slice(-3)).toEqual([
      { x: panelX - PANEL_INSET_PX / 2, y: serverSeam },
      { x: panelX - PANEL_INSET_PX / 2, y: ear },
      { x: panelX, y: ear },
    ]);
  });

  it('crosses from one face to the other through the nearer tray', () => {
    const rear: Device = { id: 'rear', type: 'nas', details: { rack_position: 2, rack_face: 'rear', rack_depth: 'half' } };
    const rack = rackWith([core, rear], ['front', 'rear']);
    const points = pointsOf(rack.end('core', 'eth0'), rack.end('rear', 'target-0'));
    expectOrthogonal(points);
    // High up in the rack: through the tray under the header, from the front's
    // right channel (next to the rear) to the rear's left one.
    const tray = RACK_AT.y + TRAY_Y;
    const from = RACK_AT.x + laneX(rack.spec, ['front', 'rear'], { face: 'front', side: 'right' }, 1);
    const to = RACK_AT.x + laneX(rack.spec, ['front', 'rear'], { face: 'rear', side: 'left' }, 2);
    expect(points).toContainEqual({ x: from, y: tray });
    expect(points).toContainEqual({ x: to, y: tray });
  });

  it('takes a cable from a rear device out of the rack on the side of the other end', () => {
    const rear: Device = { id: 'rear', type: 'switch', details: { rack_position: 10, rack_face: 'rear', ports: 8 } };
    const rack = rackWith([core, rear], ['front', 'rear']);
    const width = rackBox(rack.spec, ['front', 'rear']).width;
    // To the right: the rear's right channel is an outer one, so it leaves at the seam.
    const right = rackCableRoute(rack.end('rear', 'eth0'), { point: { x: RACK_AT.x + width + 400, y: RACK_AT.y + 600 } });
    expect(right.inside).toBe(false);
    const seam = RACK_AT.y + unitTop(11);
    expect(!right.inside && right.source).toMatchObject({ side: 'right', exit: { x: RACK_AT.x + width, y: seam } });
    // To the left: the rear's left channel is next to the front, so it leaves through the plinth.
    const left = rackCableRoute(rack.end('rear', 'eth0'), { point: { x: RACK_AT.x - 400, y: RACK_AT.y + 600 } });
    expect(!left.inside && left.source).toMatchObject({ side: 'left', exit: { x: RACK_AT.x, y: RACK_AT.y + plinthY(12) } });
  });

  it('runs a strip socket to an inlet in the strip channel', () => {
    const strip: Device = { id: 'strip', type: 'pdu', details: { rack_position: 2, rack_mount: 'side', rack_side: 'right', rack_units: 8 } };
    const rack = rackWith([server, strip], ['front']);
    const points = insidePoints(rack.end('strip', 'pwr-out-0'), rack.end('server', 'pwr-in-0'));
    expectOrthogonal(points);
    // Out of the strip's inner side into its lane, along it to the seam under
    // the server, into the gap beside it, and up into its right ear.
    const lane = RACK_AT.x + laneX(rack.spec, ['front'], { face: 'front', side: 'right' }, 2);
    const right = RACK_AT.x + rack.panelOf('server').x + rack.panelOf('server').width;
    const serverSeam = RACK_AT.y + unitTop(8);
    const ear = rack.end('server', 'pwr-in-0').handle.y;
    expect(points[0].x).toBe(RACK_AT.x + rack.panelOf('strip').x);
    expect(points[1].x).toBe(lane);
    expect(points.slice(2)).toEqual([
      { x: lane, y: serverSeam },
      { x: right + PANEL_INSET_PX / 2, y: serverSeam },
      { x: right + PANEL_INSET_PX / 2, y: ear },
      { x: right, y: ear },
    ]);
  });

  it('keeps the outputs of a half-width device in the channel on its own side', () => {
    const half: Device = { id: 'half', type: 'switch', details: { rack_position: 4, rack_half: 'left', ports: 4 } };
    const rack = rackWith([half], ['front']);
    const width = rackBox(rack.spec, ['front']).width;
    // Towards the left: straight out of the left channel at the seam under it.
    const left = exitLeg(rack.end('half', 'eth2'), 'left');
    expect(left).toMatchObject({ side: 'left', direct: true, exit: { x: RACK_AT.x, y: RACK_AT.y + unitTop(5) } });
    // Towards the right: up the left channel, along the tray, out on the right.
    const right = exitLeg(rack.end('half', 'eth2'), 'right');
    expect(right).toMatchObject({ side: 'right', direct: false, exit: { x: RACK_AT.x + width, y: RACK_AT.y + TRAY_Y } });
    const lane = RACK_AT.x + laneX(rack.spec, ['front'], { face: 'front', side: 'left' }, 0);
    expect(right.points).toContainEqual({ x: lane, y: RACK_AT.y + TRAY_Y });
    expectOrthogonal(left.points);
    expectOrthogonal(right.points);
  });

  it('runs tray cables under the face names, in the lower part of the tray', () => {
    expect(TRAY_Y).toBe(RACK_BODY_TOP - 4);
  });

  it('leaves a channel between the strips standing in it', () => {
    const strip: Device = { id: 'strip', type: 'pdu', details: { rack_position: 0, rack_mount: 'side', rack_side: 'left', rack_units: 8 } };
    const rack = rackWith([core, strip], ['front']);
    // The switch's seam is beside the strip: the cable goes up its lane to the
    // gap above the strip, the nearer one, before it leaves.
    const leg = exitLeg(rack.end('core', 'eth0'), 'left');
    expect(leg.exit).toEqual({ x: RACK_AT.x, y: RACK_AT.y + unitTop(0) });
    for (const segment of segmentsOf(leg.points)) expect(segmentCutsRect(segment, rack.panels[1])).toBe(false);
  });

  it('never crosses a panel, a strip, an accessory or a unit number', () => {
    const { rack, devices } = crowdedRack();
    const width = rackBox(rack.spec, ['front', 'rear']).width;
    // Where each unit number is written: on both rails of both faces, in its row
    // but for the seams above and below it.
    const numbers: Rect[] = [];
    for (const face of ['front', 'rear'] as RackFace[]) {
      const left = faceLeft(rack.spec, ['front', 'rear'], face);
      const rails = [left + RACK_DUCT_PX, left + RACK_DUCT_PX + RACK_RAIL_PX + RACK_EQUIPMENT_PX[rack.spec.width]];
      for (const x of rails) {
        for (let slot = 0; slot < rack.spec.size; slot++) {
          numbers.push({
            x: RACK_AT.x + x,
            y: RACK_AT.y + unitTop(slot) + PANEL_INSET_PX,
            width: RACK_RAIL_PX,
            height: RACK_UNIT_PX - 2 * PANEL_INSET_PX,
          });
        }
      }
    }
    const ends: CableEnd[] = allEnds(rack, devices);
    const outside: CableEnd[] = [
      { point: { x: RACK_AT.x - 300, y: RACK_AT.y - 200 } },
      { point: { x: RACK_AT.x + width + 300, y: RACK_AT.y + 100 } },
      { point: { x: RACK_AT.x + width / 2, y: RACK_AT.y + 900 } },
    ];
    let checked = 0;
    const wrong: string[] = [];
    for (const source of ends) {
      for (const target of [...ends, ...outside]) {
        if (source === target) continue;
        for (const segment of segmentsOf(pointsOf(source, target))) {
          if (segment.a.x !== segment.b.x && segment.a.y !== segment.b.y) wrong.push(`slanted ${JSON.stringify(segment)}`);
          const cut = rack.panels.find(panel => segmentCutsRect(segment, panel));
          if (cut) wrong.push(`${JSON.stringify(segment)} cuts ${JSON.stringify(cut)}`);
          const number = numbers.find(box => segmentCutsRect(segment, box));
          if (number) wrong.push(`${JSON.stringify(segment)} strikes the unit number at ${JSON.stringify(number)}`);
        }
        checked += 1;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(1000);
  });

  it('leaves a rack on the side facing the other end and never runs back across it', () => {
    const { rack, devices } = crowdedRack();
    const box = { ...RACK_AT, ...rackBox(rack.spec, ['front', 'rear']) };
    const ends = allEnds(rack, devices);
    // Cards all around the rack: beside it at the heights of its units, above, below, and off its corners.
    const others: Point[] = [];
    for (const dy of [-200, 30, 150, box.height / 2, box.height - 30, box.height + 200]) {
      for (const dx of [-150, box.width / 4, (3 * box.width) / 4, box.width + 150]) {
        others.push({ x: box.x + dx, y: box.y + dy });
      }
    }
    const wrong: string[] = [];
    for (const end of ends) {
      for (const other of others) {
        const inside = other.x > box.x && other.x < box.x + box.width && other.y > box.y && other.y < box.y + box.height;
        if (inside) continue;
        const leg = exitLeg(end, sideTowards(rack.place, other));
        // The other end is a card: its uplink on top or a port at the bottom,
        // and the cable may have been drawn either way.
        for (const side of ['top', 'bottom'] as Side[]) {
          const routes = [
            cableRoute(leg.exit, leg.side, other, side),
            cableRoute(other, side, leg.exit, leg.side),
          ];
          for (const route of routes) {
            const cut = segmentsOf(route).find(segment => segmentCutsRect(segment, box));
            if (cut) wrong.push(`${leg.side} exit ${JSON.stringify(leg.exit)} to ${side} ${JSON.stringify(other)}: ${JSON.stringify(cut)}`);
          }
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it('takes two racks standing over each other out on one side, never across a panel', () => {
    const top = crowdedRack();
    const box = rackBox(top.rack.spec, ['front', 'rear']);
    const topEnds = allEnds(top.rack, top.devices);
    const wrong: string[] = [];
    let checked = 0;
    // The second rack right below the first, and shifted sideways by part of its width.
    for (const shift of [0, 150, -150, box.width - 40, 40 - box.width]) {
      const below = crowdedRack({ x: RACK_AT.x + shift, y: RACK_AT.y + box.height + 120 }, 'below');
      const panels = [...top.rack.panels, ...below.rack.panels];
      for (const a of topEnds) {
        for (const b of allEnds(below.rack, below.devices)) {
          for (const [source, target] of [[a, b], [b, a]]) {
            const route = rackCableRoute(source, target);
            if (route.inside || !route.source || !route.target) throw new Error('both ends leave their racks');
            expect(route.source.side).toBe(route.target.side);
            const points = [
              ...route.source.points,
              ...cableRoute(route.source.exit, route.source.side, route.target.exit, route.target.side),
              ...route.target.points.toReversed(),
            ];
            for (const segment of segmentsOf(points)) {
              const cut = panels.find(panel => segmentCutsRect(segment, panel));
              if (cut) wrong.push(`shift ${shift}: ${JSON.stringify(segment)} cuts ${JSON.stringify(cut)}`);
            }
            checked += 1;
          }
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
  });

  it('takes a strip socket out on the left when the other end stands left of the rack', () => {
    // A strip in the rear's right channel feeding a card that stands left of
    // the rack, at a height inside it: up the strip's lane, along the tray,
    // out on the left; not out on the right and back across both faces.
    const { rack } = crowdedRack();
    const route = rackCableRoute(rack.end('rear-strip', 'pwr-out-0'), { point: { x: RACK_AT.x - 200, y: RACK_AT.y + 150 } });
    if (route.inside || !route.source) throw new Error('the cable stays in the rack');
    expect(route.source).toMatchObject({ side: 'left', direct: false, exit: { x: RACK_AT.x, y: RACK_AT.y + TRAY_Y } });
  });
});
