import { memo, useEffect, type CSSProperties } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { HardwareComponent, HardwareSpec, HardwareType, VirtualMachine } from '../../../types';
import { isComputeNode } from '../../../lib/hardware-config';
import { cn } from '../../../lib/utils';
import { plural } from '../../../lib/format';
import { BrandIcon } from '../../icons/components/brand-icon';
import { deviceCategoryOf } from '../lib/device-categories';
import { getHostLoad } from '../lib/resource-usage';
import { defaultRole, readPortConfig, readVlans } from '../lib/port-config';
import { componentQuantity } from '../lib/storage';
import { useBatchedNodeInternals } from '../lib/node-internals';
import {
  PANEL_EAR_PX,
  mountOf,
  panelHandles,
  stripRect,
  unitsRect,
  type HandleSide,
  type PanelHandle,
  type RackWidth,
} from '../lib/rack/geometry';
import { FALLBACK_CONFIG, POWER_COLOR, ROLE_COLORS, TYPE_CONFIG } from './device-look';

// A device mounted in a rack, drawn as its front panel: exactly the size of its
// units (mountRect), with rack ears in its type's colour, its inputs on the
// ears and its outputs along the bottom edge (panelHandles). A PDU mounted at
// the side is a vertical strip in its channel.

export type RackPanelData = {
  label: string;
  type: HardwareType;
  ip?: string;
  vms?: VirtualMachine[];
  internal_components?: HardwareComponent[];
  details?: HardwareSpec;
  /** Set by the canvas: simple mode draws no power handles. */
  simpleMode?: boolean;
  /** Set by the canvas (rackCanvas): the width of the rack the device is in. */
  rackWidth?: RackWidth;
  /** Set by the canvas: it takes the same units as something else. */
  clash?: boolean;
  /** Set by the canvas (cabledHandles): its handles with a cable, joined by commas. */
  cabled?: string;
  /** Set by the canvas: its worst validation issue. */
  issue?: 'error' | 'warning';
};

const SIDES: Record<HandleSide, Position> = {
  top: Position.Top,
  bottom: Position.Bottom,
  left: Position.Left,
  right: Position.Right,
};

/** A drive bay drawn on a 2U+ server or NAS, one per disk, as many as fit. */
const BAY_WIDTH_PX = 18;
const BAY_GAP_PX = 3;
/** Below this width a panel gives all its room to the name: no icon, no address. */
const TIGHT_PANEL_PX = 90;
/** About how much of a strip a letter of its name takes, written along it at 7px. */
const STRIP_LETTER_PX = 4.5;
/** The text of a 1U panel keeps above its row of ports. */
const ONE_UNIT_TEXT_PX = 17;
/** The status light and what is right of it. */
const LIGHT_ROOM_PX = 22;

/** The light of a device, as its card decides it: danger, warning or ok. */
function statusOf(data: RackPanelData): 'ok' | 'warn' | 'danger' {
  const load = getHostLoad(data.details, isComputeNode(data.type) ? data.vms : [], data.internal_components);
  const usage = Math.max(
    load.totalCpu > 0 ? load.usedCpu / load.totalCpu : 0,
    load.totalRamMb > 0 ? load.usedRamMb / load.totalRamMb : 0,
  );
  const overLimit = load.cpuWarning || load.ramWarning || load.storageWarning;
  if (usage >= 1 || overLimit || data.issue === 'error') return 'danger';
  if (usage >= 0.8 || data.issue === 'warning') return 'warn';
  return 'ok';
}

/** The colour a cabled port is lit in: its VLAN on a switch, its role on a router or firewall. */
function portColors(type: HardwareType, details: HardwareSpec | undefined): (handle: string) => string | undefined {
  if (type !== 'router' && type !== 'firewall' && type !== 'switch') return () => undefined;
  const config = readPortConfig(details);
  if (type === 'switch') {
    const vlans = new Map(readVlans(details).map(vlan => [vlan.id, vlan.color]));
    return handle => {
      const vlan = config[handle]?.untagged_vlan;
      return vlan === undefined ? undefined : vlans.get(vlan);
    };
  }
  return handle => (config[handle] ? ROLE_COLORS[config[handle].role ?? defaultRole(handle)] : undefined);
}

