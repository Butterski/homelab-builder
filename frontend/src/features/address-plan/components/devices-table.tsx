import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { ADDRESS_MODES, addressModeOf, isIPv4Address, type AddressMode } from '@/lib/address-mode';
import { hardwareTypeName } from '@/lib/hardware-taxonomy';
import { defaultIPv6Mode, IPV6_MODES, isIPv6Address } from '@/lib/ipv6';
import type { HardwareNode, IPv6Mode } from '@/types';
import type { AddressPlan, PlanEntry, PlanIssue } from '../api/address-plan';
import {
  setGuestIPv6,
  setGuestMode,
  setInterfaceIPv6,
  setInterfaceMode,
  setNodeIPv6,
  setNodeMode,
} from '../lib/plan-writes';
import { IssueList } from './issue-list';

/** A device or guest as the table shows it. */
interface Row {
  key: string;
  entry: PlanEntry;
  hostName: string | null;
  networkName: string | null;
  /** How it gets its address now, from the store; null for a router, which has none. */
  mode: AddressMode | null;
  /** The address it has now: the store's when it is static, the plan's otherwise. */
  ip: string;
  /** How it gets its IPv6 address now; null for a router, whose address the plan sets. */
  ipv6Mode: IPv6Mode | null;
  /** The owner's own IPv6 address for static; "" mirrors IPv4. */
  ipv6Override: string;
}

/** The mode filter: one of the modes, or the gateways (routers). */
type ModeFilter = AddressMode | 'gateway';

/** The network filter: a network id, or "" for what is on no network. */
type NetworkFilter = string;

const NO_NETWORK = '';

const MODE_SELECT_CLASS =
  'h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground';

/** The handle (`nic-N` or `bmc`) of an interface entry, whose id is "<host>:<handle>". */
const interfaceHandle = (entry: PlanEntry) => entry.id.slice(entry.id.lastIndexOf(':') + 1);

function rowOf(
  entry: PlanEntry,
  nodesById: Map<string, HardwareNode>,
  networkName: string | null,
): Row {
  const key = `${entry.kind}:${entry.id}`;
  if (entry.kind === 'node') {
    const node = nodesById.get(entry.id);
    const isRouter = (node?.type ?? entry.type) === 'router';
    return {
      key,
      entry,
      hostName: null,
      networkName,
      mode: isRouter ? null : node ? addressModeOf(node.details) : entry.mode,
      ip: node?.ip || entry.ip,
      ipv6Mode: isRouter
        ? null
        : (node?.details?.ipv6_mode ??
          (node ? defaultIPv6Mode(addressModeOf(node.details)) : (entry.ipv6_mode ?? null))),
      ipv6Override: node?.details?.ipv6_address ?? '',
    };
  }
  const host = entry.host_id ? nodesById.get(entry.host_id) : undefined;
  if (entry.kind === 'interface') {
    const settings = host?.details?.host_ifaces?.[interfaceHandle(entry)];
    return {
      key,
      entry,
      hostName: host?.name ?? null,
      networkName,
      mode: host ? (settings?.mode ?? 'auto') : entry.mode,
      ip: (settings?.mode === 'static' && settings.ip) || entry.ip,
      ipv6Mode:
        settings?.ipv6_mode ??
        (host ? defaultIPv6Mode(settings?.mode ?? 'auto') : (entry.ipv6_mode ?? null)),
      ipv6Override: settings?.ipv6_address ?? '',
    };
  }
  const vm = host?.vms?.find(guest => guest.id === entry.id);
  const staticIp = typeof vm?.details?.static_ip === 'string' ? vm.details.static_ip : '';
  return {
    key,
    entry,
    hostName: host?.name ?? null,
    networkName,
    mode: vm ? addressModeOf(vm.details) : entry.mode,
    ip: staticIp || vm?.ip || entry.ip,
    ipv6Mode: vm
      ? ((vm.details?.ipv6_mode as IPv6Mode | undefined) ??
        defaultIPv6Mode(
          addressModeOf(vm.details),
          vm.type === 'container' && vm.details?.container_network !== 'macvlan',
        ))
      : (entry.ipv6_mode ?? null),
    ipv6Override: typeof vm?.details?.ipv6_address === 'string' ? vm.details.ipv6_address : '',
  };
}

/** The address of a static device, typed in place and written when it is a valid address. */
function StaticAddress({
  name,
  value,
  disabled,
  autoFocus,
  onCommit,
}: {
  name: string;
  value: string;
  disabled: boolean;
  autoFocus?: boolean;
  onCommit: (ip: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    const text = draft.trim();
    if (text === value) {
      setError(null);
      return;
    }
    if (!isIPv4Address(text)) {
      setError('Type an IPv4 address, such as 192.168.1.40');
      return;
    }
    setError(null);
    onCommit(text);
  };

  return (
    <div className="space-y-1">
      <Input
        aria-label={`Static address of ${name}`}
        aria-invalid={error !== null}
        className="h-8 w-40 font-mono text-xs"
        placeholder="192.168.1.40"
        value={draft}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') {
            setDraft(value);
            setError(null);
          }
        }}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** The owner's own IPv6 address of a static device; empty mirrors its IPv4 address. */
