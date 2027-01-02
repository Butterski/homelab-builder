import { useState, type KeyboardEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { HardwareNode, HardwareSpec, HostBond, HostInterface, InterfaceRole } from '../../../types';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { TickBox } from '../../../components/ui/tick-box';
import { ADDRESS_MODES, isIPv4Address, type AddressMode } from '../../../lib/address-mode';
import { useBuilderStore } from '../store/builder-store';
import { BOND_MODES, MAX_NICS, nicCount, hasBmc, secondaryHandles, withNicCount } from '../lib/host-interfaces';
import { interfaceName } from '../lib/interface-handles';
import { FIELD_LABEL, SECTION_HEADING } from './panel-styles';

const selectClass =
  'h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const labelClass = FIELD_LABEL;
const hintClass = 'text-[11px] text-destructive';

const ROLES: Array<{ value: InterfaceRole; label: string }> = [
  { value: 'data', label: 'Data' },
  { value: 'storage', label: 'Storage' },
  { value: 'mgmt', label: 'Management' },
];
const MAX_BONDS = 4;
const MAC_PATTERN = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;

/** A text field that commits on blur or Enter; commit answers an error, or null when it took the text. */
function DraftField({
  value,
  label,
  placeholder,
  mono,
  disabled,
  commit,
}: {
  value: string;
  label: string;
  placeholder?: string;
  mono?: boolean;
  disabled: boolean;
  commit: (text: string) => string | null;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(value);
    setError(null);
  }
  const submit = () => {
    if (draft.trim() === value) {
      setError(null);
      return;
    }
    setError(commit(draft.trim()));
  };
  return (
    <div className="space-y-0.5">
      <Input
        aria-label={label}
        className={`h-7 text-xs${mono ? ' font-mono' : ''}`}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        onChange={event => setDraft(event.target.value)}
        onBlur={submit}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === 'Enter') submit();
          if (event.key === 'Escape') {
            setDraft(value);
            setError(null);
          }
        }}
      />
      {error && <p className={hintClass}>{error}</p>}
    </div>
  );
}

/**
 * The network interfaces of a server, NAS, PC, mini PC or SBC: how many data
 * NICs it has, its management port (BMC), the settings of each extra
 * interface, and its bonds.
 */
