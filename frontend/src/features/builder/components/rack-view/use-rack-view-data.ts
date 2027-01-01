import { useMemo } from 'react';
import type { HardwareNode } from '../../../../types';
import { useBuilderStore } from '../../store/builder-store';
import { isRackable } from '../../lib/rack/geometry';

// What the rack view reads of the builder store: its rack, the devices mounted
// in it, the devices that could be mounted and are in no rack (the tray), and
// the racks of the build (the header's select). The selector runs on every
// change of the store, a drag frame of any card included: it does nothing
// while the device list is the same array, and hands back the same object
// while what the view shows of it is the same (pitfall 42).

export interface RackViewData {
  rack: HardwareNode | null;
  /** Mounted in the rack, in the order of the device list. */
  devices: HardwareNode[];
  /** Mountable devices in no rack. */
  tray: HardwareNode[];
  racks: Array<{ id: string; name: string }>;
}

const sameItems = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, i) => item === b[i]);
const sameRacks = (a: RackViewData['racks'], b: RackViewData['racks']) =>
  a.length === b.length && a.every((rack, i) => rack.id === b[i].id && rack.name === b[i].name);

const EMPTY: RackViewData = { rack: null, devices: [], tray: [], racks: [] };

export function rackViewSelector(rackId: string) {
  let seen: HardwareNode[] | null = null;
  let last = EMPTY;
  return (state: { hardwareNodes: HardwareNode[] }): RackViewData => {
    if (state.hardwareNodes === seen) return last;
    seen = state.hardwareNodes;
    let rack: HardwareNode | null = null;
    const devices: HardwareNode[] = [];
    const tray: HardwareNode[] = [];
    const racks: RackViewData['racks'] = [];
    for (const node of state.hardwareNodes) {
      if (node.type === 'rack') {
        racks.push({ id: node.id, name: node.name });
        if (node.id === rackId) rack = node;
      } else if (node.parent_id === rackId) {
        if (isRackable(node.type)) devices.push(node);
      } else if (!node.parent_id && isRackable(node.type)) {
        tray.push(node);
      }
    }
    const next: RackViewData = {
      rack,
      devices: sameItems(devices, last.devices) ? last.devices : devices,
      tray: sameItems(tray, last.tray) ? last.tray : tray,
      racks: sameRacks(racks, last.racks) ? last.racks : racks,
    };
    if (next.rack === last.rack && next.devices === last.devices && next.tray === last.tray && next.racks === last.racks) {
      return last;
    }
    last = next;
    return next;
  };
}

export function useRackViewData(rackId: string): RackViewData {
  const selector = useMemo(() => rackViewSelector(rackId), [rackId]);
  return useBuilderStore(selector);
}

/** Read only: a proposal is reviewed, or the build is not loaded. The note says why; null when it can be edited. */
export function useRackViewLock(): string | null {
  return useBuilderStore(state =>
    state.proposalPreview
      ? 'A proposal is being reviewed: the rack can be changed again once the review is closed.'
      : state.buildStatus !== 'ready'
        ? 'The project is still loading: the rack can be changed once it is open.'
        : null,
  );
}
