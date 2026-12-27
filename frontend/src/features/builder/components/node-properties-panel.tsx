import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useBuilderStore } from '../store/builder-store';
import { useShallow } from 'zustand/react/shallow';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { X, Trash2, AlertCircle, Wand2, AlertTriangle, ChevronDown, Save, Route, Zap } from 'lucide-react';
import { SiteNameField } from './site-name-field';
import { toast } from 'sonner';
import type { BuilderTag, HardwareNode, HardwareSpec } from '../../../types';
import { ADDRESS_MODES, addressModeOf, type AddressMode } from '../../../lib/address-mode';
import { VMManager } from './vm-manager';
import { InternalComponentManager } from './internal-component-manager';
import { StoragePoolsSection } from './storage-pools-section';
import { GamingNodeFields } from '../../gaming/components/gaming-node-fields';
import { PowerFields } from './power-fields';
import { PortSettingsEditor } from './port-settings-editor';
import { HostInterfacesSection } from './host-interfaces-section';
import { HoldsDataField } from '../../backups/components/holds-data-field';
import { MULTI_NIC_TYPES } from '../lib/host-interfaces';
import { DeviceKindField, InternetLineFields } from './device-fields';
import { NodeAssetField } from '../../inventory/components/node-asset-field';
import {
  canNodeHostVMs,
  nodeHasCPU,
  nodeHasDynamicPorts,
  nodeHasRAM,
  nodeHasStorage,
  isNetworkNode,
  isFloorNode,
  isComputeNode,
} from '../../../lib/hardware-config';
import { getHostLoad } from '../lib/resource-usage';
import { getNodePortCount, maxPortCount, parsePortCount } from '../lib/port-count';
import { withPortCount } from '../lib/port-config';
import { DEFAULT_DEVICE_U } from './rack-node-constants';
import { useHardware } from '../../catalog/api/use-hardware';
import { HardwareBlueprintCreator } from '../../catalog/components/hardware-blueprint-creator';
import { Textarea } from '../../../components/ui/textarea';
import { IconPicker } from '../../icons/components/icon-picker';

const IP_REGEX =
  /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;

/** A size in GB as the form shows it: whole terabytes in TB, anything else in GB. */
function sizeField(gb: number): { value: string; unit: 'GB' | 'TB' } {
  return gb >= 1000 && gb % 1000 === 0
    ? { value: String(gb / 1000), unit: 'TB' }
    : { value: String(gb), unit: 'GB' };
}

type FieldErrors = { ip?: string; mask?: string; gateway?: string; macAddress?: string };

/** What is wrong with the network fields of the form; empty when they can be saved. */
function fieldErrors(fields: {
  ip: string;
  mask: string;
  gateway: string;
  macAddress: string;
  addressMode: AddressMode;
}) {
  const errors: FieldErrors = {};
  if (fields.ip && !IP_REGEX.test(fields.ip)) errors.ip = 'Invalid IPv4';
  // The server refuses a static device without its address.
  if (fields.addressMode === 'static' && !fields.ip.trim()) errors.ip = 'Type the address';
  if (fields.mask && !IP_REGEX.test(fields.mask)) errors.mask = 'Invalid mask';
  if (fields.gateway && !IP_REGEX.test(fields.gateway)) errors.gateway = 'Invalid gateway';
  if (fields.macAddress && !/^([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})$/.test(fields.macAddress))
    errors.macAddress = 'Invalid MAC';
  return errors;
}

type PanelForm = {
  name: string;
  ip: string;
  macAddress: string;
  mask: string;
  gateway: string;
  dhcpEnabled: boolean;
  addressMode: AddressMode;
  model: string;
  cpu: string;
  ram: string;
  ramUnit: 'GB' | 'TB';
  storage: string;
  storageUnit: 'GB' | 'TB';
  hypervisorEnabled: boolean;
  appHostEnabled: boolean;
  storageEnabled: boolean;
  routingEnabled: boolean;
  natEnabled: boolean;
  firewallEnabled: boolean;
  networkZone: NonNullable<HardwareSpec['network_zone']>;
  publicIP: string;
  provider: string;
  region: string;
  notes: string;
};

/**
 * The form as it shows a device. A field that still reads like this was not
 * edited, so it is not written back: selecting a device must not fill its
 * details with the form's defaults.
 */
function formOf(node: HardwareNode): PanelForm {
  const details = node.details;
  const ramField = details?.ram ? sizeField(Number(details.ram)) : { value: '', unit: 'GB' as const };
  const storageField = details?.storage
    ? sizeField(Number(details.storage))
    : { value: '', unit: 'GB' as const };
  return {
    name: node.name,
    ip: node.ip || '',
    macAddress: node.mac_address || '',
    mask: node.subnet_mask || '',
    gateway: node.gateway || '',
    dhcpEnabled: details?.dhcp_enabled ?? (node.type === 'router' || node.type === 'firewall'),
    addressMode: addressModeOf(details),
    model: details?.model || '',
    cpu: details?.cpu?.toString() || '',
    ram: ramField.value,
    ramUnit: ramField.unit,
    storage: storageField.value,
    storageUnit: storageField.unit,
    hypervisorEnabled: details?.hypervisor_enabled ?? false,
    appHostEnabled: details?.app_host_enabled ?? false,
    storageEnabled: details?.storage_enabled ?? false,
    routingEnabled: details?.routing_enabled ?? false,
    natEnabled: details?.nat_enabled ?? false,
    firewallEnabled: details?.firewall_enabled ?? false,
    networkZone: details?.network_zone || 'lan',
    publicIP: details?.public_ip || '',
    provider: details?.provider || '',
    region: details?.region || '',
    notes: details?.notes || '',
  };
}

