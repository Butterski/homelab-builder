import { memo, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import type { HardwareComponent, HardwareSpec, HardwareType, VirtualMachine } from '../../../types';
import { cn } from '../../../lib/utils';
import { plural } from '../../../lib/format';
import { BrandIcon } from '../../icons/components/brand-icon';
import { deviceCategoryOf } from '../lib/device-categories';
import { componentQuantity } from '../lib/storage';
import {
  PANEL_EAR_PX,
  RACK_BODY_TOP,
  RACK_DUCT_PX,
  RACK_HEADER_PX,
  RACK_ITEM_KINDS,
  RACK_RAIL_PX,
  RACK_TRAY_PX,
  RACK_UNIT_PX,
  RACK_EQUIPMENT_PX,
  elevationWidth,
  equipmentLeft,
  faceLeft,
  stripRect,
  unitNumber,
  unitsRect,
  type PanelHandle,
  type RackFace,
  type RackItem,
  type RackSpec,
} from '../lib/rack/geometry';
import type { RackDrop } from '../lib/rack/drop';
import type { DepthShadow } from '../lib/rack/view';
import { FALLBACK_CONFIG, POWER_COLOR, TYPE_CONFIG } from './device-look';
import {
  FIGURE_SEPARATOR,
  panelHandleTitle,
  portColorsOf,
  type PanelGeometry,
  type PanelStatus,
  type RackFigure,
} from './rack-art-data';

// The pictures of a rack, free of React Flow and of the store, so the rack card
// on the canvas (RackNode, RackPanel) and the rack view beside it draw exactly
// the same thing. What they show is worked out in rack-art-data.ts (header
// figures, a face's size and handles, its light).
//
// Coordinates are those of the rack card (lib/rack/geometry.ts): the origin is
// its top-left corner, header included; RACK_BODY_TOP is the top of the first
// unit row. Every piece that belongs to the rack (elevations, face names, depth
// shadows, accessories, the drop preview) places itself absolutely in that
// space, so it goes into one relatively positioned box of rackBox(spec, faces).
// A device's face (DeviceFace) is drawn at its own origin, at the size of
// panelGeometry(...).size; the caller places it at mountRect(spec, faces, mount).
//
// Nothing here animates (AGENTS.md pitfall 41).

// ─── The rack ───────────────────────────────────────────────────────────────

const FACE_NAMES: Record<RackFace, string> = { front: 'Front', rear: 'Rear' };

export function RackIcon({ className = 'rack-card-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="2" width="18" height="20" rx="2" />
      <path d="M3 8h18M3 14h18M7 5h.01M7 11h.01M7 17h.01" />
    </svg>
  );
}

/** One face: side channels, both rails with holes and unit numbers, and the hairlines of its unit rows. */
export const RackElevation = memo(function RackElevation({
  spec,
  faces,
  face,
}: {
  spec: RackSpec;
  faces: readonly RackFace[];
  face: RackFace;
}) {
  const height = spec.size * RACK_UNIT_PX;
  const equipment = RACK_EQUIPMENT_PX[spec.width];
  const numbers = [];
  for (let slot = 0; slot < spec.size; slot++) {
    numbers.push(
      <span key={slot} className="rack-card-unit" style={{ top: slot * RACK_UNIT_PX }}>
        {unitNumber(spec, slot)}
      </span>,
    );
  }
  return (
    <div
      className="rack-card-face"
      data-face={face}
      style={{ left: faceLeft(spec, faces, face), top: RACK_BODY_TOP, width: elevationWidth(spec.width), height }}
    >
      <span className="rack-card-duct" style={{ left: 0, width: RACK_DUCT_PX }} />
      <span className="rack-card-rail rack-card-rail-left" style={{ left: RACK_DUCT_PX, width: RACK_RAIL_PX }}>
        {numbers}
      </span>
      <span className="rack-card-rows" style={{ left: RACK_DUCT_PX + RACK_RAIL_PX, width: equipment }} />
      <span className="rack-card-rail rack-card-rail-right" style={{ left: RACK_DUCT_PX + RACK_RAIL_PX + equipment, width: RACK_RAIL_PX }}>
        {numbers}
      </span>
      <span className="rack-card-duct" style={{ right: 0, width: RACK_DUCT_PX }} />
    </div>
  );
});

/** A full-depth device seen from the other face: hatched, with its name, not a thing to click. */
export function DepthShadowArt({ spec, faces, shadow }: { spec: RackSpec; faces: readonly RackFace[]; shadow: DepthShadow }) {
  const rect = unitsRect(spec, faces, shadow);
  return (
    <span
      className="rack-shadow"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      title={`${shadow.name} fills the depth of the rack`}
    >
      <span className="rack-item-label">{shadow.name}</span>
    </span>
  );
}

/**
 * Everything of a rack that is only looked at: the face names in the tray
 * (when the rear is drawn), each face's elevation, and the depth shadows.
 * Accessories (RackItemPlate), panels (DeviceFace) and the drop preview
 * (RackDropArt) go over it.
 */
export function RackBackdrop({
  spec,
  faces,
  shadows = [],
}: {
  spec: RackSpec;
  faces: readonly RackFace[];
  shadows?: readonly DepthShadow[];
}) {
  return (
    <>
      {faces.length > 1 &&
        faces.map(face => (
          <span
            key={`name-${face}`}
            className="rack-card-face-name"
            // At the top of the tray: cables run along its lower part.
            style={{ left: equipmentLeft(spec, faces, face), top: RACK_HEADER_PX + 2 }}
          >
            {FACE_NAMES[face]}
          </span>
        ))}
      {faces.map(face => (
        <RackElevation key={face} spec={spec} faces={faces} face={face} />
      ))}
      {shadows.map(shadow => (
        <DepthShadowArt key={`shadow-${shadow.id}`} spec={spec} faces={faces} shadow={shadow} />
      ))}
    </>
  );
}

/** The figures line of a rack's header (rackFigures), the full line on hover when something was left out. */
export function RackFigures({ figures, all }: { figures: RackFigure[]; all?: RackFigure[] }) {
  const title = all && all.length > figures.length ? all.map(figure => figure.text).join(FIGURE_SEPARATOR) : undefined;
  return (
    <div className="rack-card-figures" title={title}>
      {figures.map((figure, i) => (
        <span key={figure.key} data-figure={figure.key} className={cn(figure.warn && 'is-warn')}>
          {i > 0 && FIGURE_SEPARATOR}
          {figure.text}
        </span>
      ))}
    </div>
  );
}

// ─── Accessories ────────────────────────────────────────────────────────────

/** A keystone: 7 px wide, 10 px apart when there is room. */
const KEYSTONE_PITCH_PX = 10;
const KEYSTONE_MIN_PITCH_PX = 6;
/** About how much of a 12 px label one character takes. */
const LABEL_CHAR_PX = 6.6;

/**
 * A patch panel: its label, then its keystones in as few rows as leave the
 * label whole (at most two rows per unit), 10 px apart, closer when they must
 * be; the label keeps what it needs up to 35% of the plate.
 */
function PatchPanelArt({ item, width }: { item: RackItem; width: number }) {
  const inner = width - 2 * 12 - 10;
  const wanted = item.label.length * LABEL_CHAR_PX;
  const perRowMax = Math.floor((inner - wanted) / KEYSTONE_PITCH_PX);
  const rows = Math.min(2 * item.units, perRowMax >= 1 ? Math.ceil(item.ports / perRowMax) : 2 * item.units);
  const perRow = Math.ceil(item.ports / rows);
  const keystoneRoom = inner - Math.min(wanted, inner * 0.35);
  const pitch = Math.max(KEYSTONE_MIN_PITCH_PX, Math.min(KEYSTONE_PITCH_PX, keystoneRoom / perRow));
  return (
    <>
      <span className="rack-item-label" style={{ maxWidth: Math.max(0, inner - perRow * pitch) }}>
        {item.label}
      </span>
      <span className="rack-item-keystones" style={{ '--keystone-pitch': `${pitch}px` } as CSSProperties}>
        {Array.from({ length: rows }, (_, row) => (
          <span
            key={row}
            className="rack-item-keystone-row"
            style={{ width: `calc(var(--keystone-pitch) * ${Math.min(perRow, item.ports - perRow * row)})` }}
          />
        ))}
      </span>
    </>
  );
}

/** What an accessory looks like inside its plate, `width` px wide. */
export function AccessoryArt({ item, width }: { item: RackItem; width: number }) {
  const custom = item.label !== RACK_ITEM_KINDS[item.kind].label;
  switch (item.kind) {
    case 'patch_panel':
      return <PatchPanelArt item={item} width={width} />;
    case 'blank':
      return (
        <>
          {/* Two rows of slots per unit less one, 12 px apart. */}
          <span className="rack-item-vents" style={{ height: (2 * item.units - 1) * 12 - 7 }} />
          {custom && <span className="rack-item-label rack-item-label-over">{item.label}</span>}
        </>
      );
    case 'shelf':
      return (
        <>
          <span className="rack-item-label">{item.label}</span>
          <span className="rack-item-ledge" />
        </>
      );
    case 'cable_manager':
      return (
        <>
          <span className="rack-item-rings" />
          {custom && <span className="rack-item-label rack-item-label-over">{item.label}</span>}
        </>
      );
    case 'brush':
      return (
        <>
          <span className="rack-item-bristles" />
          {custom && <span className="rack-item-label rack-item-label-over">{item.label}</span>}
        </>
      );
  }
}

/**
 * An accessory on its units: a neutral plate with its art, its label as the
 * accessible name. Extra attributes (pointer handlers, tabIndex, aria-label)
 * go on the plate.
 */
export function RackItemPlate({
  spec,
  faces,
  item,
  picked = false,
  clashing = false,
  className,
  style,
  ...rest
}: {
  spec: RackSpec;
  faces: readonly RackFace[];
  item: RackItem;
  picked?: boolean;
  clashing?: boolean;
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  const rect = unitsRect(spec, faces, item);
  return (
    <div
      role="button"
      aria-label={item.label}
      title={item.label}
      data-kind={item.kind}
      {...rest}
      className={cn('rack-item', `rack-item-${item.kind}`, picked && 'is-picked', clashing && 'is-clashing', className)}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, ...style }}
    >
      <AccessoryArt item={item} width={rect.width} />
    </div>
  );
}

