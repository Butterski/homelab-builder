import type { Edge, Node } from '@xyflow/react';
import type { HardwareNode } from '../../../types';
import type { Build } from '../api/builds';
import { mapBuildToFlow } from './build-mapper';
import { cableBadges, withCableBadges } from './cable-badges';
import { rackedEnds, withRackCables } from './rack/cables';
import { wanDevices } from './wan';
import { flowNodesOf, repairClashes, settleRacks } from './rack/canvas';
import { cabledHandles, rackCanvas } from './rack/view';
import { portInfoOf } from '../components/rack-art-data';

/**
 * Devices as a canvas outside the builder draws them: racks as elevations with
 * what is mounted in them as front panels, the device on the provider's line
 * marked, and cables with their line and bond badges, as on the builder's canvas.
 * What is mounted and the accessories stay where they are: a place in a rack is
 * changed only in the builder.
 */
export function flowOfHardware(
  devices: HardwareNode[],
  cables: Edge[],
): { hardwareNodes: HardwareNode[]; nodes: Node[]; edges: Edge[] } {
  const hardwareNodes = repairClashes(settleRacks(devices));
  const lines = new Set(wanDevices(hardwareNodes, cables).map(device => device.id));
  const { racks, panels, classicCards } = rackCanvas(hardwareNodes);
  const cabled = cabledHandles(cables);
  const portInfo = portInfoOf(hardwareNodes, cables);
  const nodes = flowNodesOf(hardwareNodes).map(node => {
    const rackView = racks.get(node.id);
    const panel = panels.get(node.id);
    const classicUnits = classicCards.get(node.id);
    if (!rackView && !panel && classicUnits === undefined && !lines.has(node.id)) return node;
    return {
      ...node,
      ...(panel || classicUnits !== undefined ? { draggable: false } : {}),
      data: {
        ...node.data,
        ...(rackView ? { rackView, fixedItems: true } : {}),
        ...(panel ? { ...panel, cabled: cabled.get(node.id) ?? '', portInfo: portInfo.get(node.id) } : {}),
        ...(classicUnits !== undefined ? { classicUnits } : {}),
        ...(lines.has(node.id) ? { isLine: true } : {}),
      },
    };
  });
  return {
    hardwareNodes,
    nodes,
    edges: withRackCables(withCableBadges(cables, cableBadges(hardwareNodes, cables)), rackedEnds(hardwareNodes)),
  };
}

/** A build as a canvas outside the builder draws it. */
export function flowOfBuild(build: Build): { nodes: Node[]; edges: Edge[] } {
  const { hardwareNodes, edges } = mapBuildToFlow(build, { repair: false });
  const { nodes, edges: drawn } = flowOfHardware(hardwareNodes, edges);
  return { nodes, edges: drawn };
}
