import type { ReactNode } from 'react';
import { Minus, Pencil, Plus } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { useBuilderStore } from '../store/builder-store';
import type { ConnectionDiff, FieldChange, ProposalDiff } from '../api/proposals';
import { buildKindInfo } from '../../gaming/lib/kind';
import type { BuildKind, PowerCircuit } from '../../../types';
import { RACK_ITEM_KINDS, isRackItemKind } from '../lib/rack/geometry';

const PLAN_LABELS: Record<string, string> = {
  kind: 'Planned as',
  'uplink.cgnat': 'Carrier-grade NAT',
  'uplink.public_host': 'Address friends connect to',
  'power.mains_voltage': 'Mains voltage',
  'power.circuits': 'Power circuits',
  'event.date': 'Date',
  'event.hours': 'Length (hours)',
};

/** Details that say which physical machine a device is. */
const ASSET_LABELS: Record<string, string> = {
  'details.inventory_label': 'Machine from your inventory',
  'details.inventory_item_id': 'Inventory item',
  'details.proxmox_node': 'Proxmox host',
  'details.uplink_down_mbps': 'Download (Mbps)',
  'details.uplink_up_mbps': 'Upload (Mbps)',
  'details.uplink_kind': 'Line',
  disk_gb: 'Disk',
  notes: 'Notes',
};

/** Where a rack and what is mounted in it stand. */
const RACK_LABELS: Record<string, string> = {
  'details.rack_size': 'Rack height (U)',
  'details.rack_width': 'Rack width (inches)',
  'details.rack_numbering': 'Units numbered from',
  'details.rack_show_rear': 'Show the rear',
  'details.rack_items': 'Rack accessories',
  // A move inside a rack: the backend reports the units, half and face as one value.
  rack_position: 'Place in the rack',
  'details.rack_units': 'Height in the rack (U)',
  'details.rack_depth': 'Depth',
  'details.rack_mount': 'Mounted as',
  'details.rack_side': 'Side channel',
};

/** A value as the row shows it: rack accessories by name, rather than as stored. */
function shownValue(field: string, value: unknown): string {
  if (field !== 'details.rack_items' || !Array.isArray(value)) return formatValue(value);
  return value
    .map(item => {
      const entry = (item ?? {}) as { label?: unknown; kind?: unknown };
      return typeof entry.label === 'string' && entry.label ? entry.label : isRackItemKind(entry.kind) ? RACK_ITEM_KINDS[entry.kind].label : '';
    })
    .filter(Boolean)
    .join(', ') || 'none';
}

function fieldLabel(field: string): string {
  return (
    PLAN_LABELS[field] ??
    ASSET_LABELS[field] ??
    RACK_LABELS[field] ??
    field.replace(/^details\./, '').replace(/_/g, ' ')
  );
}

/**
 * What a row lists of a change. The id of an inventory item says nothing to a
 * reader; its name stands beside it and is what is shown.
 */
function shownChanges(changes: FieldChange[] | undefined): FieldChange[] {
  if (!changes?.some(change => change.field === 'details.inventory_label')) return changes ?? [];
  return changes.filter(change => change.field !== 'details.inventory_item_id');
}

/** Says a plan value the way the Game plan dialog shows it. */
function planValue(change: FieldChange, value: unknown): unknown {
  if (change.field === 'kind') return buildKindInfo(value as BuildKind).label;
  if (change.field === 'power.circuits' && Array.isArray(value)) {
    const circuits = value as PowerCircuit[];
    if (circuits.length === 0) return '';
    return circuits
      .map(circuit => `${circuit.label || circuit.id} ${circuit.breaker_amps} A`)
      .join(', ');
  }
  return value;
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'object') {
    const position = value as { x?: number; y?: number };
    if (typeof position.x === 'number' && typeof position.y === 'number') {
      return `${Math.round(position.x)}, ${Math.round(position.y)}`;
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function connectionText(link: ConnectionDiff): string {
  const port = link.source_handle && link.source_handle !== 'target-0' ? ` ${link.source_handle}` : '';
  return `${link.source_name}${port} → ${link.target_name}`;
}

type Kind = 'added' | 'changed' | 'removed';

const KIND_STYLE: Record<Kind, { icon: typeof Plus; className: string }> = {
  added: { icon: Plus, className: 'text-green-500' },
  changed: { icon: Pencil, className: 'text-amber-500' },
  removed: { icon: Minus, className: 'text-red-500' },
};

function Row({
  kind,
  title,
  detail,
  changes,
  onFocus,
}: {
  kind: Kind;
  title: string;
  detail?: string;
  changes?: FieldChange[];
  onFocus?: () => void;
}) {
  const { icon: Icon, className } = KIND_STYLE[kind];
  const body = (
    <>
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', className)} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{title}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
        {shownChanges(changes).map(change => (
          <span key={change.field} className="block text-xs text-muted-foreground">
            <span className="text-foreground/80">{fieldLabel(change.field)}:</span>{' '}
            <span className="line-through opacity-70">{shownValue(change.field, change.before)}</span>
            {' → '}
            <span className="text-foreground">{shownValue(change.field, change.after)}</span>
          </span>
        ))}
      </span>
    </>
  );
  if (!onFocus) {
    return <li className="flex items-start gap-2 rounded-md px-2 py-1.5">{body}</li>;
  }
  return (
    <li>
      <button
        type="button"
        onClick={onFocus}
        title="Show on the preview"
        className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:cursor-pointer hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {body}
      </button>
    </li>
  );
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section>
      <h4 className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title} <span className="font-normal">({count})</span>
      </h4>
      <ul className="space-y-0.5">{children}</ul>
    </section>
  );
}

