import { useEffect, useRef, useState } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  getBezierPath,
  getStraightPath,
  useInternalNode,
  type EdgeProps,
} from '@xyflow/react';
import { LockKeyhole, Wifi } from 'lucide-react';
import type { EdgeParams } from '../../../types';
import { cn } from '../../../lib/utils';
import { CABLE_BADGE_KEY, type CableBadge } from '../lib/cable-badges';
import {
  labelTransform,
  outsideEnds,
  rackCableLook,
  rackCablePath,
  rackRouteOf,
  stepCableBusY,
} from '../lib/cable-path';
import { cableFacts, cableLook, portAddress } from '../lib/cables/look';
import { useCableMode } from '../lib/cables/mode';
import { useHoveredNode } from '../lib/hovered-node';
import { SPEED_COLORS, WIRELESS_COLORS } from '../lib/link-speeds';
import { cableVlan } from '../lib/port-config';
import { RACK_CABLE_KEY, type RackCable } from '../lib/rack/cables';
import { useBuilderStore } from '../store/builder-store';
import { CableSettings, DeleteCable, MediumWheel } from './cable-controls';
import { strokeOf } from './cable-stroke';
import { getEdgeParams } from './floating-edge-utils';
import { RackBadgeBody, type BadgePart } from './rack-badge-body';

/** A cable's buttons stay this long after the pointer left it, so it can reach them. */
const HOVER_LINGER_MS = 160;

/** Above the cables of a rack, which React Flow draws at the z of the devices in it (1000 more while selected). */
const RACK_BADGE_Z = 2000;

const POWER_COLOR = '#ef4444';
const VLAN_MISMATCH_COLOR = '#f59e0b';
const NO_VLAN: { vlans: number[]; color?: string; mismatch: boolean } = { vlans: [], mismatch: false };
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

/**
 * A cable drawn on its own, from port to port, in the line style of the View
 * menu. Cables that stay inside one rack are always drawn this way.
 */
export function DirectEdge({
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
  const edgePreferences = useBuilderStore(s => s.edgePreferences);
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

  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  // Glow when either connected node is selected
  const selectedEnd = sourceNode?.selected ? 'source' : targetNode?.selected ? 'target' : null;
  const isNodeSelected = selectedEnd !== null;
  const isHighlighted = selected || isNodeSelected;
  // The provider's line on a cable to the Internet node, the bond on a member of a
  // host's bond: worked out once per graph by the canvas, handed over in the data.
  const badge = data?.[CABLE_BADGE_KEY] as CableBadge | undefined;
  const internetLine = badge?.line;
  // The members of a bond share one badge, on the first of them.
  const bond = badge?.bondShown ? badge.bond : undefined;
  const bondPartner = !!badge?.bond && !badge.bondShown;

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

  const outside = rackRoute?.inside ? null : getFallbackPathObj();
  const drawn = rackCablePath(
    rackRoute,
    outside && { path: outside.svgPathString, labelX: outside.edgeCenterX, labelY: outside.edgeCenterY },
    { source: { x: sx, y: sy, position: sourcePos }, target: { x: tx, y: ty, position: targetPos } },
    far,
    racked?.parallel,
  );
  const finalEdgePath = drawn.path;

  const { kind, speed, subnet, standard: wirelessStandard, direction } = cableFacts(data);
  const isWireless = kind === 'wireless';
  const isVpn = kind === 'vpn';
  const isPower = kind === 'power';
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

  // Beside cables in lanes, one inside a rack is drawn the way they are.
  const isDirect = useCableMode() === 'direct';
  const lane = isDirect ? null : cableLook({ data, sourceHandle: sourceHandleId, targetHandle: targetHandleId }, sourceNode?.data, targetNode?.data);
  const lineColor = lane?.color ?? edgeColor;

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
          stroke={lineColor}
          strokeOpacity={0.2}
          strokeWidth={9}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        />
      )}
      {/* Base tracking line. The wide path above takes the pointer, so React
          Flow's own invisible one is left out of both lines. */}
      {isDirect && (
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
      )}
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
          ...(lane && strokeOf(lane, isHighlighted ? 1.25 : 0)),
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

            {radialOpen && <MediumWheel id={id} data={data} onDone={() => setRadialOpen(false)} />}

            {showControls && (
              <div className="flex items-center gap-1 pointer-events-auto">
                {!isPower && (
                  <CableSettings id={id} source={source} target={target} data={data} open={settingsOpen} onOpenChange={setSettingsOpen} />
                )}
                <DeleteCable id={id} />
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}
