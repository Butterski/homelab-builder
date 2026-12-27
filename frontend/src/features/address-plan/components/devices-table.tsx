import { Fragment, useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { ADDRESS_MODES, addressModeOf, isIPv4Address, type AddressMode } from '@/lib/address-mode';
import { hardwareTypeName } from '@/lib/hardware-taxonomy';
import { defaultIPv6Mode, IPV6_MODES, isIPv6Address } from '@/lib/ipv6';
import type { HardwareNode, IPv6Mode } from '@/types';
import { CellInput, CellSelect, Missing } from '@/features/table-view/components/cell-input';
import { useWindowedRows, WINDOWED_ROW_ATTRIBUTE } from '@/features/table-view/hooks/use-windowed-rows';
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
    <>
      <CellInput
        aria-label={`Static address of ${name}`}
        aria-invalid={error !== null}
        mono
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
      {error && <p className="font-sans text-xs text-destructive">{error}</p>}
    </>
  );
}

/**
 * The IPv6 address of a static device, shown as the address it has: the
 * owner's own, else the one mirrored from IPv4. Emptying it, or typing the
 * mirrored address, goes back to the mirror.
 */
function IPv6Address({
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
  const shown = value || mirrored;
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    const typed = draft.trim().toLowerCase();
    const text = typed === mirrored ? '' : typed;
    if (text === value) {
      setDraft(shown);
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
    <>
      <CellInput
        aria-label={`IPv6 address of ${name}`}
        aria-invalid={error !== null}
        mono
        placeholder="mirrors IPv4"
        value={draft}
        disabled={disabled}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') {
            setDraft(shown);
            setError(null);
          }
        }}
      />
      {error && <p className="font-sans text-xs text-destructive">{error}</p>}
    </>
  );
}

/**
 * The height a row's warnings add under it, for the window: an `IssueList` line
 * is 16 px with 2 px between lines, plus the cell's 6 px bottom padding and its
 * border, less the border the row above gives up. A line that wraps on a narrow
 * screen is taller; the window corrects itself as the rows are drawn.
 */
const issuesHeight = (count: number) => (count === 0 ? 0 : count * 18 + 4);