export function HostInterfacesSection({ node }: { node: HardwareNode }) {
  const updateHardware = useBuilderStore(state => state.updateHardware);
  const edges = useBuilderStore(state => state.edges);
  const locked = useBuilderStore(state => state.proposalPreview !== null || state.buildStatus !== 'ready');
  const [clampNote, setClampNote] = useState<string | null>(null);

  const details = node.details ?? {};
  const count = nicCount(details);
  const handles = secondaryHandles(node.type, details);
  const ifaces = details.host_ifaces ?? {};
  const bonds = details.bonds ?? [];

  const write = (next: HardwareSpec) => {
    // A review never touches the live graph, and a build that is not loaded is not saved.
    if (locked) return;
    updateHardware(node.id, { details: next });
  };

  const setCount = (requested: number) => {
    const result = withNicCount(node, edges, requested);
    setClampNote(result.clamped ? `NIC ${result.count} has a cable` : null);
    if (result.count !== count) write(result.details);
  };

  const [bmcNote, setBmcNote] = useState<string | null>(null);
  // An interface set to Static without an address to start from: nothing is written until one is typed.
  const [pendingStatic, setPendingStatic] = useState<string | null>(null);
  const setBmc = (on: boolean) => {
    const next: HardwareSpec = { ...details };
    const cabled =
      !on &&
      edges.some(
        edge =>
          (edge.source === node.id && edge.sourceHandle === 'bmc') ||
          (edge.target === node.id && edge.targetHandle === 'bmc'),
      );
    setBmcNote(cabled ? 'The BMC has a cable' : null);
    if (cabled) return;
    if (on) next.bmc = true;
    else {
      delete next.bmc;
      if (next.host_ifaces?.bmc) {
        const rest = { ...next.host_ifaces };
        delete rest.bmc;
        if (Object.keys(rest).length > 0) next.host_ifaces = rest;
        else delete next.host_ifaces;
      }
    }
    write(next);
  };

  const patchIface = (handle: string, patch: Partial<HostInterface>) => {
    const iface: HostInterface = { ...ifaces[handle], ...patch };
    for (const key of Object.keys(iface) as Array<keyof HostInterface>) {
      if (iface[key] === undefined || iface[key] === '') delete iface[key];
    }
    const next = { ...ifaces };
    if (Object.keys(iface).length > 0) next[handle] = iface;
    else delete next[handle];
    const spec: HardwareSpec = { ...details };
    if (Object.keys(next).length > 0) spec.host_ifaces = next;
    else delete spec.host_ifaces;
    write(spec);
  };

  const writeBonds = (next: HostBond[]) => {
    const spec: HardwareSpec = { ...details };
    if (next.length > 0) spec.bonds = next;
    else delete spec.bonds;
    write(spec);
  };

  // NICs a bond may take: the uplink and the extra NICs.
  const nics = ['target-0', ...handles.filter(handle => handle !== 'bmc')];
  const bondOf = (handle: string, except: number) =>
    bonds.findIndex((bond, index) => index !== except && bond.members.includes(handle));

  const addBond = () => {
    const used = new Set(bonds.map(bond => bond.name));
    let name = '';
    for (let n = 0; n < 8; n++) {
      if (!used.has(`bond${n}`)) {
        name = `bond${n}`;
        break;
      }
    }
    const free = nics.filter(handle => bondOf(handle, -1) < 0);
    if (!name || free.length < 2) return;
    writeBonds([...bonds, { name, mode: '802.3ad', members: free.slice(0, 2) }]);
  };
  const freeForBond = nics.filter(handle => bondOf(handle, -1) < 0).length;

  return (
    <div className="space-y-3 border-t pt-3">
      <h4 className={SECTION_HEADING}>Network interfaces</h4>
      <label className="block w-1/2 space-y-1 pr-1">
        <span className={labelClass}>NICs</span>
        <Input
          type="number"
          min={1}
          max={MAX_NICS}
          className="h-8 text-xs"
          value={count}
          disabled={locked}
          onChange={event => setCount(Number(event.target.value))}
        />
      </label>
      <div className="space-y-0.5">
        <label className="flex items-center gap-2 text-xs">
          <TickBox
            checked={hasBmc(details)}
            disabled={locked}
            aria-describedby="bmc-help"
            onChange={event => setBmc(event.target.checked)}
          />
          Management port (BMC)
        </label>
        <p id="bmc-help" className="pl-6 text-[11px] text-muted-foreground">
          IPMI, iDRAC or iLO, on a port of its own.
        </p>
      </div>
      {clampNote && <p className={hintClass}>{clampNote}</p>}
      {bmcNote && <p className={hintClass}>{bmcNote}</p>}

      <div className="space-y-2">
        <p className="text-xs">
          <span className="font-medium">NIC 1</span>{' '}
          <span className="text-muted-foreground">Uplink: its address is set above</span>
        </p>
        {handles.map(handle => {
          const name = interfaceName(handle);
          const iface = ifaces[handle] ?? {};
          const mode: AddressMode = pendingStatic === handle ? 'static' : (iface.mode ?? 'auto');
          const planned = details.iface_addresses?.[handle]?.ip;
          return (
            <div key={handle} className="space-y-1.5 rounded-md border p-2">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium">{name}</span>
                {planned && <span className="font-mono text-muted-foreground">{planned}</span>}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-0.5">
                  <span className={labelClass}>Role</span>
                  <select
                    aria-label={`Role of ${name}`}
                    className={selectClass}
                    value={iface.role ?? ''}
                    disabled={locked}
                    onChange={event =>
                      patchIface(handle, { role: (event.target.value || undefined) as InterfaceRole | undefined })
                    }
                  >
                    <option value="">Not set</option>
                    {ROLES.map(role => (
                      <option key={role.value} value={role.value}>
                        {role.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-0.5">
                  <span className={labelClass}>Address</span>
                  <select
                    aria-label={`Address mode of ${name}`}
                    className={selectClass}
                    value={mode}
                    disabled={locked}
                    onChange={event => {
                      const next = event.target.value as AddressMode;
                      const start = iface.ip ?? planned;
                      if (next === 'static' && !start) {
                        setPendingStatic(handle);
                        return;
                      }
                      if (pendingStatic === handle) setPendingStatic(null);
                      patchIface(handle, {
                        mode: next === 'auto' ? undefined : next,
                        ip: next === 'static' ? (iface.ip ?? planned) : undefined,
                      });
                    }}
                  >
                    {ADDRESS_MODES.map(option => (
                      <option key={option.value} value={option.value} title={option.hint}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {mode === 'static' && (
                <DraftField
                  label={`Static address of ${name}`}
                  value={iface.ip ?? ''}
                  placeholder="192.168.1.40"
                  mono
                  disabled={locked}
                  commit={text => {
                    if (!isIPv4Address(text)) return 'Type an IPv4 address, such as 192.168.1.40';
                    patchIface(handle, { mode: 'static', ip: text });
                    if (pendingStatic === handle) setPendingStatic(null);
                    return null;
                  }}
                />
              )}
              <DraftField
                label={`MAC of ${name}`}
                value={iface.mac ?? ''}
                placeholder="MAC address"
                mono
                disabled={locked}
                commit={text => {
                  const mac = text.toLowerCase().replace(/-/g, ':');
                  if (mac && !MAC_PATTERN.test(mac)) return 'Type a MAC address, such as 00:11:22:33:44:55';
                  patchIface(handle, { mac: mac || undefined });
                  return null;
                }}
              />
            </div>
          );
        })}
      </div>

      {(bonds.length > 0 || nics.length >= 2) && (
        <div className="space-y-2">
          <h4 className={SECTION_HEADING}>Bonds</h4>
          {bonds.map((bond, index) => (
            <div key={bond.name} className="space-y-1.5 rounded-md border p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs">{bond.name}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  disabled={locked}
                  onClick={() => writeBonds(bonds.filter((_, i) => i !== index))}
                >
                  <Trash2 className="size-3" /> Remove
                </Button>
              </div>
              <select
                aria-label={`Mode of ${bond.name}`}
                className={selectClass}
                value={bond.mode}
                disabled={locked}
                onChange={event =>
                  writeBonds(
                    bonds.map((b, i) => (i === index ? { ...b, mode: event.target.value as HostBond['mode'] } : b)),
                  )
                }
              >
                {BOND_MODES.map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <div className="flex flex-wrap gap-3">
                {nics.map(handle => {
                  const taken = bondOf(handle, index) >= 0;
                  const member = bond.members.includes(handle);
                  return (
                    <label key={handle} className="flex items-center gap-1.5 text-xs">
                      <TickBox
                        checked={member}
                        disabled={locked || taken || (member && bond.members.length <= 2) || (!member && bond.members.length >= 4)}
                        onChange={event =>
                          writeBonds(
                            bonds.map((b, i) =>
                              i === index
                                ? {
                                    ...b,
                                    members: event.target.checked
                                      ? nics.filter(h => h === handle || b.members.includes(h))
                                      : b.members.filter(h => h !== handle),
                                  }
                                : b,
                            ),
                          )
                        }
                      />
                      {interfaceName(handle)}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 text-xs"
            disabled={locked || bonds.length >= MAX_BONDS || freeForBond < 2}
            onClick={addBond}
          >
            <Plus className="size-3" /> Add a bond
          </Button>
        </div>
      )}
    </div>
  );
}