// ─── Drop preview ───────────────────────────────────────────────────────────

/** Where something dragged over the rack would go, outlined on its units; red, with the reason in the tray, when nothing fits. */
export function RackDropArt({ spec, faces, drop }: { spec: RackSpec; faces: readonly RackFace[]; drop: RackDrop }) {
  const rect = drop.side
    ? stripRect(spec, faces, { slot: drop.slot, units: drop.units, face: drop.face, side: drop.side })
    : unitsRect(spec, faces, drop);
  return (
    <>
      {!drop.fits && (
        // Under a panel the preview is hidden: the tray says it too.
        <span
          className="rack-card-refusal"
          style={{
            left: equipmentLeft(spec, faces, drop.face),
            width: RACK_EQUIPMENT_PX[spec.width],
            top: RACK_HEADER_PX,
            height: RACK_TRAY_PX,
          }}
        >
          {drop.label}
        </span>
      )}
      <span
        className={cn('rack-drop', drop.side && `is-strip is-strip-${drop.side}`, !drop.fits && 'is-refused')}
        style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        role="status"
      >
        <span className="rack-drop-label">{drop.label}</span>
      </span>
    </>
  );
}

// ─── A mounted device ───────────────────────────────────────────────────────

/** A drive bay drawn on a 2U+ server or NAS, one per disk, as many as fit. */
const BAY_WIDTH_PX = 22;
const BAY_GAP_PX = 4;
/** Below this width a panel gives all its room to the name: no icon, no address, the light on its inner ear. */
const TIGHT_PANEL_PX = 120;
/** About how much of a strip a letter of its name takes, written along it at 9 px. */
const STRIP_LETTER_PX = 5.6;
/** The text of a 1U panel keeps above its row of ports. */
const ONE_UNIT_TEXT_PX = 21;
/** The status light and what is right of it. */
const LIGHT_ROOM_PX = 26;
/** About how much of a name at 13 px one character takes (semibold). */
const NAME_CHAR_PX = 7.4;
/** What a panel's text leaves free at its sides (index.css, .rack-panel-text): to a tight panel's ears, else to the light. */
const TIGHT_TEXT_INSETS_PX = 32;
const TEXT_INSETS_PX = 18 + 32;
/** The icon before the name and the gap after it. */
const ICON_ROOM_PX = 22;

