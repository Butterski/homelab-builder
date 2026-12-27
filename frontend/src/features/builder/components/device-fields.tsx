import { memo, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import type { HardwareNode, HardwareSpec } from '../../../types';
import { DEVICE_CATEGORIES, deviceCategoryOf } from '../lib/device-categories';
import { UPLINK_KIND_LABELS, wanDevices } from '../lib/wan';
import { useBuilderStore } from '../store/builder-store';
import { FIELD_LABEL, SECTION_HEADING } from './panel-styles';

const selectClass =
  'h-8 w-full rounded-md border border-input bg-background px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50';

/** Writes one detail of a device at once; nothing is written during a review or before the build is ready. */
function useDetailWriter(nodeId: string) {
  const locked = useBuilderStore(
    state => state.proposalPreview !== null || state.buildStatus !== 'ready',
  );
  const write = <K extends keyof HardwareSpec>(key: K, value: HardwareSpec[K] | undefined) => {
    const state = useBuilderStore.getState();
    if (state.proposalPreview !== null || state.buildStatus !== 'ready') return;
    const current = state.hardwareNodes.find(node => node.id === nodeId);
    if (!current || current.details?.[key] === value) return;
    const details: HardwareSpec = { ...current.details };
    if (value === undefined) delete details[key];
    else details[key] = value;
    state.updateHardware(nodeId, { details });
  };
  return { locked, write };
}

/** The kind of a generic device, which also picks its sign on the canvas. */
export const DeviceKindField = memo(function DeviceKindField({ node }: { node: HardwareNode }) {
  const { locked, write } = useDetailWriter(node.id);
  if (node.type !== 'device') return null;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="device-kind" className={FIELD_LABEL}>
        Kind
      </Label>
      <select
        id="device-kind"
        className={selectClass}
        disabled={locked}
        value={deviceCategoryOf(node.details).id}
        onChange={event => write('category', event.target.value)}
      >
        {DEVICE_CATEGORIES.map(category => (
          <option key={category.id} value={category.id}>
            {category.label}
          </option>
        ))}
      </select>
    </div>
  );
});

const mbps = (value: string) => {
  const number = Number(value);
  return value === '' || !Number.isFinite(number) || number <= 0 ? undefined : Math.min(number, 100000);
};

/** The provider's line on the device that connects to it. */
export const InternetLineFields = memo(function InternetLineFields({ node }: { node: HardwareNode }) {
  // Worked out when the devices or cables change, not on every store update.
  const { hardwareNodes, edges } = useBuilderStore(
    useShallow(state => ({ hardwareNodes: state.hardwareNodes, edges: state.edges })),
  );
  const isWan = useMemo(
    () => wanDevices(hardwareNodes, edges).some(device => device.id === node.id),
    [hardwareNodes, edges, node.id],
  );
  const { locked, write } = useDetailWriter(node.id);
  if (!isWan) return null;
  const details = node.details ?? {};
  return (
    <fieldset className="space-y-2 border-t pt-3">
      <legend className={`${SECTION_HEADING} float-left mb-2 w-full`}>Internet line</legend>
      <div className="clear-left grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="line-down" className={FIELD_LABEL}>
            Download (Mbps)
          </Label>
          <Input
            id="line-down"
            type="number"
            min={0}
            className="h-8 font-mono text-xs"
            disabled={locked}
            value={details.uplink_down_mbps ?? ''}
            onChange={event => write('uplink_down_mbps', mbps(event.target.value))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="line-up" className={FIELD_LABEL}>
            Upload (Mbps)
          </Label>
          <Input
            id="line-up"
            type="number"
            min={0}
            className="h-8 font-mono text-xs"
            disabled={locked}
            value={details.uplink_up_mbps ?? ''}
            onChange={event => write('uplink_up_mbps', mbps(event.target.value))}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="line-kind" className={FIELD_LABEL}>
          Kind
        </Label>
        <select
          id="line-kind"
          className={selectClass}
          disabled={locked}
          value={details.uplink_kind ?? ''}
          onChange={event =>
            write('uplink_kind', (event.target.value || undefined) as HardwareSpec['uplink_kind'])
          }
        >
          <option value="">Not set</option>
          {Object.entries(UPLINK_KIND_LABELS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
    </fieldset>
  );
});