function IPv6Override({
  name,
  value,
  mirrored,
  disabled,
  onCommit,
}: {
  name: string;
  value: string;
  mirrored: string;
  disabled: boolean;
  onCommit: (address: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    const text = draft.trim().toLowerCase();
    if (text === value) {
      setError(null);
      return;
    }
    if (text !== '' && !isIPv6Address(text)) {
      setError('Type a global or private IPv6 address, or leave it empty to mirror IPv4');
      return;
    }
    setError(null);
    onCommit(text);
  };

  return (
    <div className="space-y-1">
      <Input
        aria-label={`IPv6 address of ${name}`}
        aria-invalid={error !== null}
        className="h-8 w-56 font-mono text-xs"
        placeholder={mirrored || 'mirrors IPv4'}
        value={draft}
        disabled={disabled}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') {
            setDraft(value);
            setError(null);
          }
        }}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Every device and guest of the build: its network, how it gets its address, and the address. */
export function DevicesTable({
  plan,
  issues,
  locked,
}: {
  plan: AddressPlan;
  issues: Map<string, PlanIssue[]>;
  locked: boolean;
}) {
  const hardwareNodes = useBuilderStore(state => state.hardwareNodes);
  const ipv6On = useBuilderStore(state => state.buildSettings.ipv6?.enabled ?? false);
  const [search, setSearch] = useState('');
  const [networkFilter, setNetworkFilter] = useState<NetworkFilter | null>(null);
  const [modeFilter, setModeFilter] = useState<ModeFilter | null>(null);
  // A row switched to static that has no address yet: the mode is written with the address.
  const [pendingStatic, setPendingStatic] = useState<string | null>(null);

  const rows = useMemo(() => {
    const nodesById = new Map(hardwareNodes.map(node => [node.id, node]));
    const networkNames = new Map(plan.networks.map(network => [network.id, network.name]));
    return plan.entries.map(entry =>
      rowOf(entry, nodesById, networkNames.get(entry.network_id ?? NO_NETWORK) ?? null),
    );
  }, [hardwareNodes, plan]);

  const query = search.trim().toLowerCase();
  const shown = rows.filter(row => {
    if (networkFilter !== null && (row.entry.network_id ?? NO_NETWORK) !== networkFilter) {
      return false;
    }
    if (modeFilter !== null && (row.mode ?? 'gateway') !== modeFilter) return false;
    if (!query) return true;
    const words = [
      row.entry.name,
      hardwareTypeName(row.entry.type),
      row.ip,
      row.networkName ?? '',
      row.hostName ?? '',
    ];
    return words.join(' ').toLowerCase().includes(query);
  });

  const write = (entry: PlanEntry, mode: AddressMode, ip?: string) => {
    if (entry.kind === 'node') setNodeMode(entry.id, mode, ip);
    else if (entry.kind === 'interface') {
      if (entry.host_id) setInterfaceMode(entry.host_id, interfaceHandle(entry), mode, ip);
    } else if (entry.host_id) setGuestMode(entry.host_id, entry.id, mode, ip);
  };

  const writeIPv6 = (entry: PlanEntry, mode: IPv6Mode, address?: string) => {
    if (entry.kind === 'node') setNodeIPv6(entry.id, mode, address);
    else if (entry.kind === 'interface') {
      if (entry.host_id) setInterfaceIPv6(entry.host_id, interfaceHandle(entry), mode, address);
    } else if (entry.host_id) setGuestIPv6(entry.host_id, entry.id, mode, address);
  };

  const changeMode = (row: Row, mode: AddressMode) => {
    setPendingStatic(null);
    if (mode === row.mode) return;
    if (mode === 'static') {
      // Static keeps the address the device has now; without one it waits for the owner's.
      if (isIPv4Address(row.ip)) write(row.entry, 'static', row.ip);
      else setPendingStatic(row.key);
      return;
    }
    write(row.entry, mode);
  };

  const networkFilters: Array<{ value: NetworkFilter; label: string; count: number }> =
    plan.networks.map(network => ({
      value: network.id,
      label: network.name,
      count: rows.filter(row => row.entry.network_id === network.id).length,
    }));
  const unreachable = rows.filter(row => !row.entry.network_id).length;
  if (unreachable > 0) {
    networkFilters.push({ value: NO_NETWORK, label: 'No network', count: unreachable });
  }

  const modeFilters: Array<{ value: ModeFilter; label: string; count: number }> = [
    ...ADDRESS_MODES.map(mode => ({
      value: mode.value,
      label: mode.label,
      count: rows.filter(row => row.mode === mode.value).length,
    })),
    { value: 'gateway', label: 'Gateway', count: rows.filter(row => row.mode === null).length },
  ];

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Input
          type="search"
          aria-label="Search devices"
          placeholder="Search by name, type, address or network"
          className="h-9 max-w-sm"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Network">
          {networkFilters.map(({ value, label, count }) => (
            <button
              key={value || 'none'}
              type="button"
              className="app-filter"
              aria-pressed={networkFilter === value}
              onClick={() => setNetworkFilter(networkFilter === value ? null : value)}
            >
              {label}
              <span className="app-count">{count}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Address mode">
          {modeFilters.map(({ value, label, count }) => (
            <button
              key={value}
              type="button"
              className="app-filter"
              aria-pressed={modeFilter === value}
              onClick={() => setModeFilter(modeFilter === value ? null : value)}
            >
              {label}
              <span className="app-count">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="app-empty-state text-sm text-muted-foreground">
          {rows.length === 0
            ? 'Nothing in this build needs an address yet.'
            : 'No device matches. Clear the search or a filter.'}
        </p>
      ) : (
        <div className="app-table-scroll">
          <table className="app-table min-w-[44rem]">
            <thead>
              <tr>
                <th scope="col">Device</th>
                <th scope="col">Network</th>
                <th scope="col">Mode</th>
                <th scope="col">Address</th>
                {ipv6On && <th scope="col">IPv6</th>}
                <th scope="col">Issues</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(row => {
                const pending = pendingStatic === row.key;
                const mode = pending ? 'static' : row.mode;
                return (
                  <tr key={row.key}>
                    <th scope="row">
                      <span className="block">{row.entry.name}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {row.entry.kind === 'interface'
                          ? row.entry.type === 'bmc'
                            ? 'Management port'
                            : 'Network interface'
                          : row.entry.kind === 'guest' && row.hostName
                          ? `${hardwareTypeName(row.entry.type)} on ${row.hostName}`
                          : hardwareTypeName(row.entry.type)}
                      </span>
                    </th>
                    <td>
                      {row.networkName ?? (
                        <span className="text-muted-foreground">Not reachable</span>
                      )}
                    </td>
                    <td>
                      {mode === null ? (
                        <span className="text-muted-foreground">Gateway</span>
                      ) : (
                        <select
                          aria-label={`Address mode of ${row.entry.name}`}
                          className={MODE_SELECT_CLASS}
                          value={mode}
                          disabled={locked}
                          onChange={event => changeMode(row, event.target.value as AddressMode)}
                        >
                          {ADDRESS_MODES.map(option => (
                            <option key={option.value} value={option.value} title={option.hint}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="is-figure">
                      {mode === 'static' ? (
                        <StaticAddress
                          key={pending ? 'pending' : row.ip}
                          name={row.entry.name}
                          value={pending ? '' : row.ip}
                          disabled={locked}
                          autoFocus={pending}
                          onCommit={ip => {
                            setPendingStatic(null);
                            write(row.entry, 'static', ip);
                          }}
                        />
                      ) : mode === 'dhcp' ? (
                        <span className="font-sans text-muted-foreground">DHCP lease</span>
                      ) : mode === 'none' ? (
                        <span className="font-sans text-muted-foreground">No address</span>
                      ) : mode === 'auto' && !row.entry.ip ? (
                        <span className="font-sans text-muted-foreground">Not assigned</span>
                      ) : mode === 'auto' ? (
                        row.entry.ip
                      ) : (
                        row.ip
                      )}
                    </td>
                    {ipv6On && (
                      <td className="is-figure">
                        {row.ipv6Mode === null ? (
                          row.entry.ipv6 || '-'
                        ) : (
                          <div className="space-y-1">
                            <select
                              aria-label={`IPv6 mode of ${row.entry.name}`}
                              className={MODE_SELECT_CLASS}
                              value={row.ipv6Mode}
                              disabled={locked}
                              onChange={event =>
                                writeIPv6(row.entry, event.target.value as IPv6Mode)
                              }
                            >
                              {IPV6_MODES.map(option => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                            {row.ipv6Mode === 'static' ? (
                              <IPv6Override
                                key={row.ipv6Override}
                                name={row.entry.name}
                                value={row.ipv6Override}
                                mirrored={row.entry.ipv6 ?? ''}
                                disabled={locked}
                                onCommit={address => writeIPv6(row.entry, 'static', address)}
                              />
                            ) : (
                              row.entry.ipv6 && <span className="block">{row.entry.ipv6}</span>
                            )}
                          </div>
                        )}
                      </td>
                    )}
                    <td>
                      <IssueList issues={issues.get(row.entry.id)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
