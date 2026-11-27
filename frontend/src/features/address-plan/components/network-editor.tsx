import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { isIpv4Cidr, readPortConfig } from '@/features/builder/lib/port-config';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { isIPv4Address } from '@/lib/address-mode';
import { isNetworkNode } from '@/lib/hardware-config';
import { hardwareTypeName } from '@/lib/hardware-taxonomy';
import type { AddressReservation, HardwareNode, HardwareType, NetworkPlan } from '@/types';
import type { PlanIssue, PlanNetwork, ZoneDefaults } from '../api/address-plan';
import { addressAt, maskOfPrefix, parseSubnet, prefixOf, type Subnet } from '../lib/ipv4';
import {
  readDhcpRange,
  readLayout,
  readReservation,
  type LayoutDraft,
  type RangeDraft,
} from '../lib/plan-rules';
import { setLanDhcp, setRouterLan, updateNetworkPlan, updatePort } from '../lib/plan-writes';
import { IssueList } from './issue-list';

const NO_RESERVATIONS: AddressReservation[] = [];
const EMPTY_RANGE: RangeDraft = { start: '', end: '' };

const figureInput = 'h-8 font-mono text-xs';

/** The mask a router's LAN is stored with: typed in the device's form, or kept in its details. */
function storedMask(node: HardwareNode): string {
  const fromDetails = (node.details as { subnet_mask?: unknown } | undefined)?.subnet_mask;
  return node.subnet_mask || (typeof fromDetails === 'string' ? fromDetails : '');
}

/** The types that may have a range of their own: networked infrastructure, no hosts or routers. */
function rangeTypes(zones: Record<string, ZoneDefaults>, plan: NetworkPlan | undefined): string[] {
  const types = Object.entries(zones)
    .filter(
      ([type, zone]) =>
        type !== 'router' && !zone.can_host_vms && isNetworkNode(type as HardwareType),
    )
    .sort(([, a], [, b]) => a.base_offset - b.base_offset)
    .map(([type]) => type);
  // A range kept for a type the defaults no longer list can still be cleared.
  for (const type of Object.keys(plan?.ranges ?? {})) {
    if (!types.includes(type)) types.push(type);
  }
  return types;
}

/** The addresses a typed range covers, or "-" while it is not one. */
function rangePreview(range: RangeDraft, subnet: Subnet | null): string {
  if (!subnet || !/^\d+$/.test(range.start.trim())) return '-';
  const first = addressAt(subnet, Number(range.start.trim()));
  if (!first) return '-';
  if (!range.end.trim() || range.end.trim() === '0') return `${first} and up`;
  const last = /^\d+$/.test(range.end.trim()) ? addressAt(subnet, Number(range.end.trim())) : null;
  return last ? `${first} - ${last}` : '-';
}

function FormError({ error }: { error: string | null }) {
  return error ? <p className="text-xs text-destructive">{error}</p> : null;
}