export interface DeviceFaceProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  type: HardwareType;
  label: string;
  ip?: string;
  details?: HardwareSpec;
  vms?: VirtualMachine[];
  components?: HardwareComponent[];
  geometry: PanelGeometry;
  status: PanelStatus;
  /** It takes the same units as something else. */
  clash?: boolean;
  /** Its handles with a cable: those ports and inlets are lit. */
  cabled?: ReadonlySet<string>;
  selected?: boolean;
  /** Drawn last, over the face: the canvas puts its React Flow handles here. */
  children?: ReactNode;
}

const NOTHING_CABLED: ReadonlySet<string> = new Set();

/** The frame of a face: red for a clash or danger, orange for a warning. */
const frameOf = (status: PanelStatus, clash: boolean | undefined, selected: boolean | undefined) =>
  cn(
    selected && 'is-selected',
    clash || status === 'danger' ? 'rack-panel-danger' : status === 'warn' ? 'rack-panel-warning' : '',
  );

/** The inputs of a panel drawn on its ears: a jack for the network, an inlet for power. */
function EarInputs({ handles, size, cabled }: { handles: PanelHandle[]; size: PanelGeometry['size']; cabled: ReadonlySet<string> }) {
  const inputs = handles.filter(handle => handle.kind === 'network-in' || handle.kind === 'power-in');
  return inputs.map((input, i) => {
    const next = inputs[i + 1];
    const gap = next && next.side === input.side ? next.y - input.y : size.height;
    const tall = Math.max(4, Math.min(input.kind === 'power-in' ? 9 : 8, Math.floor(gap) - 2));
    return (
      <span
        key={input.id}
        className={cn('rack-panel-inlet', input.kind === 'power-in' && 'is-power', cabled.has(input.id) && 'is-cabled')}
        style={{
          left: input.side === 'left' ? PANEL_EAR_PX / 2 - 5 : size.width - PANEL_EAR_PX / 2 - 5,
          top: input.y - tall / 2,
          height: tall,
        }}
        title={panelHandleTitle(input)}
      />
    );
  });
}