/** What a router shows where others have a mode: its address is the gateway of its network. */
const GATEWAY = <span className="font-sans text-muted-foreground">Gateway</span>;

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
  const shown = useMemo(
    () =>
      rows.filter(row => {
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
      }),
    [rows, networkFilter, modeFilter, query],
  );
  // Rows with warnings carry them on a line of their own, so they are read whole.
  const extras = useMemo(() => {
    const sums = new Float64Array(shown.length + 1);
    shown.forEach((row, index) => {
      sums[index + 1] = sums[index] + issuesHeight(issues.get(row.entry.id)?.length ?? 0);
    });
    return sums;
  }, [shown, issues]);
  const { ref, onScroll, start, end, padTop, padBottom } = useWindowedRows(shown.length, 49, 10, extras);

  // The filter counts, in one pass over the rows.
  const counts = useMemo(() => {
    const byNetwork = new Map<string, number>();
    const byMode = new Map<ModeFilter, number>();
    for (const row of rows) {
      const network = row.entry.network_id ?? NO_NETWORK;
      byNetwork.set(network, (byNetwork.get(network) ?? 0) + 1);
      const mode = row.mode ?? 'gateway';
      byMode.set(mode, (byMode.get(mode) ?? 0) + 1);
    }
    return { byNetwork, byMode };
  }, [rows]);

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
      count: counts.byNetwork.get(network.id) ?? 0,
    }));
  const unreachable = counts.byNetwork.get(NO_NETWORK) ?? 0;
  if (unreachable > 0) {
    networkFilters.push({ value: NO_NETWORK, label: 'No network', count: unreachable });
  }

  const modeFilters: Array<{ value: ModeFilter; label: string; count: number }> = [
    ...ADDRESS_MODES.map(mode => ({
      value: mode.value,
      label: mode.label,
      count: counts.byMode.get(mode.value) ?? 0,
    })),
    { value: 'gateway', label: 'Gateway', count: counts.byMode.get('gateway') ?? 0 },
  ];
  const columns = ipv6On ? 6 : 4;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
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
        <div
          ref={ref}
          onScroll={onScroll}
          className="min-h-0 flex-1 overflow-auto overscroll-contain"
          style={{ overflowAnchor: 'none' }}
        >
          {/* One line per field, so every row has the height the window assumes. */}
          <table className="app-table app-table-sticky w-max min-w-full [&_:is(td,th)]:whitespace-nowrap [&_:is(td,th)]:py-1.5 [&_:is(td,th)]:align-middle [&_:is(td,th):first-child]:pl-2 [&_:is(td,th):last-child]:pr-2">
            <thead>
              <tr>
                <th scope="col" className="left-0 z-[2] pr-4">
                  Device
                </th>
                <th scope="col">Network</th>
                <th scope="col">Mode</th>
                <th scope="col">Address</th>
                {ipv6On && <th scope="col">IPv6 mode</th>}
                {ipv6On && <th scope="col">IPv6 address</th>}
              </tr>
            </thead>
            <tbody>
              {padTop > 0 && (
                <tr aria-hidden="true" style={{ height: padTop }}>
                  <td colSpan={columns} />
                </tr>
              )}
              {shown.slice(start, end).map(row => {
                const pending = pendingStatic === row.key;
                const mode = pending ? 'static' : row.mode;
                const kind =
                  row.entry.kind === 'interface'
                    ? row.entry.type === 'bmc'
                      ? 'Management port'
                      : 'Network interface'
                    : row.entry.kind === 'guest' && row.hostName
                      ? `${hardwareTypeName(row.entry.type)} on ${row.hostName}`
                      : hardwareTypeName(row.entry.type);
                const rowIssues = issues.get(row.entry.id);
                return (
                  <Fragment key={row.key}>
                    <tr
                      {...{ [WINDOWED_ROW_ATTRIBUTE]: '' }}
                      className={rowIssues ? '[&>*]:border-b-0' : undefined}
                    >
                      <th scope="row" className="sticky left-0 z-[1] bg-background pr-4">
                        <span className="block max-w-[9rem] truncate sm:max-w-[16rem]" title={row.entry.name}>
                          {row.entry.name}
                        </span>
                        <span
                          className="block max-w-[9rem] truncate text-xs font-normal text-muted-foreground sm:max-w-[16rem]"
                          title={kind}
                        >
                          {kind}
                        </span>
                      </th>
                      <td>
                        {row.networkName ? (
                          <span className="block max-w-[16rem] truncate" title={row.networkName}>
                            {row.networkName}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Not reachable</span>
                        )}
                      </td>
                      <td>
                        {mode === null ? (
                          GATEWAY
                        ) : (
                          <CellSelect
                            aria-label={`Address mode of ${row.entry.name}`}
                            value={mode}
                            disabled={locked}
                            onChange={event => changeMode(row, event.target.value as AddressMode)}
                          >
                            {ADDRESS_MODES.map(option => (
                              <option key={option.value} value={option.value} title={option.hint}>
                                {option.label}
                              </option>
                            ))}
                          </CellSelect>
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
                          row.ip || <Missing />
                        )}
                      </td>
                      {ipv6On && (
                        <td>
                          {row.ipv6Mode === null ? (
                            GATEWAY
                          ) : (
                            <CellSelect
                              aria-label={`IPv6 mode of ${row.entry.name}`}
                              value={row.ipv6Mode}
                              disabled={locked}
                              onChange={event => writeIPv6(row.entry, event.target.value as IPv6Mode)}
                            >
                              {IPV6_MODES.map(option => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </CellSelect>
                          )}
                        </td>
                      )}
                      {ipv6On && (
                        <td className="is-figure">
                          {row.ipv6Mode === 'static' ? (
                            <IPv6Address
                              key={`${row.ipv6Override}|${row.entry.ipv6 ?? ''}`}
                              name={row.entry.name}
                              value={row.ipv6Override}
                              mirrored={row.entry.ipv6 ?? ''}
                              disabled={locked}
                              onCommit={address => writeIPv6(row.entry, 'static', address)}
                            />
                          ) : (
                            row.entry.ipv6 || <Missing />
                          )}
                        </td>
                      )}
                    </tr>
                    {rowIssues && (
                      <tr>
                        <td colSpan={columns} className="!pt-0">
                          {/* Kept in view and wrapped when the table scrolls sideways on a phone. */}
                          <div className="sticky left-2 max-w-[calc(100vw-5rem)] whitespace-normal">
                            <IssueList issues={rowIssues} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {padBottom > 0 && (
                <tr aria-hidden="true" style={{ height: padBottom }}>
                  <td colSpan={columns} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
