import { useMemo } from 'react';
import { Network, ShieldCheck, Table2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '../../../components/ui/button';
import { useBuilderStore } from '../store/builder-store';
import { usesHiddenFeatures } from '../lib/simple-mode';
import { useAddressPlanPanel } from '../../address-plan/store/address-plan-panel';
import { useTrafficPanel } from '../../traffic/store/traffic-panel';
import { useTableViewPanel } from '../../table-view/store/table-view-panel';

/** Addresses, Traffic and Table: the header buttons simple mode leaves out. */
export function AdvancedHeaderButtons() {
  const simpleMode = useBuilderStore(state => state.simpleMode);
  const openAddressPlan = useAddressPlanPanel(state => state.setOpen);
  const openTraffic = useTrafficPanel(state => state.setOpen);
  const openTableView = useTableViewPanel(state => state.setOpen);
  if (simpleMode) return null;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => openAddressPlan(true)}
        title="Open the address plan"
        size="sm"
        className="builder-control-button h-10 px-3"
      >
        <Network className="size-4" />
        <span className="builder-action-label ml-2">Addresses</span>
      </Button>

      <Button
        variant="outline"
        onClick={() => openTraffic(true)}
        title="Open the traffic matrix"
        size="sm"
        className="builder-control-button h-10 px-3"
      >
        <ShieldCheck className="size-4" />
        <span className="builder-action-label ml-2">Traffic</span>
      </Button>

      <Button
        variant="outline"
        onClick={() => openTableView(true)}
        title="Open the table view"
        size="sm"
        className="builder-control-button h-10 px-3"
      >
        <Table2 className="size-4" />
        <span className="builder-action-label ml-2">Table</span>
      </Button>
    </>
  );
}

/** In simple mode, says that the build uses something hidden and offers the full interface. */
export function HiddenSettingsNotice({ onShowAll }: { onShowAll: () => void }) {
  const { simpleMode, hardwareNodes, edges, buildSettings } = useBuilderStore(
    useShallow(state => ({
      simpleMode: state.simpleMode,
      hardwareNodes: state.hardwareNodes,
      edges: state.edges,
      buildSettings: state.buildSettings,
    })),
  );
  const hidden = useMemo(
    () => simpleMode && usesHiddenFeatures(hardwareNodes, edges, buildSettings),
    [simpleMode, hardwareNodes, edges, buildSettings],
  );
  if (!hidden) return null;
  return (
    <p role="status" className="builder-control-button flex h-10 items-center gap-1.5 px-3 text-sm text-muted-foreground">
      <span className="whitespace-nowrap">Some settings are hidden.</span>
      <button
        type="button"
        onClick={onShowAll}
        title="Switch to the full interface"
        className="whitespace-nowrap rounded-sm font-medium text-foreground underline underline-offset-2 hover:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Show all
      </button>
    </p>
  );
}