function handleTitle(handle: PanelHandle): string {
  if (handle.kind === 'power-in') return `PSU ${Number(handle.id.split('-').pop()) + 1}`;
  if (handle.kind === 'power-out') return `Socket ${Number(handle.id.split('-').pop()) + 1}`;
  if (handle.id === 'target-0') return 'Uplink';
  if (handle.id === 'bmc') return 'BMC (management)';
  return handle.id;
}

function PanelHandles({ handles, lit }: { handles: PanelHandle[]; lit: ReadonlySet<string> }) {
  return handles.map(handle => (
    <Handle
      key={handle.id}
      id={handle.id}
      type={handle.kind === 'network-out' || handle.kind === 'power-out' ? 'source' : 'target'}
      position={SIDES[handle.side]}
      title={handleTitle(handle)}
      className={cn(
        'rack-panel-handle',
        handle.kind.startsWith('power') && 'rack-panel-handle-power',
        lit.has(handle.id) && 'is-cabled',
      )}
      style={{ left: handle.x, top: handle.y }}
    />
  ));
}

const RackPanel = memo(
  function RackPanel({ id, data, selected }: NodeProps) {
    const panel = data as unknown as RackPanelData;
    const details = panel.details;
    const mount = mountOf(panel.type, details);
    const rackWidth = panel.rackWidth ?? 19;
    const rect = mount.side
      ? stripRect({ width: rackWidth }, ['front'], { slot: 0, units: mount.units, face: 'front', side: mount.side })
      : unitsRect({ width: rackWidth }, ['front'], { slot: 0, units: mount.units, face: 'front', half: mount.half });
    const size = { width: rect.width, height: rect.height };
    const handles = panelHandles(panel.type, details, mount, size, { simpleMode: panel.simpleMode });
    const handleKey = handles.map(handle => `${handle.id}@${handle.x},${handle.y}`).join();
    const lit = new Set(panel.cabled ? panel.cabled.split(',') : []);
    const cfg = TYPE_CONFIG[panel.type] ?? FALLBACK_CONFIG;
    const Icon = panel.type === 'device' ? deviceCategoryOf(details).icon : cfg.icon;
    const status = statusOf(panel);
    const style = {
      width: size.width,
      height: size.height,
      '--node-accent': cfg.color,
    } as CSSProperties;

    // Handles moved (another height, width or rack): React Flow measures them again.
    const updateNodeInternals = useBatchedNodeInternals();
    useEffect(() => {
      updateNodeInternals(id);
    }, [id, handleKey, updateNodeInternals]);

    const frame = cn(
      selected && 'is-selected',
      panel.clash || panel.issue === 'error' || status === 'danger'
        ? 'rack-panel-danger'
        : panel.issue === 'warning' || status === 'warn'
          ? 'rack-panel-warning'
          : '',
    );

    if (mount.side) {
      const sockets = handles.filter(handle => handle.kind === 'power-out');
      // The name runs down from the top end when it fits above the first socket.
      const room = (sockets[0]?.y ?? size.height) - 8;
      const named = panel.label.length * STRIP_LETTER_PX <= room;
      return (
        <div
          className={cn('rack-strip', `is-${mount.side}`, frame)}
          style={style}
          title={panel.label}
          aria-label={panel.label}
        >
          {named && <span className="rack-strip-name">{panel.label}</span>}
          {sockets.map(socket => (
            <span
              key={socket.id}
              className={cn('rack-strip-socket', lit.has(socket.id) && 'is-cabled')}
              style={{ top: socket.y - 2.5 }}
            />
          ))}
          <PanelHandles handles={handles} lit={lit} />
        </div>
      );
    }

    const rows = mount.units;
    const half = mount.half !== null;
    const narrow = half || rackWidth === 10;
    const tight = size.width < TIGHT_PANEL_PX;
    const outputs = handles.filter(handle => handle.kind === 'network-out' || handle.kind === 'power-out');
    const pitch = outputs.length > 1 ? outputs[1].x - outputs[0].x : size.width;
    const portSize = Math.max(3, Math.min(rows === 1 ? 5 : 7, Math.floor(pitch) - 2));
    const colorOf = portColors(panel.type, details);
    const vms = panel.vms ?? [];
    const powerLoad = details?.power_load;
    const runtime = panel.type === 'ups' ? powerLoad?.runtime_min : null;
    const poeBudget = Number(details?.poe_budget_w) || 0;
    const poeLoad = poeBudget > 0 ? details?.poe_load : undefined;
    const disks = (panel.internal_components ?? [])
      .filter(component => component.type === 'disk')
      .reduce((sum, component) => sum + componentQuantity(component.details), 0);
    const showBays = rows >= 2 && !half && (panel.type === 'nas' || panel.type === 'server' || panel.type === 'server_v2');
    const bayRoom = size.width / 2 - LIGHT_ROOM_PX;
    const bays = showBays ? Math.min(disks, Math.floor((bayRoom + BAY_GAP_PX) / (BAY_WIDTH_PX + BAY_GAP_PX))) : 0;
    const loadShare =
      panel.type === 'ups' && powerLoad?.capacity_w ? Math.min(1, powerLoad.load_w / powerLoad.capacity_w) : null;

    const chips: string[] = [];
    if (!narrow || rows >= 2) {
      if (vms.length > 0) chips.push(plural(vms.length, 'guest'));
      if (runtime != null) chips.push(`~${runtime} min`);
      if (poeBudget > 0) chips.push(`PoE ${poeLoad ? poeLoad.load_w : '—'}/${poeBudget} W`);
    }
    const address = !half && !tight && panel.ip ? panel.ip : '';

    return (
      <div
        className={cn('rack-panel', narrow && 'is-narrow', tight && 'is-tight', frame)}
        style={style}
        title={[panel.label, address].filter(Boolean).join(' · ')}
      >
        <span className="rack-panel-ear rack-panel-ear-left" style={{ width: PANEL_EAR_PX }} />
        <span className="rack-panel-ear rack-panel-ear-right" style={{ width: PANEL_EAR_PX }} />
        <div className={cn('rack-panel-text', rows >= 2 && 'is-stacked')} style={{ height: rows >= 2 ? undefined : ONE_UNIT_TEXT_PX }}>
          {!tight && (
            <BrandIcon
              icon={details?.icon}
              className="rack-panel-icon"
              fallback={<Icon className="rack-panel-icon" style={{ color: cfg.color }} />}
            />
          )}
          {rows >= 2 ? (
            <span className="rack-panel-lines">
              <span className="rack-panel-name">{panel.label}</span>
              {(address || chips.length > 0) && !half && (
                <span className="rack-panel-meta">
                  {address && <span className="rack-panel-address">{address}</span>}
                  {chips.map(chip => (
                    <span key={chip} className="rack-panel-chip">
                      {chip}
                    </span>
                  ))}
                </span>
              )}
            </span>
          ) : (
            <>
              <span className="rack-panel-name">{panel.label}</span>
              {!narrow && address && <span className="rack-panel-address">{address}</span>}
              {chips.map(chip => (
                <span key={chip} className="rack-panel-chip">
                  {chip}
                </span>
              ))}
            </>
          )}
        </div>
        {bays > 0 && (
          <span className="rack-panel-bays" style={{ right: LIGHT_ROOM_PX, width: bays * (BAY_WIDTH_PX + BAY_GAP_PX) - BAY_GAP_PX }} />
        )}
        {loadShare !== null && (
          <span className="rack-panel-load" title={`${powerLoad?.load_w} of ${powerLoad?.capacity_w} W`}>
            <span style={{ width: `${Math.round(loadShare * 100)}%` }} />
          </span>
        )}
        <span className={cn('rack-panel-light', `is-${status}`)} style={{ right: PANEL_EAR_PX + 5 }} />
        {!half &&
          outputs.map(output => {
            const on = lit.has(output.id);
            const color = output.kind === 'power-out' ? POWER_COLOR : colorOf(output.id);
            return (
              <span
                key={output.id}
                className={cn('rack-panel-port', output.kind === 'power-out' && 'is-socket', on && 'is-cabled')}
                style={{
                  left: output.x - portSize / 2,
                  width: portSize,
                  height: output.kind === 'power-out' ? portSize + 1 : portSize - 1,
                  ...(on && color ? ({ '--port-color': color } as CSSProperties) : {}),
                }}
              />
            );
          })}
        <PanelHandles handles={handles} lit={lit} />
      </div>
    );
  },
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);

export { RackPanel };