/** Whether a device of this type hands out addresses, given its routing switches. */
function providesDHCP(type: string, form: Pick<PanelForm, 'natEnabled' | 'routingEnabled'>): boolean {
  return (
    type === 'router' ||
    ((type === 'firewall' || type === 'server_v2' || type === 'vps') &&
      (form.natEnabled || form.routingEnabled))
  );
}

export const NodePropertiesPanel = memo(function NodePropertiesPanel() {
  const {
    selectedNodeId,
    hardwareNodes,
    selectNode,
    updateHardware,
    removeHardware,
    reassignAllIPs,
    tags,
  } = useBuilderStore(
    useShallow(state => ({
      selectedNodeId: state.selectedNodeId,
      hardwareNodes: state.hardwareNodes,
      selectNode: state.selectNode,
      updateHardware: state.updateHardware,
      removeHardware: state.removeHardware,
      reassignAllIPs: state.reassignAllIPs,
      tags: state.tags,
    })),
  );
  const simpleMode = useBuilderStore(state => state.simpleMode);

  const [name, setName] = useState('');
  const [ip, setIp] = useState('');
  const [macAddress, setMacAddress] = useState('');
  const [mask, setMask] = useState('');
  const [gateway, setGateway] = useState('');
  const [dhcpEnabled, setDhcpEnabled] = useState(false);
  const [addressMode, setAddressMode] = useState<AddressMode>('auto');
  const [model, setModel] = useState('');
  const [cpu, setCpu] = useState('');
  const [ram, setRam] = useState('');
  const [storage, setStorage] = useState('');
  const [ports, setPorts] = useState('');
  const [portsHint, setPortsHint] = useState<string | null>(null);
  const [hypervisorEnabled, setHypervisorEnabled] = useState(false);
  const [appHostEnabled, setAppHostEnabled] = useState(false);
  const [storageEnabled, setStorageEnabled] = useState(false);
  const [routingEnabled, setRoutingEnabled] = useState(false);
  const [natEnabled, setNatEnabled] = useState(false);
  const [firewallEnabled, setFirewallEnabled] = useState(false);
  const [networkZone, setNetworkZone] = useState<NonNullable<HardwareSpec['network_zone']>>('lan');
  const [publicIP, setPublicIP] = useState('');
  const [provider, setProvider] = useState('');
  const [region, setRegion] = useState('');
  const [tagToAdd, setTagToAdd] = useState('');
  const [notes, setNotes] = useState('');

  const [ramUnit, setRamUnit] = useState<'GB' | 'TB'>('GB');
  const [storageUnit, setStorageUnit] = useState<'GB' | 'TB'>('GB');

  const [errors, setErrors] = useState<FieldErrors>({});
  const [netOpen, setNetOpen] = useState(false);
  const [modelSearchOpen, setModelSearchOpen] = useState(false);
  const [blueprintCreatorOpen, setBlueprintCreatorOpen] = useState(false);

  const selectedNode = hardwareNodes.find(n => n.id === selectedNodeId);
  const isGatewayCapable =
    !!selectedNode &&
    (selectedNode.type === 'router' ||
      selectedNode.type === 'firewall' ||
      selectedNode.type === 'server_v2' ||
      selectedNode.type === 'vps');
  const canProvideDHCP = !!selectedNode && providesDHCP(selectedNode.type, { natEnabled, routingEnabled });

  const { data: hardwareResponse } = useHardware(
    selectedNode ? { category: selectedNode.type, limit: 100 } : {},
  );

  const hardwareList = hardwareResponse?.data;
  const filteredHardware = useMemo(() => {
    if (!hardwareList || !model) return [];
    const lowerModel = model.toLowerCase();
    return hardwareList.filter(p => {
      const full = (p.brand + ' ' + p.model).toLowerCase();
      return full.includes(lowerModel) && full !== lowerModel;
    });
  }, [hardwareList, model]);

  const parseHardwareSpecString = (spec: Record<string, string | number | boolean>) => {
    let cpu = undefined;
    if (spec.cpu) {
      const cpuStr = String(spec.cpu).toLowerCase();
      const matchCoreNum = cpuStr.match(/(\d+)\s*-core/);
      if (matchCoreNum) cpu = parseInt(matchCoreNum[1], 10);
      else if (cpuStr.includes('quad-core')) cpu = 4;
      else if (cpuStr.includes('dual-core')) cpu = 2;
      else if (cpuStr.includes('octa-core') || cpuStr.includes('8-core')) cpu = 8;
      const multiMatch = cpuStr.match(/^(\d+)x/);
      if (multiMatch && cpu) {
        cpu *= parseInt(multiMatch[1], 10);
      }
    }

    let ramGB = undefined;
    if (spec.ram) {
      const ramStr = String(spec.ram).toUpperCase();
      const gbMatch = ramStr.match(/(\d+(?:\.\d+)?)\s*GB/);
      const mbMatch = ramStr.match(/(\d+)\s*MB/);
      if (gbMatch) ramGB = parseFloat(gbMatch[1]);
      else if (mbMatch) ramGB = parseInt(mbMatch[1], 10) / 1024;
    }

    let storageGB = undefined;
    if (spec.storage || spec.capacity) {
      const storageStr = String(spec.storage || spec.capacity).toUpperCase();
      const gbMatch = storageStr.match(/(\d+(?:\.\d+)?)\s*GB/);
      const tbMatch = storageStr.match(/(\d+(?:\.\d+)?)\s*TB/);

      let base = 0;
      if (gbMatch) base = parseFloat(gbMatch[1]);
      else if (tbMatch) base = parseFloat(tbMatch[1]) * 1024;

      const multiMatch = storageStr.match(/^(\d+)X/);
      if (multiMatch && base) base *= parseInt(multiMatch[1], 10);
      if (base > 0) storageGB = base;
    }

    let rackUnits = undefined;
    if (spec.form_factor || spec.units) {
      const ffStr = String(spec.form_factor || spec.units).toLowerCase();
      const ruMatch = ffStr.match(/(\d+)u\s*rack/);
      if (ruMatch) rackUnits = parseInt(ruMatch[1], 10);
      else if (spec.units) rackUnits = parseInt(String(spec.units), 10);
    }

    return { cpu, ram: ramGB, storage: storageGB, rackUnits };
  };

  const selectedId = selectedNode?.id;
  const selectedType = selectedNode?.type;

  // The form follows the device in the store: another selection, or a change
  // made elsewhere (undo, a reload, addresses from a save).
  const [syncedNode, setSyncedNode] = useState<HardwareNode | undefined>(undefined);
  const notesDirty = useRef(false);
  if (selectedNode !== syncedNode) {
    setSyncedNode(selectedNode);
    if (selectedNode) {
      const form = formOf(selectedNode);
      setName(form.name);
      setIp(form.ip);
      setMacAddress(form.macAddress);
      setMask(form.mask);
      setGateway(form.gateway);
      setDhcpEnabled(form.dhcpEnabled);
      setAddressMode(form.addressMode);
      setModel(form.model);
      setCpu(form.cpu);
      setRam(form.ram);
      setRamUnit(form.ramUnit);
      setStorage(form.storage);
      setStorageUnit(form.storageUnit);
      setPorts(String(getNodePortCount(selectedNode.type, selectedNode.details?.ports)));
      if (selectedNode.id !== syncedNode?.id) setPortsHint(null);
      setHypervisorEnabled(form.hypervisorEnabled);
      setAppHostEnabled(form.appHostEnabled);
      setStorageEnabled(form.storageEnabled);
      setRoutingEnabled(form.routingEnabled);
      setNatEnabled(form.natEnabled);
      setFirewallEnabled(form.firewallEnabled);
      setNetworkZone(form.networkZone);
      setPublicIP(form.publicIP);
      setProvider(form.provider);
      setRegion(form.region);
      // Keep an in-progress note edit while other updates replace this node
      // in the store (for example, a save response that recalculates IPs).
      if (!notesDirty.current || selectedNode.id !== syncedNode?.id) {
        setNotes(form.notes);
        notesDirty.current = false;
      }
      setErrors({});
    }
  }

  // Saved half a second after the last edit of the form. The device is read
  // from the store when the write happens, so fields saved outside this form
  // in the meantime (rack slot, seats, circuit) are kept, and only the fields
  // that differ from what the form would show for it are written.
  useEffect(() => {
    if (!selectedId || !selectedType) return;
    const timer = setTimeout(() => {
      const nextErrors = fieldErrors({ ip, mask, gateway, macAddress, addressMode });
      setErrors(nextErrors);
      if (Object.keys(nextErrors).length > 0) return;
      const current = useBuilderStore.getState().hardwareNodes.find(node => node.id === selectedId);
      if (!current) return;
      const form: PanelForm = {
        name, ip, macAddress, mask, gateway, dhcpEnabled, addressMode, model, cpu, ram, ramUnit,
        storage, storageUnit, hypervisorEnabled, appHostEnabled, storageEnabled, routingEnabled,
        natEnabled, firewallEnabled, networkZone, publicIP, provider, region, notes,
      };
      const saved = formOf(current);
      const edited = (...keys: (keyof PanelForm)[]) => keys.some(key => form[key] !== saved[key]);
      const parseNum = (val: string) => {
        if (!val || val.trim() === '') return undefined;
        const num = Number(val);
        return isNaN(num) ? undefined : num;
      };
      const hostsGuests = selectedType === 'server_v2' || selectedType === 'vps';
      const routes = hostsGuests || selectedType === 'firewall';

      const updates: Partial<HardwareNode> = {};
      if (edited('name')) updates.name = name;
      if (edited('ip')) updates.ip = ip;
      if (edited('macAddress')) updates.mac_address = macAddress;
      if (edited('mask')) updates.subnet_mask = mask;
      if (edited('gateway')) updates.gateway = gateway;

      const details: HardwareSpec = { ...current.details };
      let detailsEdited = false;
      const write = <K extends keyof HardwareSpec>(key: K, value: HardwareSpec[K]) => {
        if (value === undefined) delete details[key];
        else details[key] = value;
        detailsEdited = true;
      };
      if (edited('model')) write('model', model);
      // Switching NAT or routing on decides whether DHCP applies at all.
      if (edited('dhcpEnabled') || canProvideDHCP !== providesDHCP(selectedType, saved)) {
        write('dhcp_enabled', canProvideDHCP ? dhcpEnabled : undefined);
      }
      // Absent is auto, so auto removes the key. Routers have no mode.
      if (edited('addressMode')) {
        write(
          'address_mode',
          selectedType === 'router' || addressMode === 'auto' ? undefined : addressMode,
        );
      }
      if (edited('cpu')) write('cpu', parseNum(cpu));
      if (edited('ram', 'ramUnit')) {
        const value = parseNum(ram);
        write('ram', value ? value * (ramUnit === 'TB' ? 1000 : 1) : undefined);
      }
      if (edited('storage', 'storageUnit')) {
        const value = parseNum(storage);
        write('storage', value ? value * (storageUnit === 'TB' ? 1000 : 1) : undefined);
      }
      if (edited('hypervisorEnabled')) write('hypervisor_enabled', hostsGuests ? hypervisorEnabled : undefined);
      if (edited('appHostEnabled')) write('app_host_enabled', hostsGuests ? appHostEnabled : undefined);
      if (edited('storageEnabled')) {
        write('storage_enabled', selectedType === 'server_v2' ? storageEnabled : undefined);
      }
      if (edited('routingEnabled')) write('routing_enabled', routes ? routingEnabled : undefined);
      if (edited('natEnabled')) write('nat_enabled', routes ? natEnabled : undefined);
      if (edited('firewallEnabled')) {
        write(
          'firewall_enabled',
          selectedType === 'server_v2' || selectedType === 'firewall' ? firewallEnabled : undefined,
        );
      }
      if (edited('networkZone')) write('network_zone', isNetworkNode(selectedType) ? networkZone : undefined);
      if (edited('publicIP')) write('public_ip', selectedType === 'vps' ? publicIP : undefined);
      if (edited('provider')) write('provider', selectedType === 'vps' ? provider : undefined);
      if (edited('region')) write('region', selectedType === 'vps' ? region : undefined);
      if (edited('notes')) write('notes', notes);
      if (detailsEdited) updates.details = details;

      if (Object.keys(updates).length > 0) updateHardware(selectedId, updates);
      notesDirty.current = false;
    }, 500);
    return () => clearTimeout(timer);
  }, [
    selectedId,
    selectedType,
    canProvideDHCP,
    updateHardware,
    name,
    ip,
    macAddress,
    mask,
    gateway,
    dhcpEnabled,
    addressMode,
    model,
    cpu,
    ram,
    ramUnit,
    storage,
    storageUnit,
    hypervisorEnabled,
    appHostEnabled,
    storageEnabled,
    routingEnabled,
    natEnabled,
    firewallEnabled,
    networkZone,
    publicIP,
    provider,
    region,
    notes,
  ]);

  if (!selectedNode) return null;

  const handleDelete = () => {
    removeHardware(selectedNode.id);
    selectNode(null);
  };

  const assignedTagIds = selectedNode.details?.tags ?? [];
  // Other fields of the panel save on a delay: start from the device as stored now.
  const updateNodeTags = (next: string[]) => {
    const latest = useBuilderStore.getState().hardwareNodes.find(node => node.id === selectedNode.id);
    updateHardware(selectedNode.id, {
      details: { ...latest?.details, tags: next },
    });
  };

  // The server hands out addresses with every save; the field follows when it answers.
  const handleAutoIP = () => {
    void reassignAllIPs().catch(() =>
      toast.error('No address could be assigned: the project was not saved.'),
    );
  };

  // Static keeps the address the device has now; DHCP and None give it up.
  const handleAddressModeChange = (mode: AddressMode) => {
    setAddressMode(mode);
    if (mode === 'dhcp' || mode === 'none') setIp('');
  };

  // The port count is saved at once, never below the highest cabled port, and
  // settings of removed ports go with them.
  const commitPorts = (requested: number | undefined) => {
    const state = useBuilderStore.getState();
    const current = state.hardwareNodes.find(node => node.id === selectedNode.id);
    if (!current) return;
    if (requested === undefined) {
      setPorts(String(getNodePortCount(current.type, current.details?.ports)));
      return;
    }
    const next = withPortCount(current, state.edges, requested);
    setPorts(String(next.count));
    setPortsHint(
      next.clamped && next.count > requested ? `Ports up to eth${next.count - 1} carry cables.` : null,
    );
    if (current.details?.ports !== next.count) updateHardware(current.id, { details: next.details });
  };

  const isLegacyServer = selectedNode.type === 'server';
  const isNewServer = selectedNode.type === 'server_v2';
  const isRack = selectedNode.type === 'rack';
  const isInRack = !!selectedNode.parent_id;
  const supportsVMs = canNodeHostVMs(selectedNode.type);
  const isNetworked = isNetworkNode(selectedNode.type);
  // A router's address is the gateway of its network: it has no mode, and the owner types it.
  const hasAddressMode = isNetworked && selectedNode.type !== 'router';
  const ipEditable = !hasAddressMode || addressMode === 'static';
  const ipPlaceholder = !hasAddressMode
    ? '192.168.1.1'
    : addressMode === 'static'
      ? 'Static IP'
      : addressMode === 'dhcp'
        ? 'Lease from DHCP'
        : addressMode === 'none'
          ? 'No address'
          : 'auto from router';

  const upgradeLegacyServer = () => {
    updateHardware(selectedNode.id, {
      type: 'server_v2',
      details: {
        ...selectedNode.details,
        ports: selectedNode.details?.ports || 4,
        server_profile: selectedNode.details?.server_profile || 'general',
        hypervisor_enabled: true,
        app_host_enabled: true,
        storage_enabled: !!selectedNode.details?.storage,
        routing_enabled: false,
        nat_enabled: false,
        firewall_enabled: false,
        network_zone: selectedNode.details?.network_zone || 'lan',
      },
    });
    toast.success('Legacy server upgraded.');
  };

  const {
    usedCpu,
    usedRamMb: usedRam,
    totalCpu,
    totalRamMb: totalRamMB,
    usedStorageGb,
    totalStorageGb,
    cpuWarning,
    ramWarning,
    storageWarning,
  } = getHostLoad(selectedNode.details, selectedNode.vms, selectedNode.internal_components);
  // A router runs its services on what it has; only compute hosts are sized against their guests.
  const hasWarning = isComputeNode(selectedNode.type) && (cpuWarning || ramWarning || storageWarning);
  const rackChildren = isRack ? hardwareNodes.filter(n => n.parent_id === selectedNode.id) : [];

  return (
    <>
      <HardwareBlueprintCreator
        open={blueprintCreatorOpen}
        onClose={() => setBlueprintCreatorOpen(false)}
        initialNode={selectedNode}
      />
      <Card className="absolute right-8 top-8 z-10 flex max-h-[calc(100vh-6rem)] w-80 flex-col border-l bg-card shadow-none animate-in slide-in-from-right-10 max-md:left-2 max-md:right-2 max-md:top-2 max-md:w-auto max-md:max-h-[calc(100vh-5rem)]">
        <CardHeader className="flex flex-row items-center justify-between py-3 bg-muted/50 border-b shrink-0">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            Node Properties
            <span className="text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded-full uppercase tracking-wider">
              {selectedNode.type}
            </span>
          </CardTitle>
          <div className="flex items-center gap-1">
            {isNetworkNode(selectedNode.type) && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => useBuilderStore.getState().startPath(selectedNode.id)}
                className="size-6 rounded-full hover:bg-primary/10 hover:text-primary"
                title="Path to another device"
                aria-label="Path to another device"
              >
                <Route className="size-4" />
              </Button>
            )}
            {selectedNode.type !== 'rack' && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => useBuilderStore.getState().startBlastRadius(selectedNode.id)}
                className="size-6 rounded-full hover:bg-primary/10 hover:text-primary"
                title="What if this fails?"
                aria-label="What if this fails?"
              >
                <Zap className="size-4" />
              </Button>
            )}
            {isNetworkNode(selectedNode.type) && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => useBuilderStore.getState().startBlastRadius(selectedNode.id)}
                className="size-6 rounded-full hover:bg-primary/10 hover:text-primary"
                title="What if this fails?"
                aria-label="What if this fails?"
              >
                <Zap className="size-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setBlueprintCreatorOpen(true)}
              className="size-6 rounded-full hover:bg-primary/10 hover:text-primary"
              title="Save Blueprint"
            >
              <Save className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleDelete}
              className="size-6 rounded-full hover:bg-destructive/10 hover:text-destructive"
              title="Delete Node"
            >
              <Trash2 className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => selectNode(null)}
              className="size-6 rounded-full hover:bg-muted"
              title="Close"
            >
              <X className="size-4" />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4 overflow-y-auto flex-1">
          {/* Name */}
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={isRack ? 'e.g. Main Rack' : 'e.g. Main Router'}
            />
          </div>

          <DeviceKindField node={selectedNode} />

          <SiteNameField nodeId={selectedNode.id} />

          <IconPicker
            value={selectedNode.details?.icon}
            onChange={icon => {
              const current = useBuilderStore.getState().hardwareNodes.find(node => node.id === selectedNode.id);
              if (!current || current.details?.icon === icon) return;
              const details = { ...current.details };
              if (icon) details.icon = icon;
              else delete details.icon;
              updateHardware(current.id, { details });
            }}
          />

          {isLegacyServer && (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-300">Legacy Server</p>
                  <p className="text-[10px] text-muted-foreground">
                    Keeps old builds stable. Upgrade to unlock server roles.
                  </p>
                </div>
                <Button size="sm" className="h-8 shrink-0" onClick={upgradeLegacyServer}>
                  Upgrade
                </Button>
              </div>
            </div>
          )}

          <NodeAssetField node={selectedNode} />

          <div className="space-y-2 rounded-md border p-3">
            <Label>Tags</Label>
            <div className="flex flex-wrap gap-1.5">
              {tags
                .filter(tag => assignedTagIds.includes(tag.id))
                .map((tag: BuilderTag) => (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => updateNodeTags(assignedTagIds.filter(id => id !== tag.id))}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-white"
                    style={{ backgroundColor: tag.color }}
                    title={`Remove ${tag.name}`}
                  >
                    {tag.name}<X className="size-3" />
                  </button>
                ))}
              {assignedTagIds.length === 0 && (
                <span className="text-xs text-muted-foreground">No tags assigned.</span>
              )}
            </div>
            <select
              aria-label="Add tag to device"
              value={tagToAdd}
              onChange={event => {
                const tagId = event.target.value;
                setTagToAdd('');
                if (tagId && !assignedTagIds.includes(tagId)) {
                  updateNodeTags([...assignedTagIds, tagId]);
                }
              }}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="">Add a tag…</option>
              {tags
                .filter(tag => !assignedTagIds.includes(tag.id))
                .map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
            </select>
            {tags.length === 0 && (
              <span className="text-[10px] text-muted-foreground">Create tags in the Toolbox → Tags tab.</span>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="node-notes">Notes</Label>
            <Textarea
              id="node-notes"
              value={notes}
              onChange={event => {
                notesDirty.current = true;
                setNotes(event.target.value);
              }}
              placeholder="Add notes about this node…"
              rows={3}
              className="resize-y text-xs"
            />
          </div>

          <GamingNodeFields node={selectedNode} />

          {!simpleMode && (
            <>
              <PowerFields node={selectedNode} />

              <PortSettingsEditor node={selectedNode} />

              {MULTI_NIC_TYPES.has(selectedNode.type) && (
                <HostInterfacesSection node={selectedNode} />
              )}
            </>
          )}

          <InternetLineFields node={selectedNode} />

          {/* ── Rack-specific properties ── */}
          {isRack && (
            <div className="space-y-3 border-t pt-3">
              <div className="space-y-2">
                <Label htmlFor="rackSize" className="text-xs text-muted-foreground">
                  Rack Size (U)
                </Label>
                <select
                  id="rackSize"
                  className="w-full h-8 text-xs rounded-md border border-input bg-background px-3 py-1 cursor-pointer"
                  value={selectedNode.details?.rack_size || 24}
                  onChange={e => {
                    const newSize = Number(e.target.value);
                    updateHardware(selectedNode.id, {
                      details: { ...selectedNode.details, rack_size: newSize },
                    });
                  }}
                >
                  <option value={4}>4U - Wall Mount</option>
                  <option value={12}>12U - Small Cabinet</option>
                  <option value={24}>24U - Standard Homelab</option>
                  <option value={42}>42U - Full Height</option>
                  <option value={48}>48U - Extended</option>
                </select>
              </div>

              {/* U Occupancy Bar */}
              {(() => {
                const rackSize = selectedNode.details?.rack_size || 24;
                const usedU = rackChildren.reduce(
                  (sum, n) => sum + (n.details?.rack_units || DEFAULT_DEVICE_U[n.type] || 1),
                  0,
                );
                const pct = Math.min(100, Math.round((usedU / rackSize) * 100));
                const isWarn = pct > 80;
                return (
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="text-xs text-muted-foreground">Occupancy</span>
                      <span
                        className={`text-xs font-mono ${isWarn ? 'text-yellow-500' : 'text-muted-foreground'}`}
                      >
                        {usedU}/{rackSize}U ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${isWarn ? 'bg-yellow-500' : 'bg-violet-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* Child devices list */}
              {(() => {
                if (rackChildren.length === 0)
                  return (
                    <p className="text-xs text-muted-foreground italic py-2">
                      Drop devices into this rack to mount them.
                    </p>
                  );
                return (
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">Mounted Devices</span>
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {rackChildren.map(child => (
                        <button
                          key={child.id}
                          type="button"
                          className="flex items-center justify-between px-2 py-1 rounded text-xs bg-muted/50 hover:bg-muted w-full text-left"
                          onClick={() => selectNode(child.id)}
                        >
                          <span className="truncate">{child.name}</span>
                          <span className="text-muted-foreground font-mono ml-2 shrink-0">
                            {child.details?.rack_units || DEFAULT_DEVICE_U[child.type] || 1}U
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* ── In-rack device fields ── */}
          {isInRack && !isRack && (
            <div className="space-y-3 border rounded-md p-3 bg-violet-500/5">
              <span className="text-xs font-medium flex items-center gap-1.5">
                <svg
                  className="size-3 text-violet-400"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <rect x="2" y="2" width="20" height="20" rx="2" />
                  <line x1="2" y1="8" x2="22" y2="8" />
                </svg>
                Rack Mounted
              </span>
              <div className="space-y-1">
                <Label htmlFor="rackUnits" className="text-xs text-muted-foreground">
                  Device Height (U)
                </Label>
                <Input
                  id="rackUnits"
                  type="number"
                  min={1}
                  max={16}
                  value={
                    selectedNode.details?.rack_units || DEFAULT_DEVICE_U[selectedNode.type] || 1
                  }
                  onChange={e => {
                    const val = Number(e.target.value);
                    if (val >= 1 && val <= 16) {
                      updateHardware(selectedNode.id, {
                        details: { ...selectedNode.details, rack_units: val },
                      });
                    }
                  }}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rackPos" className="text-xs text-muted-foreground">
                  U Position (from top)
                </Label>
                <Input
                  id="rackPos"
                  type="number"
                  min={0}
                  value={selectedNode.details?.rack_position || 0}
                  onChange={e => {
                    const val = Number(e.target.value);
                    if (val >= 0) {
                      updateHardware(selectedNode.id, {
                        details: { ...selectedNode.details, rack_position: val },
                      });
                    }
                  }}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          )}

          {(isNewServer || selectedNode.type === 'firewall' || selectedNode.type === 'vps') && (
            <div className="space-y-3 border rounded-md p-3 bg-muted/20">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Network Roles</span>
                <select
                  className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                  value={networkZone}
                  onChange={e =>
                    setNetworkZone(e.target.value as NonNullable<HardwareSpec['network_zone']>)
                  }
                >
                  <option value="lan">LAN</option>
                  <option value="wan">WAN</option>
                  <option value="dmz">DMZ</option>
                  <option value="cloud">Cloud</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {isNewServer && (
                  <>
                    <label className="node-role-toggle">
                      <input
                        type="checkbox"
                        checked={hypervisorEnabled}
                        onChange={e => setHypervisorEnabled(e.target.checked)}
                      />
                      Hypervisor
                    </label>
                    <label className="node-role-toggle">
                      <input
                        type="checkbox"
                        checked={appHostEnabled}
                        onChange={e => setAppHostEnabled(e.target.checked)}
                      />
                      Apps
                    </label>
                    <label className="node-role-toggle">
                      <input
                        type="checkbox"
                        checked={storageEnabled}
                        onChange={e => setStorageEnabled(e.target.checked)}
                      />
                      Storage
                    </label>
                  </>
                )}
                <label className="node-role-toggle">
                  <input
                    type="checkbox"
                    checked={routingEnabled}
                    onChange={e => setRoutingEnabled(e.target.checked)}
                  />
                  Routing
                </label>
                <label className="node-role-toggle">
                  <input
                    type="checkbox"
                    checked={natEnabled}
                    onChange={e => setNatEnabled(e.target.checked)}
                  />
                  NAT
                </label>
                {selectedNode.type !== 'vps' && (
                  <label className="node-role-toggle">
                    <input
                      type="checkbox"
                      checked={firewallEnabled}
                      onChange={e => setFirewallEnabled(e.target.checked)}
                    />
                    Firewall
                  </label>
                )}
              </div>
              {selectedNode.type === 'vps' && (
                <div className="grid grid-cols-1 gap-2">
                  <Input
                    className="h-8 text-xs"
                    value={publicIP}
                    onChange={e => setPublicIP(e.target.value)}
                    placeholder="Public IP"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      className="h-8 text-xs"
                      value={provider}
                      onChange={e => setProvider(e.target.value)}
                      placeholder="Provider"
                    />
                    <Input
                      className="h-8 text-xs"
                      value={region}
                      onChange={e => setRegion(e.target.value)}
                      placeholder="Region"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Advanced Network Config Collapsible */}
          {/* The Internet node has no address of its own. */}
          {isNetworked && selectedNode.type !== 'internet' && !simpleMode && (
            <div className="border rounded-md px-3 pt-3 bg-muted/20">
              <button
                type="button"
                className="w-full flex items-center justify-between font-medium text-xs cursor-pointer pb-3"
                onClick={() => setNetOpen(o => !o)}
              >
                <span>Advanced Network Settings</span>
                <ChevronDown
                  className={`size-4 transition-transform duration-200 text-muted-foreground ${netOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <div
                className="grid transition-all duration-300 ease-in-out"
                style={{ gridTemplateRows: netOpen ? '1fr' : '0fr' }}
              >
                <div className="overflow-hidden">
                  <div className="pb-3 space-y-4">
                    {/* IP Address */}
                    <div className="space-y-2">
                      {hasAddressMode && (
                        <div className="space-y-1">
                          <Label htmlFor="address-mode">Address mode</Label>
                          <select
                            id="address-mode"
                            value={addressMode}
                            onChange={e => handleAddressModeChange(e.target.value as AddressMode)}
                            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                          >
                            {ADDRESS_MODES.map(mode => (
                              <option key={mode.value} value={mode.value}>
                                {mode.label}
                              </option>
                            ))}
                          </select>
                          <p className="text-[10px] text-muted-foreground">
                            {ADDRESS_MODES.find(mode => mode.value === addressMode)?.hint}
                          </p>
                        </div>
                      )}
                      <div className="flex justify-between items-center">
                        <Label htmlFor="ip">IP Address</Label>
                        <div className="flex items-center gap-1">
                          {errors.ip && (
                            <span className="text-[10px] text-destructive flex items-center">
                              <AlertCircle className="size-3 mr-0.5" />
                              {errors.ip}
                            </span>
                          )}
                          {!isGatewayCapable && addressMode === 'auto' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-5 px-1.5 text-[10px] text-primary"
                              onClick={handleAutoIP}
                            >
                              <Wand2 className="size-3 mr-0.5" /> Auto
                            </Button>
                          )}
                        </div>
                      </div>
                      <Input
                        id="ip"
                        value={ip}
                        onChange={e => setIp(e.target.value)}
                        readOnly={!ipEditable}
                        placeholder={ipPlaceholder}
                        className={
                          errors.ip
                            ? 'border-destructive focus-visible:ring-destructive'
                            : ipEditable
                              ? ''
                              : 'text-muted-foreground'
                        }
                      />
                    </div>

                    {/* MAC Address */}
                    <div className="space-y-2">
                      <div className="flex justify-between items-center">
                        <Label htmlFor="macAddress">MAC Address</Label>
                        {errors.macAddress && (
                          <span className="text-[10px] text-destructive flex items-center">
                            <AlertCircle className="size-3 mr-0.5" />
                            {errors.macAddress}
                          </span>
                        )}
                      </div>
                      <Input
                        id="macAddress"
                        value={macAddress}
                        onChange={e => setMacAddress(e.target.value)}
                        placeholder="AA:BB:CC:DD:EE:FF"
                        className={
                          errors.macAddress
                            ? 'border-destructive focus-visible:ring-destructive'
                            : ''
                        }
                      />
                    </div>

                    {/* Router-specific: Subnet Mask + Gateway */}
                    {isGatewayCapable && (
                      <>
                        <div className="space-y-2">
                          <div className="flex justify-between">
                            <Label htmlFor="mask">Subnet Mask</Label>
                            {errors.mask && (
                              <span className="text-[10px] text-destructive">{errors.mask}</span>
                            )}
                          </div>
                          <Input
                            id="mask"
                            value={mask}
                            onChange={e => setMask(e.target.value)}
                            placeholder="255.255.255.0"
                            className={errors.mask ? 'border-destructive' : ''}
                          />
                        </div>
                        <div className="space-y-2">
                          <div className="flex justify-between">
                            <Label htmlFor="gateway">Gateway</Label>
                            {errors.gateway && (
                              <span className="text-[10px] text-destructive">{errors.gateway}</span>
                            )}
                          </div>
                          <Input
                            id="gateway"
                            value={gateway}
                            onChange={e => setGateway(e.target.value)}
                            placeholder="192.168.1.1"
                            className={errors.gateway ? 'border-destructive' : ''}
                          />
                        </div>
                        {canProvideDHCP && (
                          <>
                            <div className="flex items-center justify-between gap-2 mt-4 pt-4 border-t border-border/50">
                              <Label htmlFor="dhcp_enabled" className="flex flex-col gap-1">
                                <span>DHCP Server Enabled</span>
                                <span className="font-normal text-[10px] text-muted-foreground w-48">
                                  Automatically assign IPs for downstream LAN ports.
                                </span>
                              </Label>
                              <input
                                type="checkbox"
                                id="dhcp_enabled"
                                checked={dhcpEnabled}
                                onChange={e => setDhcpEnabled(e.target.checked)}
                                className="size-4 rounded border-gray-300 text-primary focus:ring-primary"
                              />
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Hardware Specs (Model, CPU, RAM, Storage, Ports) */}
          <div className="space-y-3 pt-2 border-t">
            {nodeHasDynamicPorts(selectedNode.type) && (
              <div className="space-y-1">
                <Label htmlFor="ports" className="text-xs text-muted-foreground">
                  Number of Ports
                </Label>
                <Input
                  id="ports"
                  type="number"
                  min={1}
                  max={maxPortCount(selectedNode.type)}
                  value={ports}
                  onChange={e => setPorts(e.target.value)}
                  onBlur={e => commitPorts(parsePortCount(e.target.value))}
                  onKeyDown={e => {
                    if (e.key === 'Enter') commitPorts(parsePortCount(e.currentTarget.value));
                  }}
                  className="h-8 text-xs"
                  placeholder="e.g. 4, 8, 16, 24"
                />
                {portsHint && (
                  <p className="text-[10px] text-muted-foreground">{portsHint}</p>
                )}
              </div>
            )}
            <div className="space-y-1 relative">
              <Label htmlFor="model" className="text-xs text-muted-foreground">
                Model
              </Label>
              <Input
                id="model"
                value={model}
                onChange={e => {
                  setModel(e.target.value);
                  setModelSearchOpen(true);
                }}
                onFocus={() => setModelSearchOpen(true)}
                onBlur={() => setTimeout(() => setModelSearchOpen(false), 200)}
                className="h-8 text-xs"
                placeholder="e.g. Raspberry Pi 4"
                autoComplete="off"
              />
              {modelSearchOpen && hardwareResponse?.data && (
                <div className="absolute top-full left-0 right-0 z-50 mt-1 max-h-48 overflow-auto rounded-md border bg-popover text-popover-foreground shadow-md outline-none animate-in fade-in zoom-in-95">
                  {filteredHardware.length > 0 ? (
                    <ul className="py-1 text-xs">
                      {filteredHardware.map(item => (
                        <button
                          key={item.id}
                          type="button"
                          className="relative flex w-full cursor-pointer select-none flex-col rounded-sm p-1.5 hover:bg-accent hover:text-accent-foreground outline-none text-left"
                          onClick={() => {
                            const fullName = `${item.brand} ${item.model}`;
                            setModel(fullName);

                            const parsed = parseHardwareSpecString(item.spec);

                            if (parsed.cpu !== undefined) setCpu(String(parsed.cpu));
                            if (parsed.ram !== undefined) {
                              const field = sizeField(parsed.ram);
                              setRam(field.value);
                              setRamUnit(field.unit);
                            }
                            if (parsed.storage !== undefined) {
                              const field = sizeField(parsed.storage);
                              setStorage(field.value);
                              setStorageUnit(field.unit);
                            }
                            if (item.spec.ports !== undefined) {
                              const pCount = parsePortCount(item.spec.ports);
                              if (pCount !== undefined) commitPorts(pCount);
                            }
                            if (parsed.rackUnits !== undefined && selectedNode.parent_id) {
                              const latest = useBuilderStore
                                .getState()
                                .hardwareNodes.find(node => node.id === selectedNode.id);
                              updateHardware(selectedNode.id, {
                                details: { ...latest?.details, rack_units: parsed.rackUnits },
                              });
                            }
                            setModelSearchOpen(false);
                          }}
                        >
                          <span className="font-semibold">
                            {item.brand} {item.model}
                          </span>
                          {item.price_est > 0 && (
                            <span className="opacity-70 text-[9px]">
                              Est. ~{item.price_est}
                              {item.currency}
                            </span>
                          )}
                        </button>
                      ))}
                    </ul>
                  ) : (
                    model.length > 0 &&
                    hardwareResponse.data.length > 0 && (
                      <div className="py-2 px-2 text-xs text-muted-foreground text-center">
                        No catalog matches
                      </div>
                    )
                  )}
                </div>
              )}
            </div>

            {nodeHasCPU(selectedNode.type) && (
              <div className="space-y-1">
                <Label htmlFor="cpu" className="text-xs text-muted-foreground">
                  CPU Cores
                </Label>
                <Input
                  id="cpu"
                  type="number"
                  min="1"
                  step="1"
                  value={cpu}
                  onChange={e => setCpu(e.target.value)}
                  className="h-8 text-xs"
                  placeholder="e.g. 4"
                />
              </div>
            )}

            {nodeHasRAM(selectedNode.type) && (
              <div className="space-y-1">
                <Label htmlFor="ram" className="text-xs text-muted-foreground">
                  {selectedNode.type === 'gpu' ? 'VRAM' : 'RAM'} capacity
                </Label>
                <div className="flex gap-1">
                  <Input
                    id="ram"
                    type="number"
                    min="1"
                    value={ram}
                    onChange={e => setRam(e.target.value)}
                    className="h-8 text-xs flex-1"
                    placeholder="e.g. 16"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 px-2 w-10.5 font-mono text-xs cursor-pointer bg-muted/30 shrink-0"
                    onClick={() => setRamUnit(prev => (prev === 'GB' ? 'TB' : 'GB'))}
                    aria-label="Toggle RAM unit between GB and TB"
                  >
                    {ramUnit}
                  </Button>
                </div>
              </div>
            )}

            {nodeHasStorage(selectedNode.type) && (
              <div className="space-y-1">
                <Label htmlFor="storage" className="text-xs text-muted-foreground">
                  Storage capacity
                </Label>
                <div className="flex gap-1">
                  <Input
                    id="storage"
                    type="number"
                    min="1"
                    value={storage}
                    onChange={e => setStorage(e.target.value)}
                    className="h-8 text-xs flex-1"
                    placeholder="e.g. 512"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 px-2 w-10.5 font-mono text-xs cursor-pointer bg-muted/30 shrink-0"
                    onClick={() => setStorageUnit(prev => (prev === 'GB' ? 'TB' : 'GB'))}
                  >
                    {storageUnit}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Component Manager (GPUs, Disks, etc) */}
          {!isFloorNode(selectedNode.type) && (
            <InternalComponentManager nodeId={selectedNode.id} />
          )}
          {!simpleMode &&
            selectedNode.internal_components?.some(component => component.type === 'disk') && (
            <StoragePoolsSection nodeId={selectedNode.id} />
          )}
          {nodeHasStorage(selectedNode.type) && <HoldsDataField nodeId={selectedNode.id} />}

          {/* VM Manager (servers, PCs, NAS, and the services of a router) */}
          {supportsVMs && (
            <div className="border-t pt-4">
              {hasWarning && (
                <div className="mb-4 p-2.5 bg-destructive/10 border border-destructive/20 rounded-md text-xs text-destructive flex items-start gap-2 animate-in fade-in">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold mb-0.5">Resource Warning</p>
                    <p className="opacity-90 leading-relaxed">
                      This node is over-provisioned.
                      {cpuWarning && ` Used CPU: ${usedCpu}/${totalCpu}.`}
                      {ramWarning &&
                        ` Used RAM: ${Math.round(usedRam / 1024)}GB/${Math.round(totalRamMB / 1024)}GB.`}
                      {storageWarning && ` Used disk: ${usedStorageGb}/${totalStorageGb} GB.`}
                    </p>
                  </div>
                </div>
              )}
              <VMManager nodeId={selectedNode.id} />
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
});
