import { forwardRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { HardwareNode } from '../../../../types';
import { cn } from '../../../../lib/utils';
import { FALLBACK_CONFIG, TYPE_CONFIG } from '../device-look';
import { RACK_ITEM_KINDS, deviceUnitsOf, type RackItemKind } from '../../lib/rack/geometry';
import type { Carried } from './rack-view-model';

// The foot of the rack view, always the same height: the devices on the
// canvas that could be mounted and are in no rack, and the five accessories,
// one scrolling row each. A chip is dragged onto the elevation, or clicked (or
// Enter) and then put on the free unit clicked next. While a panel or an
// accessory of the rack is carried, the tray says it takes it out.

const ITEM_KINDS = Object.keys(RACK_ITEM_KINDS) as RackItemKind[];

interface TrayProps {
  tray: readonly HardwareNode[];
  locked: boolean;
  /** The chip waiting for a free unit: a device id or an accessory kind. */
  armed: string | null;
  /** Something of the rack is carried over the tray: dropping takes it out. */
  takesOut: boolean;
  /** Something of the rack is being carried. */
  carryingFromRack: boolean;
  onBegin: (carried: Carried, event: ReactPointerEvent, onClick: () => void) => void;
  onArmDevice: (device: HardwareNode, fromKeyboard: boolean) => void;
  onArmItem: (kind: RackItemKind, fromKeyboard: boolean) => void;
}

const chip =
  'rack-view-chip inline-flex h-8 shrink-0 cursor-grab touch-none select-none items-center gap-1.5 rounded-md border bg-background px-2 text-xs text-foreground transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing aria-disabled:cursor-default aria-disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-muted';

export const RackViewTray = forwardRef<HTMLDivElement, TrayProps>(function RackViewTray(
  { tray, locked, armed, takesOut, carryingFromRack, onBegin, onArmDevice, onArmItem },
  ref,
) {
  return (
    <div
      ref={ref}
      className={cn('rack-view-tray shrink-0 border-t', carryingFromRack && 'is-target', takesOut && 'is-over')}
      aria-label="Tray"
      role="group"
    >
      {carryingFromRack ? (
        <p className="rack-view-tray-drop">{takesOut ? 'Release to take it out of the rack' : 'Drop here to take it out of the rack'}</p>
      ) : (
        <>
          <section aria-labelledby="rack-view-tray-free" className="rack-view-tray-row">
            <h3 id="rack-view-tray-free" className="rack-view-tray-heading">
              Not in a rack
            </h3>
            {tray.length === 0 ? (
              <p className="text-xs text-muted-foreground">Every device that can be mounted is in a rack.</p>
            ) : (
              <ul className="rack-view-tray-list" aria-labelledby="rack-view-tray-free">
                {tray.map(device => {
                  const look = TYPE_CONFIG[device.type] ?? FALLBACK_CONFIG;
                  const Icon = look.icon;
                  const units = deviceUnitsOf(device.type, device.details);
                  return (
                    <li key={device.id}>
                      <button
                        type="button"
                        className={chip}
                        aria-disabled={locked}
                        aria-pressed={armed === device.id}
                        title={`${device.name}: drag it onto the rack, or click it and then a free unit`}
                        onPointerDown={event => !locked && onBegin({ kind: 'device', node: device }, event, () => onArmDevice(device, false))}
                        onClick={event => {
                          // A click from the keyboard (detail 0); a pointer click arrives through the drag above.
                          if (!locked && event.detail === 0) onArmDevice(device, true);
                        }}
                      >
                        <Icon className={cn('size-3.5 shrink-0', look.iconColor)} aria-hidden />
                        <span className="max-w-[10rem] truncate">{device.name}</span>
                        <span className="rack-view-figure text-muted-foreground">{units}U</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section aria-labelledby="rack-view-tray-items" className="rack-view-tray-row">
            <h3 id="rack-view-tray-items" className="rack-view-tray-heading">
              Accessories
            </h3>
            <ul className="rack-view-tray-list" aria-labelledby="rack-view-tray-items">
              {ITEM_KINDS.map(kind => (
                <li key={kind}>
                  <button
                    type="button"
                    className={chip}
                    aria-disabled={locked}
                    aria-pressed={armed === kind}
                    title={`${RACK_ITEM_KINDS[kind].label}: drag it onto the rack, or click it and then a free unit`}
                    onPointerDown={event => !locked && onBegin({ kind: 'new-item', itemKind: kind }, event, () => onArmItem(kind, false))}
                    onClick={event => {
                      if (!locked && event.detail === 0) onArmItem(kind, true);
                    }}
                  >
                    <span className={cn('rack-view-item-swatch', `is-${kind}`)} aria-hidden />
                    {RACK_ITEM_KINDS[kind].label}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
});
