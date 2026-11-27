import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { cn } from '@/lib/utils';
import { useAddressPlan } from '../api/address-plan';
import { issuesById } from '../lib/issues';
import { useAddressPlanPanel } from '../store/address-plan-panel';
import { DevicesTable } from './devices-table';
import { NetworksSection } from './networks-section';

type Tab = 'devices' | 'networks';

const TABS: ReadonlyArray<[Tab, string]> = [
  ['devices', 'Devices'],
  ['networks', 'Networks'],
];

/** What the dialog holds; mounted only while it is open, so nothing here runs during a drag. */
function AddressPlanBody() {
  const [tab, setTab] = useState<Tab>('devices');
  const { data: plan, isLoading, isError } = useAddressPlan();
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  const reviewing = useBuilderStore(state => state.proposalPreview !== null);
  const unsaved = useBuilderStore(state => state.hasUnsavedChanges());
  const issues = useMemo(() => issuesById(plan?.issues ?? []), [plan]);
  // A review never touches the live graph, and a build that is not loaded is not saved.
  const locked = reviewing || !ready;

  return (
    <>
      <DialogHeader className="border-b px-6 py-4">
        <DialogTitle>Address plan</DialogTitle>
        <DialogDescription>
          How each device gets its address, and the settings of each network. Changes are saved
          with the build.
        </DialogDescription>
        <div className="flex gap-1 pt-2" role="tablist" aria-label="Address plan">
          {TABS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === value
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5" role="tabpanel">
        {reviewing && (
          <p className="text-sm text-muted-foreground">
            A proposal is being reviewed. Apply or reject it to change addresses.
          </p>
        )}
        {!ready && (
          <p className="text-sm text-muted-foreground">
            The build is not loaded yet. Its address plan shows once it is.
          </p>
        )}
        {ready && unsaved && (
          <p className="text-sm text-muted-foreground">
            Saving your changes. The plan updates when they are saved.
          </p>
        )}
        {ready && isLoading && !plan && (
          <p className="text-sm text-muted-foreground">Calculating the addresses...</p>
        )}
        {ready && isError && !plan && (
          <p className="text-sm text-destructive">
            The address plan could not be loaded. Save the build and open it again.
          </p>
        )}
        {plan && tab === 'devices' && <DevicesTable plan={plan} issues={issues} locked={locked} />}
        {plan && tab === 'networks' && (
          <NetworksSection plan={plan} issues={issues} locked={locked} />
        )}
      </div>
    </>
  );
}

/**
 * The address plan of the open build: every device's address mode and
 * address, and per network its gateway, DHCP, role ranges and reservations.
 * Every edit goes to the builder store, and the autosave saves it.
 */
export function AddressPlanPanel() {
  const open = useAddressPlanPanel(state => state.open);
  const setOpen = useAddressPlanPanel(state => state.setOpen);

  // Leaving the builder closes it, so it does not open again with another build.
  useEffect(() => () => setOpen(false), [setOpen]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[88vh] max-w-5xl flex-col gap-0 p-0">
        <AddressPlanBody />
      </DialogContent>
    </Dialog>
  );
}