/**
 * What a diff changes, grouped: the project name, the game plan, devices,
 * connections, guests, components and addresses. A row brings what it is
 * about into view on the canvas.
 */
export function DiffGroups({ diff }: { diff: ProposalDiff }) {
  const focusProposalNodes = useBuilderStore(s => s.focusProposalNodes);
  const planChanges = diff.plan ?? [];
  const focus = (...ids: string[]) => () => focusProposalNodes(ids);
  return (
    <>
      {diff.build_name && (
        <Group title="Project" count={1}>
          <Row kind="changed" title="Rename project" changes={[diff.build_name]} />
        </Group>
      )}

      <Group title="Game plan" count={planChanges.length}>
        <Row
          kind="changed"
          title="Plan settings"
          changes={planChanges.map(change => ({
            field: change.field,
            before: planValue(change, change.before),
            after: planValue(change, change.after),
          }))}
        />
      </Group>

      <Group
        title="Devices"
        count={diff.nodes.added.length + diff.nodes.changed.length + diff.nodes.removed.length}
      >
        {diff.nodes.added.map(node => (
          <Row
            key={node.id}
            kind="added"
            title={node.name}
            detail={[node.type.replace(/_/g, ' '), node.ip].filter(Boolean).join(' · ')}
            onFocus={focus(node.id)}
          />
        ))}
        {diff.nodes.changed.map(node => (
          <Row
            key={node.id}
            kind="changed"
            title={node.name}
            changes={node.changes}
            onFocus={focus(node.id)}
          />
        ))}
        {diff.nodes.removed.map(node => (
          <Row
            key={node.id}
            kind="removed"
            title={node.name}
            detail={node.type.replace(/_/g, ' ')}
            onFocus={focus(node.id)}
          />
        ))}
      </Group>

      <Group
        title="Connections"
        count={
          diff.connections.added.length +
          diff.connections.changed.length +
          diff.connections.removed.length
        }
      >
        {diff.connections.added.map(link => (
          <Row
            key={`${link.source}-${link.target}`}
            kind="added"
            title={connectionText(link)}
            detail={[link.type, link.speed].filter(Boolean).join(' · ')}
            onFocus={focus(link.source, link.target)}
          />
        ))}
        {diff.connections.changed.map(link => (
          <Row
            key={`${link.source}-${link.target}`}
            kind="changed"
            title={connectionText(link)}
            changes={link.changes}
            onFocus={focus(link.source, link.target)}
          />
        ))}
        {diff.connections.removed.map(link => (
          <Row
            key={`${link.source}-${link.target}`}
            kind="removed"
            title={connectionText(link)}
            onFocus={focus(link.source, link.target)}
          />
        ))}
      </Group>

      <Group
        title="Services and VMs"
        count={diff.vms.added.length + diff.vms.changed.length + diff.vms.removed.length}
      >
        {diff.vms.added.map(vm => (
          <Row
            key={vm.id}
            kind="added"
            title={vm.name}
            detail={[`on ${vm.host_name}`, vm.type, vm.ip].filter(Boolean).join(' · ')}
            onFocus={focus(vm.host_id)}
          />
        ))}
        {diff.vms.changed.map(vm => (
          <Row
            key={vm.id}
            kind="changed"
            title={vm.name}
            detail={`on ${vm.host_name}`}
            changes={vm.changes}
            onFocus={focus(vm.host_id)}
          />
        ))}
        {diff.vms.removed.map(vm => (
          <Row
            key={vm.id}
            kind="removed"
            title={vm.name}
            detail={`on ${vm.host_name}`}
            onFocus={focus(vm.host_id)}
          />
        ))}
      </Group>

      <Group
        title="Components"
        count={diff.components.added.length + diff.components.removed.length}
      >
        {diff.components.added.map(component => (
          <Row
            key={component.id}
            kind="added"
            title={component.name}
            detail={`${component.type} in ${component.host_name}`}
            onFocus={focus(component.host_id)}
          />
        ))}
        {diff.components.removed.map(component => (
          <Row
            key={component.id}
            kind="removed"
            title={component.name}
            detail={`${component.type} in ${component.host_name}`}
            onFocus={focus(component.host_id)}
          />
        ))}
      </Group>

      <Group title="Addresses that change" count={diff.ip_changes.length}>
        {diff.ip_changes.map(change => (
          <Row
            key={`${change.kind}-${change.id}`}
            kind="changed"
            title={change.name}
            changes={[{ field: 'address', before: change.before, after: change.after }]}
            onFocus={change.kind === 'node' ? focus(change.id) : undefined}
          />
        ))}
      </Group>
    </>
  );
}
