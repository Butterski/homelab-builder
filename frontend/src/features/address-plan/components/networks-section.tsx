import { useState } from 'react';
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
        <table className="app-table min-w-[48rem]">
          <thead>
            <tr>
              <th scope="col">Network</th>
              <th scope="col">Subnet</th>
              <th scope="col">Gateway</th>
              <th scope="col">DHCP</th>
              <th scope="col">Pool</th>
              <th scope="col" className="is-end">
                Capacity
              </th>
              <th scope="col" className="is-end">
                Assigned
              </th>
              <th scope="col" className="is-end">
                Free
              </th>
              {ipv6 && <th scope="col">IPv6</th>}
              {ipv6 && <th scope="col">Subnet</th>}
            </tr>
          </thead>
          <tbody>
            {plan.networks.map(network => (
              <tr key={network.id}>
                <th scope="row">
                  <button
                    type="button"
                    className="app-link text-left"
                    aria-pressed={network.id === selected.id}
                    onClick={() => setSelectedId(network.id)}
                  >
                    {network.name}
                  </button>
                  <IssueList issues={issues.get(network.id)} />
                </th>
                <td className="is-figure">{network.subnet || '-'}</td>
                <td className="is-figure">{network.gateway || '-'}</td>
                <td>{network.dhcp_enabled ? 'On' : 'Off'}</td>
                <td className="is-figure">
                  {network.dhcp_pool
                    ? `${network.dhcp_pool.start} - ${network.dhcp_pool.end}`
                    : '-'}
                </td>
                <td className="is-figure is-end">{network.capacity}</td>
                <td className="is-figure is-end">{network.assigned}</td>
                <td className="is-figure is-end">{network.free}</td>
                {ipv6 && <td className="is-figure">{network.ipv6_prefix || '-'}</td>}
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
            ))}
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