/** A vertical strip (a 0U PDU) in its side channel: powered at the top, sockets facing the equipment. */
export function StripFace({
  label,
  geometry,
  status,
  clash,
  cabled = NOTHING_CABLED,
  selected,
  className,
  style,
  children,
  ...rest
}: Omit<DeviceFaceProps, 'type'> & { type?: HardwareType }) {
  const { mount, size, handles } = geometry;
  const sockets = handles.filter(handle => handle.kind === 'power-out');
  // The name runs down from the top end when it fits above the first socket.
  const room = (sockets[0]?.y ?? size.height) - 10;
  const named = label.length * STRIP_LETTER_PX <= room;
  const socketTall = Math.max(4, Math.min(9, Math.floor(sockets.length > 1 ? sockets[1].y - sockets[0].y : size.height) - 3));
  return (
    <div
      title={label}
      aria-label={label}
      {...rest}
      className={cn('rack-strip', `is-${mount.side}`, frameOf(status, clash, selected), className)}
      style={{ width: size.width, height: size.height, ...style }}
    >
      {named && <span className="rack-strip-name">{label}</span>}
      {sockets.map(socket => (
        <span
          key={socket.id}
          className={cn('rack-strip-socket', cabled.has(socket.id) && 'is-cabled')}
          style={{ top: socket.y - socketTall / 2, height: socketTall }}
          title={panelHandleTitle(socket)}
        />
      ))}
      {children}
    </div>
  );
}

