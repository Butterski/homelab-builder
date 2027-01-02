import { memo, useEffect, type CSSProperties } from 'react';
import { Handle, Position, useEdgesStore, type NodeProps } from '@xyflow/react';
import { AlertTriangle, Network, Package } from 'lucide-react';
import { addressModeLabel, addressModeOf } from '../../../lib/address-mode';
import { isComputeNode } from '../../../lib/hardware-config';
import { cn } from '../../../lib/utils';
import type { HardwareType, VirtualMachine } from '../../../types';
import { BrandIcon } from '../../icons/components/brand-icon';
import { deviceCategoryOf, deviceKind } from '../lib/device-categories';
import { useDrawnFar } from '../lib/drawn-far';
import { handleName, nicNumber, topHandleLeft } from '../lib/interface-handles';
import { useBatchedNodeInternals } from '../lib/node-internals';
import { panelCard, type PanelDevice } from '../lib/panel-card';
import { describePort } from '../lib/port-config';
import { POWER_IN_PREFIX, POWER_OUT_PREFIX, powerInputLeft, powerOutputLeft } from '../lib/power-ports';
import { cabledHandles } from '../lib/rack/view';
import { useBuilderStore } from '../store/builder-store';
import { FALLBACK_CONFIG, TYPE_CONFIG } from './device-look';
import { portColorsOf } from './rack-art-data';
import './panel-card.css';

type PanelData = PanelDevice & {
  label: string;
  onOpenVirtualNetwork?: () => void;
  simpleMode?: boolean;
  isLine?: boolean;
};

/**
 * A device as its front panel, the way the rack draws it: what it is called,
 * where it answers, how busy it is, and its ports along the edge. What it says
 * and how large it is come from lib/panel-card.ts; everything else about the
 * device is in its properties.
 */
export const PanelCard = memo(
  ({ id, data, selected }: NodeProps) => {
    const device = data as unknown as PanelData;
    const { type, details = {}, label, simpleMode, isLine } = device;
    const hidden = useBuilderStore(state => state.edgePreferences.hiddenCardRows);
    const isFar = useDrawnFar(id);
    const card = panelCard(device, { hidden, simpleMode, isLine });
    const about = card.namesKind ? deviceKind(type, details) : card.model;
    const issue = useIssue(id, card.meters.some(meter => meter.part > 1));
    const look = TYPE_CONFIG[type] ?? FALLBACK_CONFIG;
    const Icon = type === 'device' ? deviceCategoryOf(details).icon : look.icon;

    return (
      <div
        className={cn(
          'panel-card',
          card.namesInlets && 'names-inlets',
          !card.isSpread && card.ports > 0 && 'is-leaf',
          selected && 'is-selected',
          issue && `is-${issue.level}`,
        )}
        style={{ width: card.width, height: card.height }}
      >
        {isFar ? (
          <span className="panel-card-far">{label}</span>
        ) : (
          <>
            <div className="panel-card-head">
              <BrandIcon icon={details.icon} className="panel-card-icon" fallback={<Icon className={cn('panel-card-icon', look.iconColor)} />} />
              <span className="panel-card-name" title={label}>
                {label}
              </span>
              {details.inventory_item_id && (
                <span title={details.inventory_label ? `From the inventory: ${details.inventory_label}` : 'A machine from the inventory'}>
                  <Package className="panel-card-mark" aria-label="From the inventory" />
                </span>
              )}
              {device.onOpenVirtualNetwork && isComputeNode(type) && (
                <button
                  type="button"
                  className="panel-card-network nodrag nopan"
                  aria-label={`Open virtual network for ${label}`}
                  title="Virtual network"
                  onClick={event => {
                    event.stopPropagation();
                    device.onOpenVirtualNetwork?.();
                  }}
                >
                  <Network className="size-3.5" />
                </button>
              )}
              {issue && (
                <span title={issue.text}>
                  <AlertTriangle className="panel-card-mark is-issue" aria-label={issue.text} />
                </span>
              )}
            </div>

            {(card.address || about) && (
              <p className="panel-card-line">
                {card.address && <span className="panel-card-address">{card.address}</span>}
                <span title={about}>{about}</span>
              </p>
            )}
            {[card.figures, card.network, card.ipv6, card.parts].map(
              (text, i) =>
                text && (
                  <p key={i} className="panel-card-line">
                    <span title={text}>{text}</span>
                  </p>
                ),
            )}
            {card.hasTags && <CardTags ids={details.tags ?? []} />}
            {card.notes && (
              <p className="panel-card-notes" style={{ WebkitLineClamp: card.noteLines }} title={card.notes}>
                {card.notes}
              </p>
            )}

            {card.meters.length > 0 && (
              <div className="panel-card-meters">
                {card.meters.map(({ name, part, text }) => (
                  <div key={name} className="panel-card-meter" data-level={part > 1 ? 'over' : part >= 0.8 ? 'high' : undefined}>
                    <span>{name}</span>
                    <div>
                      <div style={{ width: `${Math.min(100, Math.round(part * 100))}%` }} />
                    </div>
                    <span>{text}</span>
                  </div>
                ))}
              </div>
            )}

            {card.guests.length > 0 && (
              <ul className="panel-card-guests">
                {card.guests.map(guest => (
                  <Guest key={guest.id} guest={guest} host={device.ip ?? ''} />
                ))}
                {card.more > 0 && <li className="is-more">{card.more} more</li>}
              </ul>
            )}
          </>
        )}
        <Ports id={id} type={type} details={details} card={card} isNamed={!isFar} />
      </div>
    );
  },
  // React Flow also hands a node its position and whether it is being dragged.
  // The card shows neither, so a card that is only moved is not rendered again.
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);