/** The gateway address and mask of a router's own LAN. */
function RouterLanForm({
  node,
  network,
  disabled,
}: {
  node: HardwareNode;
  network: PlanNetwork;
  disabled: boolean;
}) {
  const id = useId();
  const subnet = parseSubnet(network.subnet);
  const [address, setAddress] = useState(node.ip || network.gateway);
  const [mask, setMask] = useState(
    storedMask(node) || (subnet ? maskOfPrefix(subnet.prefix) : '255.255.255.0'),
  );
  const [error, setError] = useState<string | null>(null);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const ip = address.trim();
    const typedMask = mask.trim();
    const prefix = prefixOf(typedMask);
    if (!isIPv4Address(ip)) {
      setError('Type the gateway as an IPv4 address, such as 192.168.1.1');
    } else if (prefix === null) {
      setError('Type the mask as 255.255.255.0 or as 24');
    } else if (!isIpv4Cidr(`${ip}/${prefix}`)) {
      setError('The mask is /8 to /30, and the gateway a usable address of it');
    } else {
      setError(null);
      setRouterLan(node.id, ip, typedMask);
    }
  };

  return (
    <form className="space-y-2" onSubmit={apply}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor={`${id}-address`}>Gateway address</Label>
          <Input
            id={`${id}-address`}
            className={`${figureInput} w-40`}
            value={address}
            disabled={disabled}
            onChange={event => setAddress(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-mask`}>Mask</Label>
          <Input
            id={`${id}-mask`}
            className={`${figureInput} w-36`}
            value={mask}
            disabled={disabled}
            onChange={event => setMask(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" size="sm" disabled={disabled}>
          Apply gateway
        </Button>
      </div>
      <FormError error={error} />
    </form>
  );
}

/** The address of a gateway port, which is the network behind it. */
function PortAddressForm({
  node,
  handle,
  current,
  disabled,
}: {
  node: HardwareNode;
  handle: string;
  current: string;
  disabled: boolean;
}) {
  const id = useId();
  const [address, setAddress] = useState(current);
  const [error, setError] = useState<string | null>(null);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const text = address.trim();
    if (!isIpv4Cidr(text)) {
      setError('Type the port address with its prefix, such as 192.168.10.1/24');
      return;
    }
    setError(null);
    updatePort(node.id, handle, { address: text });
  };

  return (
    <form className="space-y-2" onSubmit={apply}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor={`${id}-address`}>Port address</Label>
          <Input
            id={`${id}-address`}
            className={`${figureInput} w-44`}
            placeholder="192.168.10.1/24"
            value={address}
            disabled={disabled}
            onChange={event => setAddress(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" size="sm" disabled={disabled}>
          Apply address
        </Button>
      </div>
      <FormError error={error} />
    </form>
  );
}

/** The owner's DHCP range in place of the computed pool. */
function DhcpRangeForm({
  network,
  stored,
  dhcpOn,
  disabled,
}: {
  network: PlanNetwork;
  stored: NetworkPlan | undefined;
  dhcpOn: boolean;
  disabled: boolean;
}) {
  const id = useId();
  const [start, setStart] = useState(stored?.dhcp_start ?? '');
  const [end, setEnd] = useState(stored?.dhcp_end ?? '');
  const [error, setError] = useState<string | null>(null);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const result = readDhcpRange(start, end, parseSubnet(network.subnet), network.gateway);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(null);
    updateNetworkPlan(network.node_id, network.key, plan => ({
      ...plan,
      dhcp_start: result.value.dhcp_start,
      dhcp_end: result.value.dhcp_end,
    }));
  };

  const pool = network.dhcp_pool;
  return (
    <form className="space-y-2" onSubmit={apply}>
      <h4 className="text-sm font-semibold">DHCP range</h4>
      <p className="text-sm text-muted-foreground">
        {pool ? (
          <>
            In use: <span className="font-mono text-xs">{`${pool.start} - ${pool.end}`}</span>,{' '}
            {pool.size} leases for {pool.clients} expected clients.
          </>
        ) : (
          'No pool is handed out now.'
        )}{' '}
        {dhcpOn
          ? 'Leave both fields empty to keep the computed pool.'
          : 'A range is used only while DHCP is on.'}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor={`${id}-start`}>First address</Label>
          <Input
            id={`${id}-start`}
            className={`${figureInput} w-40`}
            placeholder={pool?.start ?? ''}
            value={start}
            disabled={disabled}
            onChange={event => setStart(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-end`}>Last address</Label>
          <Input
            id={`${id}-end`}
            className={`${figureInput} w-40`}
            placeholder={pool?.end ?? ''}
            value={end}
            disabled={disabled}
            onChange={event => setEnd(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" size="sm" disabled={disabled}>
          Apply range
        </Button>
      </div>
      <FormError error={error} />
    </form>
  );
}

/** Where each kind of infrastructure device takes its address, and the blocks of the hosts. */
function LayoutForm({
  network,
  zones,
  stored,
  disabled,
}: {
  network: PlanNetwork;
  zones: Record<string, ZoneDefaults>;
  stored: NetworkPlan | undefined;
  disabled: boolean;
}) {
  const id = useId();
  const subnet = parseSubnet(network.subnet);
  const types = rangeTypes(zones, stored);
  const [draft, setDraft] = useState<LayoutDraft>(() => ({
    ranges: Object.fromEntries(
      types.map((type): [string, RangeDraft] => {
        const range = stored?.ranges?.[type];
        if (!range) return [type, EMPTY_RANGE];
        return [type, { start: String(range.start), end: range.end ? String(range.end) : '' }];
      }),
    ),
    hostStart: stored?.host_start ? String(stored.host_start) : '',
    hostBlock: stored?.host_block ? String(stored.host_block) : '',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const setRange = (type: string, patch: Partial<RangeDraft>) =>
    setDraft(current => ({
      ...current,
      ranges: { ...current.ranges, [type]: { ...(current.ranges[type] ?? EMPTY_RANGE), ...patch } },
    }));

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const result = readLayout(draft, subnet);
    setErrors(result.errors);
    if (Object.keys(result.errors).length > 0) return;
    updateNetworkPlan(network.node_id, network.key, plan => ({
      ...plan,
      ranges: result.value.ranges,
      host_start: result.value.host_start,
      host_block: result.value.host_block,
    }));
  };

  const hostStartPreview =
    subnet && /^\d+$/.test(draft.hostStart.trim())
      ? (addressAt(subnet, Number(draft.hostStart.trim())) ?? '-')
      : null;

  return (
    <form className="space-y-3" onSubmit={apply}>
      <h4 className="text-sm font-semibold">Role ranges</h4>
      <p className="text-sm text-muted-foreground">
        Offsets from the network address. A device takes the first free address of its range; an
        empty end runs to the top of the subnet. Empty fields keep the default.
      </p>
      <div className="app-table-scroll">
        <table className="app-table min-w-[36rem]">
          <thead>
            <tr>
              <th scope="col">Device type</th>
              <th scope="col">Default start</th>
              <th scope="col">Start</th>
              <th scope="col">End</th>
              <th scope="col">Addresses</th>
            </tr>
          </thead>
          <tbody>
            {types.map(type => {
              const zone = zones[type];
              const range = draft.ranges[type] ?? EMPTY_RANGE;
              const name = hardwareTypeName(type);
              const defaultStart = zone && subnet ? addressAt(subnet, zone.base_offset) : null;
              return (
                <tr key={type}>
                  <th scope="row">
                    {name}
                    {errors[type] && (
                      <p className="text-xs font-normal text-destructive">{errors[type]}</p>
                    )}
                  </th>
                  <td className="is-figure">
                    {defaultStart ?? (zone ? `+${zone.base_offset}` : '-')}
                  </td>
                  <td>
                    <Input
                      aria-label={`${name} range start`}
                      inputMode="numeric"
                      className={`${figureInput} w-20`}
                      placeholder={zone ? String(zone.base_offset) : ''}
                      value={range.start}
                      disabled={disabled}
                      onChange={event => setRange(type, { start: event.target.value })}
                    />
                  </td>
                  <td>
                    <Input
                      aria-label={`${name} range end`}
                      inputMode="numeric"
                      className={`${figureInput} w-20`}
                      placeholder="top"
                      value={range.end}
                      disabled={disabled}
                      onChange={event => setRange(type, { end: event.target.value })}
                    />
                  </td>
                  <td className="is-figure">{rangePreview(range, subnet)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="space-y-1">
          <Label htmlFor={`${id}-host-start`}>Compute hosts start at</Label>
          <Input
            id={`${id}-host-start`}
            inputMode="numeric"
            className={`${figureInput} w-24`}
            placeholder={String(network.host_start)}
            value={draft.hostStart}
            disabled={disabled}
            onChange={event => setDraft(current => ({ ...current, hostStart: event.target.value }))}
          />
          {hostStartPreview && (
            <p className="font-mono text-xs text-muted-foreground">{hostStartPreview}</p>
          )}
          <FormError error={errors.host_start ?? null} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-host-block`}>Addresses per host</Label>
          <Input
            id={`${id}-host-block`}
            inputMode="numeric"
            className={`${figureInput} w-24`}
            placeholder={network.host_block > 0 ? String(network.host_block) : 'auto'}
            value={draft.hostBlock}
            disabled={disabled}
            onChange={event => setDraft(current => ({ ...current, hostBlock: event.target.value }))}
          />
          <p className="text-xs text-muted-foreground">The host and its guests.</p>
          <FormError error={errors.host_block ?? null} />
        </div>
      </div>

      <Button type="submit" variant="outline" size="sm" disabled={disabled}>
        Apply ranges
      </Button>
    </form>
  );
}

/** Addresses kept free for things outside the build: a printer, a smart plug. */
function ReservationsForm({
  network,
  stored,
  dhcpOn,
  disabled,
}: {
  network: PlanNetwork;
  stored: NetworkPlan | undefined;
  dhcpOn: boolean;
  disabled: boolean;
}) {
  const id = useId();
  const reservations = stored?.reservations ?? NO_RESERVATIONS;
  const [ip, setIp] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  const pool = !dhcpOn
    ? null
    : stored?.dhcp_start && stored.dhcp_end
      ? { start: stored.dhcp_start, end: stored.dhcp_end }
      : network.dhcp_pool;

  const add = (event: FormEvent) => {
    event.preventDefault();
    const result = readReservation(ip, label, {
      subnet: parseSubnet(network.subnet),
      gateway: network.gateway,
      pool,
      reservations,
    });
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setIp('');
    setLabel('');
    updateNetworkPlan(network.node_id, network.key, plan => ({
      ...plan,
      reservations: [...(plan.reservations ?? []), result.value],
    }));
  };

  const remove = (address: string) =>
    updateNetworkPlan(network.node_id, network.key, plan => ({
      ...plan,
      reservations: (plan.reservations ?? []).filter(reservation => reservation.ip !== address),
    }));

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold">Reservations</h4>
      {reservations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No address is reserved. Reserve one for a device that is not in the build.
        </p>
      ) : (
        <table className="app-table">
          <thead>
            <tr>
              <th scope="col">Address</th>
              <th scope="col">For</th>
              <th scope="col">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {reservations.map(reservation => (
              <tr key={reservation.ip}>
                <td className="is-figure">{reservation.ip}</td>
                <td>{reservation.label}</td>
                <td className="is-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    aria-label={`Remove reservation ${reservation.ip}`}
                    onClick={() => remove(reservation.ip)}
                  >
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="space-y-2" onSubmit={add}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor={`${id}-ip`}>Reserved address</Label>
            <Input
              id={`${id}-ip`}
              className={`${figureInput} w-40`}
              placeholder="192.168.1.40"
              value={ip}
              disabled={disabled}
              onChange={event => setIp(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-label`}>Reserved for</Label>
            <Input
              id={`${id}-label`}
              className="h-8 w-48 text-xs"
              placeholder="Printer"
              maxLength={64}
              value={label}
              disabled={disabled}
              onChange={event => setLabel(event.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" size="sm" disabled={disabled}>
            Add reservation
          </Button>
        </div>
        <FormError error={error} />
      </form>
    </div>
  );
}

/** The settings of one network: gateway, DHCP, role ranges and reservations. */
export function NetworkEditor({
  network,
  zones,
  issues,
  locked,
}: {
  network: PlanNetwork;
  zones: Record<string, ZoneDefaults>;
  issues: readonly PlanIssue[] | undefined;
  locked: boolean;
}) {
  const dhcpId = useId();
  // The node object itself, which stays the same while nothing in it changes.
  const node = useBuilderStore(state =>
    state.hardwareNodes.find(candidate => candidate.id === network.node_id),
  );
  const [confirmReset, setConfirmReset] = useState(false);

  const disabled = locked || !node;
  const stored = node?.details?.address_plan?.[network.key];
  const details = node?.details;
  const port = network.kind === 'port' ? readPortConfig(details)[network.key] : undefined;
  // A NAT gateway always serves its LAN; one that only routes serves it while DHCP is on.
  const natAlwaysOn = network.kind === 'nat' && details?.nat_enabled === true;
  const dhcpOn =
    network.kind === 'port'
      ? port?.dhcp === true
      : natAlwaysOn || (details?.dhcp_enabled ?? network.dhcp_enabled);

  const setDhcp = (enabled: boolean) => {
    if (!node) return;
    if (network.kind === 'port') updatePort(node.id, network.key, { dhcp: enabled });
    else setLanDhcp(node.id, enabled);
  };

  return (
    <section className="space-y-6 border-t pt-5" aria-label={`Settings of ${network.name}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-lg font-semibold">{network.name}</h3>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono text-xs">{network.subnet || 'No subnet yet'}</span>
            {network.gateway && (
              <>
                {', gateway '}
                <span className="font-mono text-xs">{network.gateway}</span>
              </>
            )}
          </p>
          <IssueList issues={issues} />
        </div>
        {stored && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => setConfirmReset(true)}
          >
            Reset to defaults
          </Button>
        )}
      </div>

      {!node && (
        <p className="text-sm text-muted-foreground">
          The gateway of this network is no longer on the canvas.
        </p>
      )}

      {node && (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold">Gateway</h4>
          {network.kind === 'router' && (
            <RouterLanForm
              key={`${node.ip ?? ''}|${storedMask(node)}`}
              node={node}
              network={network}
              disabled={disabled}
            />
          )}
          {network.kind === 'port' && (
            <PortAddressForm
              key={port?.address ?? ''}
              node={node}
              handle={network.key}
              current={port?.address ?? ''}
              disabled={disabled}
            />
          )}
          {network.kind === 'nat' && (
            <p className="text-sm text-muted-foreground">
              The gateway sets the address of the LAN behind it.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Switch
              id={dhcpId}
              checked={dhcpOn}
              disabled={disabled || natAlwaysOn}
              onCheckedChange={setDhcp}
            />
            <Label htmlFor={dhcpId}>DHCP server</Label>
            {natAlwaysOn && (
              <span className="text-xs text-muted-foreground">Always on while NAT is on.</span>
            )}
            {network.kind === 'nat' && !natAlwaysOn && (
              <span className="text-xs text-muted-foreground">
                Without NAT, the gateway serves this LAN only while DHCP is on.
              </span>
            )}
          </div>
        </div>
      )}

      <DhcpRangeForm
        key={`${stored?.dhcp_start ?? ''}|${stored?.dhcp_end ?? ''}`}
        network={network}
        stored={stored}
        dhcpOn={dhcpOn}
        disabled={disabled}
      />

      <LayoutForm
        key={JSON.stringify([stored?.ranges, stored?.host_start, stored?.host_block])}
        network={network}
        zones={zones}
        stored={stored}
        disabled={disabled}
      />

      <ReservationsForm network={network} stored={stored} dhcpOn={dhcpOn} disabled={disabled} />

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Reset this network to defaults?"
        description="Its role ranges, host settings, DHCP range and reservations are removed. The gateway address and DHCP switch stay as they are."
        confirmLabel="Reset"
        onConfirm={() => updateNetworkPlan(network.node_id, network.key, () => ({}))}
      />
    </section>
  );
}