/** The front panel of a device in a rack, exactly the size of its units, without anything of React Flow. */
export function PanelFace({
  type,
  label,
  ip,
  details,
  vms = [],
  components = [],
  geometry,
  status,
  clash,
  cabled = NOTHING_CABLED,
  selected,
  className,
  style,
  children,
  ...rest
}: DeviceFaceProps) {
  const { mount, size, handles, rackWidth } = geometry;
  const cfg = TYPE_CONFIG[type] ?? FALLBACK_CONFIG;
  const Icon = type === 'device' ? deviceCategoryOf(details).icon : cfg.icon;
  const rows = mount.units;
  const half = mount.half !== null;
  const narrow = half || rackWidth === 10;
  const tight = size.width < TIGHT_PANEL_PX;
  const outputs = handles.filter(handle => handle.kind === 'network-out' || handle.kind === 'power-out');
  const pitch = outputs.length > 1 ? outputs[1].x - outputs[0].x : size.width;
  const portWidth = Math.max(3, Math.min(rows === 1 ? 10 : 12, Math.floor(pitch) - 3));
  const portHeight = Math.min(rows === 1 ? 8 : 9, portWidth);
  const colorOf = portColorsOf(type, details);
  const powerLoad = details?.power_load;
  const runtime = type === 'ups' ? powerLoad?.runtime_min : null;
  const poeBudget = Number(details?.poe_budget_w) || 0;
  const poeLoad = poeBudget > 0 ? details?.poe_load : undefined;
  const disks = components
    .filter(component => component.type === 'disk')
    .reduce((sum, component) => sum + componentQuantity(component.details), 0);
  const showBays = rows >= 2 && !half && (type === 'nas' || type === 'server' || type === 'server_v2');
  const bayRoom = size.width / 2 - LIGHT_ROOM_PX;
  const bays = showBays ? Math.min(disks, Math.floor((bayRoom + BAY_GAP_PX) / (BAY_WIDTH_PX + BAY_GAP_PX))) : 0;
  const loadShare = type === 'ups' && powerLoad?.capacity_w ? Math.min(1, powerLoad.load_w / powerLoad.capacity_w) : null;
  // A narrow panel takes the name at 13 px when it fits on one line, else smaller on two.
  const nameRoom = tight ? size.width - TIGHT_TEXT_INSETS_PX : size.width - TEXT_INSETS_PX - ICON_ROOM_PX;
  const longName = narrow && label.length * NAME_CHAR_PX > nameRoom;
  // The light of a tight panel sits on the ear without inputs: the inner one of a half, else the right one.
  const lightOnLeft = tight && mount.half === 'right';

  const chips: string[] = [];
  if (!narrow || rows >= 2) {
    if (vms.length > 0) chips.push(plural(vms.length, 'guest'));
    if (runtime != null) chips.push(`~${runtime} min`);
    if (poeBudget > 0) chips.push(`PoE ${poeLoad ? poeLoad.load_w : '—'}/${poeBudget} W`);
  }
  const address = !half && !tight && ip ? ip : '';

  return (
    <div
      title={[label, address].filter(Boolean).join(' · ')}
      {...rest}
      className={cn(
        'rack-panel',
        narrow && 'is-narrow',
        tight && 'is-tight',
        !narrow && 'is-wide',
        frameOf(status, clash, selected),
        className,
      )}
      style={{ width: size.width, height: size.height, '--node-accent': cfg.color, ...style } as CSSProperties}
    >
      <span className="rack-panel-ear rack-panel-ear-left" style={{ width: PANEL_EAR_PX }} />
      <span className="rack-panel-ear rack-panel-ear-right" style={{ width: PANEL_EAR_PX }} />
      <div
        className={cn('rack-panel-text', rows >= 2 && 'is-stacked', longName && 'is-long-name')}
        style={{ height: rows >= 2 ? undefined : ONE_UNIT_TEXT_PX }}
      >
        {!tight && (
          <BrandIcon
            icon={details?.icon}
            className="rack-panel-icon"
            fallback={<Icon className="rack-panel-icon" style={{ color: cfg.color }} />}
          />
        )}
        {rows >= 2 ? (
          <span className="rack-panel-lines">
            <span className="rack-panel-name">{label}</span>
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
            <span className="rack-panel-name">{label}</span>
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
      <span
        className={cn('rack-panel-light', `is-${status}`)}
        style={
          tight
            ? lightOnLeft
              ? { left: PANEL_EAR_PX / 2 - 3 }
              : { right: PANEL_EAR_PX / 2 - 3 }
            : { right: PANEL_EAR_PX + 8 }
        }
      />
      <EarInputs handles={handles} size={size} cabled={cabled} />
      {outputs.map(output => {
        const on = cabled.has(output.id);
        const socket = output.kind === 'power-out';
        const color = socket ? POWER_COLOR : colorOf(output.id);
        return (
          <span
            key={output.id}
            className={cn('rack-panel-port', socket && 'is-socket', on && 'is-cabled')}
            title={panelHandleTitle(output)}
            style={{
              left: output.x - portWidth / 2,
              width: portWidth,
              height: socket ? portHeight + 1 : portHeight,
              ...(on && color ? ({ '--port-color': color } as CSSProperties) : {}),
            }}
          />
        );
      })}
      {children}
    </div>
  );
}

/** A mounted device as it is drawn: a vertical strip at the side (StripFace), else its front panel (PanelFace). */
export function DeviceFace(props: DeviceFaceProps) {
  return props.geometry.mount.side ? <StripFace {...props} /> : <PanelFace {...props} />;
}