PanelCard.displayName = 'PanelCard';

/** The worst thing wrong with a device, and all of it as text. */
function useIssue(id: string, isOverLimit: boolean): { level: 'error' | 'warning'; text: string } | null {
  // While a proposal is reviewed the card shows the state of the build as proposed.
  const issues = useBuilderStore(state => state.proposalPreview?.validationIssues ?? state.validationIssues);
  const own = issues.filter(issue => issue.node_id === id);
  if (own.length === 0 && !isOverLimit) return null;
  return {
    level: isOverLimit || own.some(issue => issue.type === 'error') ? 'error' : 'warning',
    text: [isOverLimit && 'Its guests are promised more than it has.', ...own.map(issue => issue.message)].filter(Boolean).join('\n'),
  };
}

function CardTags({ ids }: { ids: readonly string[] }) {
  const tags = useBuilderStore(state => state.tags).filter(tag => ids.includes(tag.id));
  return (
    <ul className="panel-card-tags" title={tags.map(tag => tag.name).join(', ')}>
      {tags.map(tag => (
        <li key={tag.id}>
          <i style={{ background: tag.color }} />
          {tag.name}
        </li>
      ))}
    </ul>
  );
}

function Guest({ guest, host }: { guest: VirtualMachine; host: string }) {
  const { name, ip, status, details } = guest;
  // Beside its host the last number says enough; an address of another network is written out.
  const network = ip ? ip.slice(0, ip.lastIndexOf('.') + 1) : '';
  const address = addressModeLabel(addressModeOf(details)) ?? (network && host.startsWith(network) ? ip?.slice(network.length - 1) : ip);
  const isRunning = status !== 'stopped' && status !== 'paused';
  return (
    <li className={isRunning ? undefined : 'is-idle'} title={[name, ip, status].filter(Boolean).join(' · ')}>
      <BrandIcon icon={details?.icon} className="size-3" fallback={<Network className="size-3 opacity-50" />} />
      <span>{name}</span>
      <span>{isRunning ? address : status}</span>
    </li>
  );
}

// ─── Ports ──────────────────────────────────────────────────────────────────

type PortsProps = {
  id: string;
  type: HardwareType;
  details: PanelDevice['details'];
  card: ReturnType<typeof panelCard>;
  /** Too small to read from far away. */
  isNamed: boolean;
};

/** The ports along the edges: jacks, lit when a cable is in them, in the colour of their VLAN or role. */
function Ports({ id, type, details, card, isNamed }: PortsProps) {
  const cabled = useEdgesStore(state => cabledHandles(state.edges).get(id) ?? '');
  const used = new Set(cabled.split(','));
  const colorOf = portColorsOf(type, details);
  const { ports, isSpread, secondary, inlets, sockets, namesPorts, namesInlets, width } = card;

  // Two frames later React Flow has settled and the handles are where they are measured.
  const update = useBatchedNodeInternals();
  const shape = [ports, secondary.join(), inlets, sockets, width].join('|');
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => update(id));
    });
    return () => cancelAnimationFrame(frame);
  }, [id, shape, update]);

  const port = (handle: string, left: number, name: string | false) => {
    const isTop = handle === 'target-0' || handle === 'bmc' || handle.startsWith('nic-') || handle.startsWith(POWER_IN_PREFIX);
    const color = colorOf(handle);
    return (
      <Handle
        key={handle}
        id={handle}
        type={isTop ? 'target' : 'source'}
        position={isTop ? Position.Top : Position.Bottom}
        title={[handleName(type, handle), describePort(type, details, handle)].filter(Boolean).join(' · ')}
        className={cn('panel-port', handle.startsWith('pwr-') && 'is-power', used.has(handle) && 'is-cabled')}
        style={{ left: `${left}%`, ...(color ? { '--port': color } : {}) } as CSSProperties}
      >
        {name && isNamed && <i>{name}</i>}
      </Handle>
    );
  };

  return (
    <>
      {ports > 0 && type !== 'internet' && port('target-0', 50, namesInlets && (secondary.length > 0 ? 'n1' : 'up'))}
      {secondary.map(handle => port(handle, topHandleLeft(handle), namesInlets && (handle === 'bmc' ? 'mg' : `n${nicNumber(handle)}`)))}
      {Array.from({ length: inlets }, (_, i) =>
        port(`${POWER_IN_PREFIX}${i}`, powerInputLeft(i, inlets, ports > 0), namesInlets && String.fromCharCode(65 + i)),
      )}
      {Array.from({ length: ports }, (_, i) =>
        port(`eth${i}`, isSpread ? (100 / (ports + 1)) * (i + 1) : 50, namesPorts && isSpread && String(i)),
      )}
      {Array.from({ length: sockets }, (_, i) => port(`${POWER_OUT_PREFIX}${i}`, powerOutputLeft(i, sockets), namesPorts && String(i + 1)))}
    </>
  );
}
