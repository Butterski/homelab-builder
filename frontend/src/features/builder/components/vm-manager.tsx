import React, { useState } from 'react';
import { useBuilderStore } from '../store/builder-store';
import { useShallow } from 'zustand/react/shallow';
import type { StoragePool, VirtualMachine, VMType } from '../../../types';
import { storagePoolsOf } from '../lib/storage';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Textarea } from '../../../components/ui/textarea';
import { Label } from '../../../components/ui/label';
import { Plus, Trash2, Cpu, Box, Container, Server, Wifi, Pencil, Check, X } from 'lucide-react';
import { GameServerSettings } from '../../gaming/components/game-server-settings';
import { guestHoldsData } from '../../backups/lib/holds-data';
import { TickBox } from '../../../components/ui/tick-box';
import { randomUUID } from '../../../lib/uuid';
import { formatMemory } from '../../../lib/format';
import { FIELD_LABEL, SECTION_HEADING } from './panel-styles';
import { BrandIcon } from '../../icons/components/brand-icon';
import { IconPicker } from '../../icons/components/icon-picker';
import {
  ADDRESS_MODES,
  addressModeLabel,
  addressModeOf,
  isIPv4Address,
  type AddressMode,
} from '../../../lib/address-mode';

const VM_TYPE_ICONS: Record<VMType, React.ElementType> = {
  vm: Cpu,
  container: Container,
  lxc: Box,
  other: Server,
};

const VM_TYPE_LABELS: Record<VMType, string> = {
  vm: 'VM',
  container: 'Container',
  lxc: 'LXC',
  other: 'Other',
};

const STATUS: Record<VirtualMachine['status'], { dot: string; label: string; action: string }> = {
  running: { dot: 'bg-status-ok', label: 'Running', action: 'click to stop' },
  stopped: { dot: 'bg-muted-foreground', label: 'Stopped', action: 'click to start' },
  paused: { dot: 'bg-status-warn', label: 'Paused', action: 'click to start' },
};


interface Props {
  nodeId: string;
}

/** The form state of a guest. The disk size is kept as typed; empty means not set. */
type VMDraft = Partial<VirtualMachine> & {
  disk_gb?: string;
  notes?: string;
  icon?: string;
  address_mode?: AddressMode;
  /** A container's own LAN address (macvlan) instead of ports on its host. */
  macvlan?: boolean;
  /** Id of a storage pool of the host; empty means none. */
  pool?: string;
  /** Set once the owner ticks or unticks it; unset follows the guest's kind. */
  holds_data?: boolean;
  /** The catalog service the guest came from, for the holds-data default. */
  catalog_service_name?: string;
  /** A game server: it keeps the game's own network rules. */
  game?: boolean;
};

/** Details with the draft's explicit holds-data choice; unset leaves it to the guest's kind. */
function withHoldsData(details: Record<string, unknown>, draft: VMDraft) {
  if (typeof draft.holds_data === 'boolean') details.holds_data = draft.holds_data;
  else delete details.holds_data;
  return details;
}

/** Details with the draft's pool; empty means no pool. */
function withPool(details: Record<string, unknown>, draft: VMDraft) {
  if (draft.pool) details.pool = draft.pool;
  else delete details.pool;
  return details;
}

/** Whether a draft may choose its container network. */
const hasNetworkChoice = (draft: VMDraft) => draft.type === 'container' && !draft.game;

/** Details with the draft's container network; only a container may be macvlan. */
function withContainerNetwork(details: Record<string, unknown>, draft: VMDraft) {
  if (hasNetworkChoice(draft) && draft.macvlan) details.container_network = 'macvlan';
  else delete details.container_network;
  return details;
}

const EMPTY_VM_DRAFT: VMDraft = {
  type: 'container',
  status: 'running',
  name: '',
  os: '',
  ip: '',
  address_mode: 'auto',
  mac_address: '',
  cpu_cores: 1,
  ram_mb: 512,
  disk_gb: '',
  notes: '',
};

/** Whether the address part of a draft can be saved: a static guest needs its address. */
const addressReady = (draft: VMDraft) =>
  draft.address_mode !== 'static' || isIPv4Address(draft.ip ?? '');

