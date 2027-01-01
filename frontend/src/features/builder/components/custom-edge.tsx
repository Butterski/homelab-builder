import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  getBezierPath,
  getStraightPath,
  useReactFlow,
  useInternalNode,
  useStore,
  type EdgeProps,
  type Node,
  type ReactFlowState,
} from '@xyflow/react';
import { Button } from '../../../components/ui/button';
import { Cable, LockKeyhole, Radio, Settings2, Wifi, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover';
import { Label } from '../../../components/ui/label';
import { CABLE_BADGE_KEY, type CableBadge } from '../lib/cable-badges';
import { Input } from '../../../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { useBuilderStore } from '../store/builder-store';
import { getEdgeParams } from './floating-edge-utils';
import { requiredConnectionType } from '../lib/connection-rules';
import {
  labelTransform,
  outsideEnds,
  rackCableLook,
  rackCablePath,
  rackRouteOf,
  stepCableBusY,
} from '../lib/cable-path';
import { RACK_CABLE_KEY, type RackCable } from '../lib/rack/cables';
import { RackBadgeBody, type BadgePart } from './rack-badge-body';
import { cn } from '../../../lib/utils';
import { useHoveredNode } from '../lib/hovered-node';
import { cableVlan, readPortConfig, type PortNode } from '../lib/port-config';
import { SPEED_COLORS } from '../lib/link-speeds';
import { getSmartEdge, svgDrawSmoothLinePath } from '@tisoap/react-flow-smart-edge';
import type { EdgeParams, HardwareType } from '@/types';

const WIRELESS_STANDARDS = ['Wi-Fi 4', 'Wi-Fi 5', 'Wi-Fi 6', 'Wi-Fi 6E', 'Wi-Fi 7', '4G LTE', '5G'] as const;

const WIRELESS_COLORS: Record<string, string> = {
  'Wi-Fi 4': '#94a3b8',
  'Wi-Fi 5': '#60a5fa',
  'Wi-Fi 6': '#22d3ee',
  'Wi-Fi 6E': '#a78bfa',
  'Wi-Fi 7': '#f472b6',
  '4G LTE': '#f59e0b',
  '5G': '#34d399',
};

/** A cable's buttons stay this long after the pointer left it, so it can reach them. */
const HOVER_LINGER_MS = 160;

/** Above the cables of a rack, which React Flow draws at the z of the devices in it (1000 more while selected). */
const RACK_BADGE_Z = 2000;

const NO_NODES: Node[] = [];
const allNodes = (state: ReactFlowState) => state.nodes;
const noNodes = () => NO_NODES;

const POWER_COLOR = '#ef4444';
const VLAN_MISMATCH_COLOR = '#f59e0b';
const NO_VLAN: { vlans: number[]; color?: string; mismatch: boolean } = { vlans: [], mismatch: false };
const ADDRESS_TYPES: Record<string, true> = { router: true, firewall: true };

/** The address set on a port of a router or firewall, or ''. */
function portAddress(node: PortNode | undefined, handle: string): string {
  if (!node || typeof node.type !== 'string' || !ADDRESS_TYPES[node.type]) return '';
  return readPortConfig(node.details)[handle]?.address ?? '';
}

/** The N of ethN; the uplink counts as 0. */
function portIndex(handle: string): number {
  const n = handle.startsWith('eth') ? Number(handle.slice(3)) : 0;
  return Number.isInteger(n) ? n : 0;
}

function PortAddressLabel({ text, x, y, transform }: { text: string; x: number; y: number; transform: string }) {
  return (
    <EdgeLabelRenderer>
      <div
        style={{
          position: 'absolute',
          transform: `${transform} translate(${x}px,${y}px)`,
          pointerEvents: 'none',
        }}
        className="text-[9px] font-mono px-1 rounded border bg-background"
      >
        {text}
      </div>
    </EdgeLabelRenderer>
  );
}

export function CustomEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style: customStyle,
  markerEnd,
  selected,
  data,
  sourceHandleId,
  targetHandleId,
}: EdgeProps) {
  const { deleteElements } = useReactFlow();
  const updateEdge = useBuilderStore(s => s.updateEdge);
  const edgePreferences = useBuilderStore(s => s.edgePreferences);
  // Routing around devices needs every device; nothing else here does. A cable
  // that read them all was rendered again on every frame of every drag.
  const obstacles = useStore(edgePreferences.routingEngine === 'smart' ? allNodes : noNodes);
  const [isHovered, setIsHovered] = useState(false);
  const [radialOpen, setRadialOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const lingering = useRef<number | undefined>(undefined);
  const hover = () => {
    window.clearTimeout(lingering.current);
    setIsHovered(true);
  };
  const unhover = () => {
    window.clearTimeout(lingering.current);
    lingering.current = window.setTimeout(() => setIsHovered(false), HOVER_LINGER_MS);
  };
  useEffect(() => () => window.clearTimeout(lingering.current), []);

  // Glow when either connected node is selected
  const selectedEnd = useStore(state =>
    state.nodeLookup.get(source)?.selected ? 'source' : state.nodeLookup.get(target)?.selected ? 'target' : null,
  );
  const isNodeSelected = selectedEnd !== null;
  const isHighlighted = selected || isNodeSelected;
  // The provider's line on a cable to the Internet node, the bond on a member of a
  // host's bond: worked out once per graph by the canvas, handed over in the data.
  const badge = data?.[CABLE_BADGE_KEY] as CableBadge | undefined;
  const internetLine = badge?.line;
  // The members of a bond share one badge, on the first of them.
  const bond = badge?.bondShown ? badge.bond : undefined;
  const bondPartner = !!badge?.bond && !badge.bondShown;

  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  // An end on a device in a rack runs inside the rack along its channels and
  // trays (lib/rack/cables.ts); only the part between racks and cards is drawn
  // in the cable's own style. What it needs of its racks comes in its data.
  const racked = data?.[RACK_CABLE_KEY] as RackCable | undefined;
  const rackRoute = rackRouteOf(racked, {
    sourceHandle: sourceHandleId,
    targetHandle: targetHandleId,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourceAt: sourceNode?.internals.positionAbsolute,
    targetAt: targetNode?.internals.positionAbsolute,
  });

  const inRack = !!rackRoute?.inside;
  // Which device the pointer is on, if one: read only for cables inside a rack,
  // so pointing at a card renders its own such cables and no other.
  const pointedEnd = useHoveredNode(state =>
    !inRack ? null : state.id === source ? 'source' : state.id === target ? 'target' : null,
  );
  const endPointedAt = pointedEnd !== null;
  // The end its badge stands at and names: the one that is not pointed at or selected.
  const near = pointedEnd ?? selectedEnd;
  const far = near === 'target' ? 'source' : 'target';
  const farData = (far === 'source' ? sourceNode : targetNode)?.data;
  const farName = inRack && typeof farData?.name === 'string' ? farData.name : undefined;

  let sx = sourceX;
  let sy = sourceY;
  let tx = targetX;
  let ty = targetY;
  let sourcePos = sourcePosition;
  let targetPos = targetPosition;

  // 1. Determine Logical Connection Points
  // Floating avoids exact port handles and goes straight for the closest
  // bounding box wall. A device in a rack keeps its handle; a card in a classic
  // rack floats like any card.
  if (sourceNode && targetNode && edgePreferences.connectionStyle === 'floating') {
    const params = getEdgeParams(sourceNode, targetNode);

    // Always pin strictly on switches/routers as they have specific ETH port numbering
    if (sourceNode.data?.type !== 'switch' && sourceNode.data?.type !== 'router' && !racked?.source) {
      sx = params.sx;
      sy = params.sy;
      sourcePos = params.sourcePos;
    }

    if (targetNode.data?.type !== 'switch' && targetNode.data?.type !== 'router' && !racked?.target) {
      tx = params.tx;
      ty = params.ty;
      targetPos = params.targetPos;
    }
  }
  if (rackRoute && !rackRoute.inside) {
    const ends = outsideEnds(
      rackRoute,
      { x: sx, y: sy, position: sourcePos },
      { x: tx, y: ty, position: targetPos },
    );
    ({ x: sx, y: sy, position: sourcePos } = ends.source);
    ({ x: tx, y: ty, position: targetPos } = ends.target);
  }

  // 2. Determine the SVG line style primitive function
  const getFallbackPathObj = () => {
    let pathGen = getBezierPath;
    if (edgePreferences.lineStyle === 'step') pathGen = getSmoothStepPath;
    if (edgePreferences.lineStyle === 'straight') pathGen = getStraightPath;

    const params: EdgeParams = {
      sourceX: sx,
      sourceY: sy,
      sourcePosition: sourcePos,
      targetX: tx,
      targetY: ty,
      targetPosition: targetPos,
    };
    if (edgePreferences.lineStyle === 'step') {
      params.borderRadius = 15;
      // The sideways run sits just under the port, like a bus bar, instead of
      // halfway down. The layout engine counts on exactly this route.
      params.centerY = stepCableBusY(sy, sourcePos, ty, targetPos);
    }

    const [fallbackPath, flX, flY] = pathGen(params);

    return { svgPathString: fallbackPath, edgeCenterX: flX, edgeCenterY: flY };
  };

  // 3. Smart routing goes around devices; when it is boxed in, or in direct
  // mode, the cable takes the plain path.
  const smartPath =
    edgePreferences.routingEngine === 'smart' && !rackRoute?.inside
      ? getSmartEdge({
          sourceX: sx,
          sourceY: sy,
          sourcePosition: sourcePos,
          targetX: tx,
          targetY: ty,
          targetPosition: targetPos,
          nodes: obstacles,
          options: {
            nodePadding: 20,
            drawEdge: edgePreferences.lineStyle === 'bezier' ? svgDrawSmoothLinePath : undefined,
          },
        })
      : null;
  const outside = rackRoute?.inside
    ? null
    : smartPath && !(smartPath instanceof Error)
      ? smartPath
      : getFallbackPathObj();
  const drawn = rackCablePath(
    rackRoute,
    outside && { path: outside.svgPathString, labelX: outside.edgeCenterX, labelY: outside.edgeCenterY },
    { source: { x: sx, y: sy, position: sourcePos }, target: { x: tx, y: ty, position: targetPos } },
    far,
    racked?.parallel,
  );
  const finalEdgePath = drawn.path;

  const onEdgeClick = (evt: MouseEvent) => {
    evt.stopPropagation();
    deleteElements({ edges: [{ id }] });
  };

  const speed = (data?.speed as string) || '1 GbE';
  const subnet = (data?.subnet as string) || '';
  const connectionType = (data?.connection_type as string) || 'ethernet';
  const wirelessStandard = (data?.wireless_standard as string) || 'Wi-Fi 6';
  const direction = (data?.direction as string) || 'auto';
  const isWireless = connectionType === 'wireless';
  const isVpn = connectionType === 'vpn';
  const isPower = connectionType === 'power';
  // A Wi-Fi client is always wireless and a LAN table always cabled.
  const lockedMedium = requiredConnectionType(
    sourceNode?.data?.type as HardwareType | undefined,
    targetNode?.data?.type as HardwareType | undefined,
  );
  const vlan =
    isWireless || isVpn || isPower
      ? NO_VLAN
      : cableVlan(sourceNode?.data, sourceHandleId, targetNode?.data, targetHandleId);
  const vlanLabel = vlan.mismatch
    ? 'VLAN mismatch'
    : vlan.vlans.length > 0
      ? `VLAN ${vlan.vlans.join(', ')}${vlan.vlans.length > 1 ? ' · trunk' : ''}`
      : '';
  // The address of a router or firewall port, shown where the cable plugs in.
  const sourceAddress = isPower ? '' : portAddress(sourceNode?.data, sourceHandleId || 'eth0');
  const targetAddress = isPower ? '' : portAddress(targetNode?.data, targetHandleId || 'target-0');
  // The buttons of a cable exist while they can be used. Mounted for every
  // cable all the time, they were most of what the canvas had to lay out.
  const showControls = isHovered || !!selected || radialOpen || settingsOpen;
  const look = rackCableLook({
    inRack,
    power: isPower,
    highlighted: isHighlighted,
    pointedAt: endPointedAt,
    sourceHandle: sourceHandleId,
    targetHandle: targetHandleId,
  });
  const showBadge =
    isPower || bondPartner
      ? showControls
      : showControls ||
        (look.badge ?? (!!internetLine || !!bond || isWireless || isVpn || speed !== '1 GbE' || !!subnet || !!vlanLabel));
  const edgeColor = isPower
    ? POWER_COLOR
    : isVpn
      ? '#14b8a6'
      : isWireless
        ? WIRELESS_COLORS[wirelessStandard] || '#22d3ee'
        : vlan.mismatch
          ? VLAN_MISMATCH_COLOR
          : vlan.color || SPEED_COLORS[speed] || '#f97316';

  // What the badge says: its lead, then the parts after it (the far device's
  // name goes between them inside a rack).
  const badgeLeadText = isPower ? 'Power' : isVpn ? 'VPN tunnel' : isWireless ? wirelessStandard : internetLine || speed;
  const badgeLead = isPower ? (
    <span className="font-semibold" style={{ color: edgeColor }}>Power</span>
  ) : isVpn ? (
    <span className="font-semibold inline-flex items-center gap-1" style={{ color: edgeColor }}>
      <LockKeyhole className="size-2.5" /> VPN tunnel
    </span>
  ) : isWireless ? (
    <span className="font-semibold inline-flex items-center gap-1" style={{ color: edgeColor }}>
      <Wifi className="size-2.5" /> {wirelessStandard}
    </span>
  ) : (
    <span className="text-primary font-semibold">{badgeLeadText}</span>
  );
  const badgeTail: BadgePart[] = [
    ...(vlanLabel
      ? [
          {
            key: 'vlan',
            text: `· ${vlanLabel}`,
            className: vlan.mismatch ? 'font-semibold' : 'text-muted-foreground',
            style: vlan.mismatch ? { color: VLAN_MISMATCH_COLOR } : undefined,
          },
        ]
      : []),
    ...(!isPower && bond ? [{ key: 'bond', text: `· ${bond}`, className: 'text-muted-foreground' }] : []),
    ...(!isPower && subnet ? [{ key: 'subnet', text: `(${subnet})`, className: 'text-muted-foreground' }] : []),
    ...(!isPower && direction !== 'auto' ? [{ key: 'direction', text: `[${direction}]`, className: 'text-muted-foreground' }] : []),
  ];
  const badgeStyle =
    isWireless || isVpn
      ? { borderColor: edgeColor, boxShadow: `0 0 10px color-mix(in srgb, ${edgeColor} 32%, transparent)` }
      : undefined;

  const updateEdgeData = (patch: Record<string, string>) => {
    // The badge and the racks are drawn from the graph, not stored with the cable.
    const stored = { ...data };
    delete stored[CABLE_BADGE_KEY];
    delete stored[RACK_CABLE_KEY];
    updateEdge(id, { data: { ...stored, ...patch } });
  };

  const chooseWireless = (standard: string) => {
    updateEdgeData({ connection_type: 'wireless', wireless_standard: standard });
    setRadialOpen(false);
  };

  const chooseVpn = () => {
    updateEdgeData({ connection_type: 'vpn', direction: 'auto' });
    setRadialOpen(false);
  };

  return (
    <g
      onMouseEnter={hover}
      onMouseLeave={unhover}
      className="react-flow__edge-path-selector"
    >
      <path
        d={finalEdgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        pointerEvents="stroke"
        className="cursor-pointer"
        onAuxClick={evt => {
          evt.preventDefault();
          evt.stopPropagation();
          if (!isPower) setRadialOpen(v => !v);
        }}
      />
      {/* The glow of a cable that is selected, or whose device is: a wide,
          faint line under it. A blur filter looked the same and had to be
          worked out again whenever anything near the cable was repainted. */}
      {isHighlighted && (
        <path
          d={finalEdgePath}
          fill="none"
          stroke={edgeColor}
          strokeOpacity={0.2}
          strokeWidth={9}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        />
      )}
      {/* Base tracking line. The wide path above takes the pointer, so React
          Flow's own invisible one is left out of both lines. */}
      <BaseEdge
        id={id}
        path={finalEdgePath}
        interactionWidth={0}
        style={{
          stroke: '#3F3F46',
          strokeWidth: look.muted ? 1 : 2,
          ...(look.muted ? { strokeOpacity: 0.5 } : {}),
        }}
      />
      {/* The coloured dashes. They stand still: moving dashes cannot be handed
          to the compositor, so each cable was painted again sixty times a
          second for as long as the canvas was open (pitfall 41). */}
      <BaseEdge
        id={id}
        path={finalEdgePath}
        markerEnd={markerEnd}
        interactionWidth={0}
        className="react-flow__edge-path"
        style={{
          ...customStyle,
          stroke: edgeColor,
          strokeWidth: isPower
            ? isHighlighted ? 3.5 : look.muted ? 1.25 : 2.5
            : isHighlighted
              ? Math.max(Number(customStyle?.strokeWidth || 2), isWireless || isVpn ? 4.5 : 3.5)
              : isVpn ? 4 : isWireless ? 3.25 : customStyle?.strokeWidth || 2,
          ...(look.muted ? { strokeOpacity: 0.4 } : {}),
          strokeDasharray: isPower ? (look.dashed ? '7 4' : undefined) : isVpn ? '16 8 2 8' : isWireless ? '0.1 12' : '4 8',
          strokeLinecap: isWireless || isVpn ? 'round' : undefined,
        }}
      />
      {sourceAddress && (
        <PortAddressLabel
          text={sourceAddress}
          x={sx}
          y={sy + 10 + (portIndex(sourceHandleId || 'eth0') % 2) * 12}
          transform="translate(-50%, 0)"
        />
      )}
      {targetAddress && (
        <PortAddressLabel
          text={targetAddress}
          x={tx}
          y={ty - 10 - (portIndex(targetHandleId || 'target-0') % 2) * 12}
          transform="translate(-50%, -100%)"
        />
      )}
      {showBadge && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              // Beside a rack the badge reaches away from it, so the rack never covers it.
              transform: labelTransform(drawn),
              pointerEvents: 'all',
              // A badge placed at a rack stays over the rack's cables, which React
              // Flow lifts with the devices in the rack.
              zIndex: (drawn.align ? RACK_BADGE_Z : 0) + (selected || isHovered ? 50 : 10),
            }}
            className="flex flex-col items-center gap-1 nodrag nopan"
            onMouseEnter={hover}
            onMouseLeave={unhover}
            onPointerDown={e => e.stopPropagation()}
          >
            {/* The speed or medium: always on a cable that is not a plain 1 GbE
                one, on any cable while the pointer is on it */}
            {/* Inside a rack the badge is 17 px high, so two stand in one 36 px unit
                (the two halves of a unit, with both faces shown: `endMark`), and at
                most RACK_BADGE_MAX_PX wide, the pitch of the columns parallel cables
                stand their badges in: only the far device's name gives way. */}
            {inRack ? (
              <RackBadgeBody
                className="px-1.5 py-px rounded text-[9px] leading-[13px] font-mono bg-background border"
                style={badgeStyle}
                lead={badgeLead}
                leadText={badgeLeadText}
                leadIcon={isVpn || isWireless}
                name={farName}
                tail={badgeTail}
              />
            ) : (
              <div className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-background border" style={badgeStyle}>
                {badgeLead}
                {badgeTail.map(part => (
                  <span key={part.key} className={cn('ml-1', part.className)} style={part.style}>
                    {part.text}
                  </span>
                ))}
              </div>
            )}

            {radialOpen && (
              <div className="edge-radial-menu nodrag nopan" onMouseDown={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
                <button
                  type="button"
                  className="edge-radial-center"
                  onClick={() => {
                    updateEdgeData({ connection_type: 'ethernet' });
                    setRadialOpen(false);
                  }}
                  title="Cable"
                >
                  <Cable className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="edge-radial-item edge-radial-vpn"
                  style={{
                    transform: 'translate(0px, 88px)',
                    '--wireless-color': '#14b8a6',
                  } as CSSProperties}
                  onClick={chooseVpn}
                  title="Site-to-site VPN"
                >
                  VPN
                </button>
                {WIRELESS_STANDARDS.map((standard, index) => {
                  const angle = (Math.PI * 2 * index) / WIRELESS_STANDARDS.length - Math.PI / 2;
                  return (
                    <button
                      type="button"
                      key={standard}
                      className="edge-radial-item"
                      style={{
                        transform: `translate(${Math.cos(angle) * 58}px, ${Math.sin(angle) * 58}px)`,
                        '--wireless-color': WIRELESS_COLORS[standard],
                      } as CSSProperties}
                      onClick={() => chooseWireless(standard)}
                      title={standard}
                    >
                      {standard.replace('Wi-Fi ', '')}
                    </button>
                  );
                })}
              </div>
            )}

            {showControls && (
              <div className="flex items-center gap-1 pointer-events-auto">
                {!isPower && (
                  <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-6 rounded-full bg-background border transition-all text-muted-foreground hover:text-foreground hover:bg-muted"
                        title="Configure Connection"
                      >
                        <Settings2 className="size-3" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-60 p-3 nodrag nopan"
                      side="top"
                      align="center"
                      onPointerDown={e => e.stopPropagation()}
                      onClick={e => e.stopPropagation()}
                    >
                      <div className="space-y-3">
                        <div className="space-y-1">
                          <h4 className="font-semibold text-xs text-muted-foreground uppercase tracking-wider">
                            Edge Settings
                          </h4>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-xs">Connection Speed</Label>
                          <Select value={speed} onValueChange={val => updateEdgeData({ speed: val })}>
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder="Select speed" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="100 MbE">100 MbE</SelectItem>
                              <SelectItem value="1 GbE">1 GbE</SelectItem>
                              <SelectItem value="2.5 GbE">2.5 GbE</SelectItem>
                              <SelectItem value="10 GbE">10 GbE</SelectItem>
                              <SelectItem value="40 GbE">40 GbE</SelectItem>
                              <SelectItem value="100 GbE">100 GbE</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-xs">Medium</Label>
                          <Select
                            value={connectionType}
                            disabled={!!lockedMedium}
                            onValueChange={val => updateEdgeData({ connection_type: val })}
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder="Select medium" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ethernet">
                                <span className="inline-flex items-center gap-2"><Cable className="size-3" /> Cable</span>
                              </SelectItem>
                              <SelectItem value="wireless">
                                <span className="inline-flex items-center gap-2"><Radio className="size-3" /> Wireless</span>
                              </SelectItem>
                              <SelectItem value="vpn">
                                <span className="inline-flex items-center gap-2"><LockKeyhole className="size-3" /> Site-to-site VPN</span>
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {isWireless && (
                          <div className="space-y-2">
                            <Label className="text-xs">Wireless Type</Label>
                            <Select value={wirelessStandard} onValueChange={val => updateEdgeData({ wireless_standard: val })}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select wireless type" />
                              </SelectTrigger>
                              <SelectContent>
                                {WIRELESS_STANDARDS.map(standard => (
                                  <SelectItem key={standard} value={standard}>{standard}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                        <div className="space-y-2">
                          <Label className="text-xs">NAT Direction</Label>
                          <Select value={direction} onValueChange={val => updateEdgeData({ direction: val })}>
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder="Select direction" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="auto">Auto</SelectItem>
                              <SelectItem value="wan">WAN / Upstream</SelectItem>
                              <SelectItem value="lan">LAN / Downstream</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-xs">Subnet label (optional)</Label>
                          <Input
                            placeholder="e.g. 192.168.2.0/24"
                            className="h-8 text-xs"
                            value={subnet}
                            onChange={e => updateEdgeData({ subnet: e.target.value })}
                          />
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                )}

                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 rounded-full bg-background border hover:bg-destructive hover:text-destructive-foreground active:scale-95 transition-all text-muted-foreground"
                  onClick={onEdgeClick}
                  title="Delete Connection"
                >
                  <X className="size-3" />
                </Button>
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}
