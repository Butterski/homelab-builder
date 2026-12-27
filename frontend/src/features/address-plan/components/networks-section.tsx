import { Fragment, useState } from 'react';
import { Missing } from '@/features/table-view/components/cell-input';
import { cn } from '@/lib/utils';
import type { AddressPlan, PlanIssue } from '../api/address-plan';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { IPv6Section, SubnetInput } from './ipv6-section';
import { IssueList } from './issue-list';
import { NetworkEditor } from './network-editor';

/** Every network of the build, and the settings of the one picked. */
export function NetworksSection({
  plan,
  issues,
  locked,
}: {
  plan: AddressPlan;
  issues: Map<string, PlanIssue[]>;
  locked: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const ipv6 = useBuilderStore(state => state.buildSettings.ipv6?.enabled ?? false);
  const networkIds = plan.networks.map(network => network.id);
  const selected =
    plan.networks.find(network => network.id === selectedId) ?? plan.networks[0] ?? null;

  if (!selected) {
    return (
      <div className="space-y-6">
        <IPv6Section locked={locked} networkIds={networkIds} />
        <p className="app-empty-state text-sm text-muted-foreground">
          There is no network yet. Add a router and connect devices to it.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <IPv6Section locked={locked} networkIds={networkIds} />
      <div className="app-table-scroll">
        <table className="app-table">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-[1] bg-background pr-4">
                Network
              </th>
              <th scope="col">IPv4 subnet</th>
              <th scope="col">Gateway</th>
              <th scope="col">DHCP</th>
              <th scope="col">DHCP pool</th>
              <th scope="col" className="is-end">
                Capacity
              </th>
              <th scope="col" className="is-end">
                Assigned
              </th>
              <th scope="col" className="is-end">
                Free
              </th>
              {ipv6 && <th scope="col">IPv6 network</th>}
              {ipv6 && <th scope="col">IPv6 subnet number</th>}
            </tr>
          </thead>
          <tbody>
            {plan.networks.map(network => {
              const networkIssues = issues.get(network.id);
              return (
                <Fragment key={network.id}>
                  <tr className={cn('whitespace-nowrap [&>*]:align-middle', networkIssues && '[&>*]:border-b-0')}>
                    <th scope="row" className="sticky left-0 z-[1] bg-background pr-4">
                      <button
                        type="button"
                        className="app-link block max-w-[16rem] truncate text-left"
                        title={network.name}
                        aria-pressed={network.id === selected.id}
                        onClick={() => setSelectedId(network.id)}
                      >
                        {network.name}
                      </button>
                    </th>
                    <td className="is-figure">{network.subnet || <Missing />}</td>
                    <td className="is-figure">{network.gateway || <Missing />}</td>
                    <td>{network.dhcp_enabled ? 'On' : 'Off'}</td>
                    <td className="is-figure">
                      {network.dhcp_enabled && network.dhcp_pool?.start ? (
                        `${network.dhcp_pool.start} to ${network.dhcp_pool.end}`
                      ) : (
                        <Missing />
                      )}
                    </td>
                    <td className="is-figure is-end">{network.capacity}</td>
                    <td className="is-figure is-end">{network.assigned}</td>
                    <td className="is-figure is-end">{network.free}</td>
                    {ipv6 && <td className="is-figure">{network.ipv6_prefix || <Missing />}</td>}
                    {ipv6 && (
                      <td>
                        <SubnetInput
                          key={String(plan.revision)}
                          networkId={network.id}
                          name={network.name}
                          networkIds={networkIds}
                          locked={locked}
                        />
                      </td>
                    )}
                  </tr>
                  {networkIssues && (
                    <tr>
                      {/* The warnings of a network on their own line, under it, at full width. */}
                      <td colSpan={ipv6 ? 10 : 8} className="pt-0">
                        {/* Kept in view and wrapped when the table scrolls sideways on a phone. */}
                        <div className="sticky left-0 max-w-[calc(100vw-4rem)]">
                          <IssueList issues={networkIssues} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <NetworkEditor
        key={selected.id}
        network={selected}
        zones={plan.zones}
        issues={issues.get(selected.id)}
        locked={locked}
      />
    </div>
  );
}