/**
 * The address of a guest and its details as the draft sets them. A static
 * guest keeps its address in `static_ip` and `ip`; the other modes have none
 * of their own, and an auto guest keeps the address it was given until the
 * next save hands it one again.
 */
function withAddress(
  details: Record<string, unknown> | undefined,
  draft: VMDraft,
): { ip?: string; details: Record<string, unknown> } {
  const mode = draft.address_mode ?? 'auto';
  const next = { ...details };
  delete next.static_ip;
  delete next.address_mode;
  if (mode === 'static') {
    const ip = (draft.ip ?? '').trim();
    next.address_mode = 'static';
    next.static_ip = ip;
    return { ip, details: next };
  }
  if (mode !== 'auto') next.address_mode = mode;
  return { ip: mode === 'auto' ? draft.ip || undefined : undefined, details: next };
}

interface VMFormFieldsProps {
  draft: VMDraft;
  setDraft: React.Dispatch<React.SetStateAction<VMDraft>>;
  namePlaceholder?: string;
  pools: StoragePool[];
}

/** Shared field set of the add and edit forms. */
function VMFormFields({ draft, setDraft, namePlaceholder, pools }: VMFormFieldsProps) {
  const mode = draft.address_mode ?? 'auto';
  const simpleMode = useBuilderStore(state => state.simpleMode);
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label className={FIELD_LABEL}>Name</Label>
          <Input
            className="h-7 text-xs"
            placeholder={namePlaceholder}
            value={draft.name}
            onChange={e => setDraft(p => ({ ...p, name: e.target.value }))}
          />
        </div>
        <div>
          <Label className={FIELD_LABEL}>Type</Label>
          <select
            className="w-full h-7 text-xs rounded-md border bg-background px-2"
            aria-label="Type"
            value={draft.type}
            onChange={e => setDraft(p => ({ ...p, type: e.target.value as VMType }))}
          >
            <option value="container">Container</option>
            <option value="vm">VM</option>
            <option value="lxc">LXC</option>
            <option value="other">Other</option>
          </select>
        </div>
      </div>
      <IconPicker
        value={draft.icon}
        onChange={icon => setDraft(p => ({ ...p, icon }))}
      />
      <div>
        <Label className={FIELD_LABEL}>OS or image</Label>
        <Input
          className="h-7 text-xs"
          placeholder="Ubuntu 24.04"
          value={draft.os}
          onChange={e => setDraft(p => ({ ...p, os: e.target.value }))}
        />
      </div>
      <div>
        <Label className={FIELD_LABEL}>MAC address</Label>
        <Input
          className="h-7 font-mono text-xs"
          placeholder="aa:bb:cc:dd:ee:ff"
          value={draft.mac_address}
          onChange={e => setDraft(p => ({ ...p, mac_address: e.target.value }))}
        />
      </div>
      {!simpleMode && hasNetworkChoice(draft) && (
        <div>
          <Label htmlFor="vm-container-network" className={FIELD_LABEL}>
            Network
          </Label>
          <select
            id="vm-container-network"
            className="w-full h-7 text-xs rounded-md border bg-background px-2"
            value={draft.macvlan ? 'macvlan' : 'host'}
            onChange={e => setDraft(p => ({ ...p, macvlan: e.target.value === 'macvlan' }))}
          >
            <option value="host">Ports on the host</option>
            <option value="macvlan">Own address on the LAN (macvlan)</option>
          </select>
        </div>
      )}
      {!simpleMode && pools.length > 0 && (
        <div>
          <Label htmlFor="vm-pool" className={FIELD_LABEL}>
            Pool
          </Label>
          <select
            id="vm-pool"
            className="w-full h-7 text-xs rounded-md border bg-background px-2"
            value={draft.pool ?? ''}
            onChange={e => setDraft(p => ({ ...p, pool: e.target.value }))}
          >
            <option value="">None</option>
            {pools.map(pool => (
              <option key={pool.id} value={pool.id}>
                {pool.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {!simpleMode && (
      <label className="flex items-center gap-2 text-xs">
        <TickBox
          checked={
            draft.holds_data ??
            guestHoldsData({
              name: draft.name ?? '',
              type: draft.type ?? 'container',
              details: draft.catalog_service_name
                ? { catalog_service_name: draft.catalog_service_name }
                : undefined,
            })
          }
          onChange={e => setDraft(p => ({ ...p, holds_data: e.target.checked }))}
        />
        Holds data that needs a backup
      </label>
      )}
      {!simpleMode && (
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label className={FIELD_LABEL}>Address</Label>
          <select
            aria-label="Address mode"
            className="w-full h-7 text-xs rounded-md border bg-background px-2"
            value={mode}
            onChange={e => {
              const next = e.target.value as AddressMode;
              setDraft(p => ({
                ...p,
                address_mode: next,
                ip: next === 'dhcp' || next === 'none' ? '' : p.ip,
              }));
            }}
          >
            {ADDRESS_MODES.map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label className={FIELD_LABEL}>IP</Label>
          <Input
            aria-label="IP address"
            className={`h-7 font-mono text-xs ${mode === 'static' ? '' : 'text-muted-foreground'}`}
            placeholder={
              mode === 'static' ? '192.168.1.50' : (addressModeLabel(mode) ?? 'From the plan')
            }
            readOnly={mode !== 'static'}
            value={draft.ip}
            onChange={e => setDraft(p => ({ ...p, ip: e.target.value }))}
          />
        </div>
        <p className="col-span-2 text-[10px] text-muted-foreground">
          {mode === 'static' && !addressReady(draft)
            ? 'Type a valid IPv4 address.'
            : ADDRESS_MODES.find(option => option.value === mode)?.hint}
        </p>
      </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <div>
          <Label className={FIELD_LABEL}>CPU cores</Label>
          <Input
            className="h-7 text-xs"
            type="number"
            min={1}
            max={32}
            value={draft.cpu_cores}
            onChange={e => setDraft(p => ({ ...p, cpu_cores: Number(e.target.value) }))}
          />
        </div>
        <div>
          <Label className={FIELD_LABEL}>RAM (MB)</Label>
          <Input
            className="h-7 text-xs"
            type="number"
            min={128}
            step={128}
            value={draft.ram_mb}
            onChange={e => setDraft(p => ({ ...p, ram_mb: Number(e.target.value) }))}
          />
        </div>
        <div>
          <Label className={FIELD_LABEL}>Disk (GB)</Label>
          <Input
            className="h-7 text-xs"
            type="number"
            min={0}
            placeholder="—"
            title="Leave empty when the size is not planned yet"
            value={draft.disk_gb ?? ''}
            onChange={e => setDraft(p => ({ ...p, disk_gb: e.target.value }))}
          />
        </div>
      </div>
      <div>
        <Label className={FIELD_LABEL}>Notes</Label>
        <Textarea
          className="min-h-0 text-xs"
          rows={2}
          maxLength={2000}
          placeholder="What it is for, ports, backups"
          value={draft.notes ?? ''}
          onChange={e => setDraft(p => ({ ...p, notes: e.target.value }))}
        />
      </div>
    </>
  );
}

export const VMManager = React.memo(function VMManager({ nodeId }: Props) {
  const { hardwareNodes, addVM, removeVM, updateVM } = useBuilderStore(
    useShallow(state => ({
      hardwareNodes: state.hardwareNodes,
      addVM: state.addVM,
      removeVM: state.removeVM,
      updateVM: state.updateVM,
    })),
  );
  const node = hardwareNodes.find(n => n.id === nodeId);
  const vms = node?.vms || [];
  const pools = storagePoolsOf(node);

  const [isAdding, setIsAdding] = useState(false);
  const [editingVmId, setEditingVmId] = useState<string | null>(null);
  const [editVM, setEditVM] = useState<VMDraft>({});
  const [newVM, setNewVM] = useState<VMDraft>(EMPTY_VM_DRAFT);

  const handleAdd = () => {
    const disk = Number(newVM.disk_gb) || 0;
    const notes = newVM.notes?.trim() ?? '';
    if (!newVM.name?.trim() || !addressReady(newVM)) return;
    const address = withAddress(
      {
        ...(disk > 0 && { disk_gb: disk }),
        ...(notes ? { notes } : {}),
        ...(newVM.icon ? { icon: newVM.icon } : {}),
      },
      newVM,
    );
    addVM(nodeId, {
      id: randomUUID(),
      name: newVM.name!,
      type: (newVM.type as VMType) || 'container',
      status: (newVM.status as VirtualMachine['status']) || 'running',
      ip: address.ip,
      details: withHoldsData(withPool(withContainerNetwork(address.details, newVM), newVM), newVM),
      mac_address: newVM.mac_address || undefined,
      os: newVM.os || undefined,
      cpu_cores: newVM.cpu_cores,
      ram_mb: newVM.ram_mb,
    });
    setIsAdding(false);
    setNewVM(EMPTY_VM_DRAFT);
  };

  const cycleStatus = (vm: VirtualMachine) => {
    const next: Record<string, VirtualMachine['status']> = {
      running: 'stopped',
      stopped: 'running',
      paused: 'running',
    };
    updateVM(nodeId, vm.id, { status: next[vm.status] });
  };

  const startEditing = (vm: VirtualMachine) => {
    const staticIP = typeof vm.details?.static_ip === 'string' ? vm.details.static_ip : '';
    // A guest stored before address modes keeps the address it pinned.
    const mode =
      vm.details?.address_mode === undefined && staticIP ? 'static' : addressModeOf(vm.details);
    setEditingVmId(vm.id);
    setEditVM({
      name: vm.name,
      type: vm.type,
      os: vm.os || '',
      ip: mode === 'static' ? staticIP || vm.ip || '' : vm.ip || '',
      address_mode: mode,
      mac_address: vm.mac_address || '',
      cpu_cores: vm.cpu_cores || 1,
      ram_mb: vm.ram_mb || 512,
      disk_gb: Number(vm.details?.disk_gb) > 0 ? String(vm.details?.disk_gb) : '',
      notes: typeof vm.details?.notes === 'string' ? vm.details.notes : '',
      icon: typeof vm.details?.icon === 'string' ? vm.details.icon : undefined,
      macvlan: vm.details?.container_network === 'macvlan',
      game: Boolean(vm.details?.game),
      pool: typeof vm.details?.pool === 'string' ? vm.details.pool : '',
      holds_data: typeof vm.details?.holds_data === 'boolean' ? vm.details.holds_data : undefined,
      catalog_service_name:
        typeof vm.details?.catalog_service_name === 'string'
          ? vm.details.catalog_service_name
          : undefined,
    });
  };

  const saveEdit = () => {
    if (!editingVmId || !editVM.name?.trim() || !addressReady(editVM)) return;
    const address = withAddress(vms.find(vm => vm.id === editingVmId)?.details, editVM);
    const details = address.details;
    const disk = Number(editVM.disk_gb) || 0;
    const notes = editVM.notes?.trim() ?? '';
    if (disk > 0) details.disk_gb = disk;
    else delete details.disk_gb;
    if (notes) details.notes = notes;
    else delete details.notes;
    if (editVM.icon) details.icon = editVM.icon;
    else delete details.icon;
    withContainerNetwork(details, editVM);
    withPool(details, editVM);
    withHoldsData(details, editVM);
    updateVM(nodeId, editingVmId, {
      name: editVM.name!,
      type: (editVM.type as VMType) || 'container',
      os: editVM.os || undefined,
      ip: address.ip,
      details,
      mac_address: editVM.mac_address || undefined,
      cpu_cores: editVM.cpu_cores,
      ram_mb: editVM.ram_mb,
    });
    setEditingVmId(null);
    setEditVM({});
  };

  const cancelEdit = () => {
    setEditingVmId(null);
    setEditVM({});
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className={SECTION_HEADING}>Guests ({vms.length})</h4>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          onClick={() => setIsAdding(!isAdding)}
          aria-expanded={isAdding}
        >
          <Plus className="size-3.5" /> Add a guest
        </Button>
      </div>

      {/* Add form */}
      {isAdding && (
        <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
          <VMFormFields draft={newVM} setDraft={setNewVM} namePlaceholder="e.g. nginx" pools={pools} />
          <div className="flex gap-2 pt-1">
            <Button
              size="sm"
              className="h-7 text-xs flex-1"
              onClick={handleAdd}
              disabled={!addressReady(newVM)}
            >
              {newVM.type === 'vm'
                ? 'Add VM'
                : newVM.type === 'lxc'
                  ? 'Add LXC container'
                  : newVM.type === 'other'
                    ? 'Add guest'
                    : 'Add container'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => setIsAdding(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* VM list */}
      {vms.length === 0 && !isAdding && (
        <p className="text-xs text-muted-foreground">
          No virtual machines or containers on this device yet.
        </p>
      )}

      {vms.map(vm => {
        const Icon = VM_TYPE_ICONS[vm.type] || Box;
        const modeLabel = addressModeLabel(addressModeOf(vm.details));
        const isEditing = editingVmId === vm.id;

        if (isEditing) {
          return (
            <div
              key={vm.id}
              className="rounded-lg border border-primary/50 bg-muted/30 p-3 space-y-2"
            >
              <VMFormFields draft={editVM} setDraft={setEditVM} pools={pools} />
              <div className="flex gap-2 pt-1">
                <Button
                  size="sm"
                  className="h-7 text-xs flex-1"
                  onClick={saveEdit}
                  disabled={!addressReady(editVM)}
                >
                  <Check className="size-3 mr-1" /> Save
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={cancelEdit}>
                  <X className="size-3 mr-1" /> Cancel
                </Button>
              </div>
            </div>
          );
        }

        return (
          <div key={vm.id} className="rounded-lg border bg-background/60 p-2.5">
            <div className="flex items-start gap-2">
            <div className="mt-0.5 shrink-0">
              <BrandIcon
                icon={vm.details?.icon}
                className="size-3.5"
                fallback={<Icon className="size-3.5 text-muted-foreground" />}
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold truncate">{vm.name}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{VM_TYPE_LABELS[vm.type] ?? vm.type}</span>
              </div>
              {vm.os && <p className="text-[11px] text-muted-foreground">{vm.os}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                {(modeLabel ?? vm.ip) && (
                  <span className={`flex items-center gap-0.5 whitespace-nowrap ${modeLabel ? '' : 'font-mono text-foreground'}`}>
                    <Wifi className="size-2.5" aria-hidden="true" />
                    {modeLabel ?? vm.ip}
                  </span>
                )}
                {vm.cpu_cores && <span className="whitespace-nowrap">{vm.cpu_cores} vCPU</span>}
                {vm.ram_mb && <span className="whitespace-nowrap">{formatMemory(vm.ram_mb)} RAM</span>}
                {Number(vm.details?.disk_gb) > 0 && (
                  <span className="whitespace-nowrap">{Number(vm.details?.disk_gb)} GB disk</span>
                )}
              </div>
              {typeof vm.details?.notes === 'string' && vm.details.notes && (
                <p className="mt-1 text-[10px] text-muted-foreground whitespace-pre-wrap line-clamp-3">
                  {vm.details.notes}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {/* Status toggle */}
              <button
                type="button"
                onClick={() => cycleStatus(vm)}
                className="inline-flex size-6 items-center justify-center rounded-md hover:bg-muted"
                title={`${STATUS[vm.status]?.label ?? vm.status}: ${STATUS[vm.status]?.action ?? 'click to start'}`}
                aria-label={`${vm.name}: ${STATUS[vm.status]?.label ?? vm.status}, ${STATUS[vm.status]?.action ?? 'click to start'}`}
              >
                <span className={`size-2.5 rounded-full ${STATUS[vm.status]?.dot ?? 'bg-muted-foreground'}`} />
              </button>
              <Button
                size="icon"
                variant="ghost"
                className="size-6 text-muted-foreground hover:text-primary"
                onClick={() => startEditing(vm)}
                title="Edit"
                aria-label={`Edit ${vm.name}`}
              >
                <Pencil className="size-3" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-6 text-muted-foreground hover:text-destructive"
                onClick={() => removeVM(nodeId, vm.id)}
                aria-label={`Remove ${vm.name}`}
              >
                <Trash2 className="size-3" />
              </Button>
            </div>
            </div>
            <GameServerSettings nodeId={nodeId} vm={vm} />
          </div>
        );
      })}
    </div>
  );
});
