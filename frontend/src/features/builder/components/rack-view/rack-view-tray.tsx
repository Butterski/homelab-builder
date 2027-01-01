import { forwardRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { HardwareNode } from '../../../../types';
import { cn } from '../../../../lib/utils';
import { FALLBACK_CONFIG, TYPE_CONFIG } from '../device-look';
import { RACK_ITEM_KINDS, deviceUnitsOf, type RackItemKind } from '../../lib/rack/geometry';
import { isTouchPointer, type ArmedHow, type Carried } from './rack-view-model';

const pointerHow = (event: ReactPointerEvent): ArmedHow => (isTouchPointer(event.pointerType) ? 'touch' : 'mouse');
import { RackCableList } from './rack-cable-list';

// The foot of the rack view: one area of a fixed height, so nothing in it
// ever changes the room (and the fitted zoom) of the rack above. Three tabs:
// the devices on the canvas that could be mounted and are in no rack, the
// five accessories, and the cables of the selected device. Selecting a device
// with cables shows its cables; clearing the selection goes back to the tab
// shown before. A chip is dragged onto the elevation, or clicked (or Enter)
// and then put on the free unit clicked next. While a panel or an accessory of
// the rack is carried, the whole area says it takes it out.

const ITEM_KINDS = Object.keys(RACK_ITEM_KINDS) as RackItemKind[];

type Tab = 'tray' | 'items' | 'cables';

interface TrayProps {
  tray: readonly HardwareNode[];
  locked: boolean;
  /** The chip waiting for a free unit: a device id or an accessory kind. */
  armed: string | null;
  /** Something of the rack is carried over the tray: dropping takes it out. */
  takesOut: boolean;
  /** Something of the rack is being carried. */
  carryingFromRack: boolean;
  /** The selected device and its cables' tooltips by handle; null when no device is selected. */
  cables: { deviceId: string; labels: Readonly<Record<string, string>>; quiet?: boolean } | null;
  onHot: (handle: string | null) => void;
  onBegin: (carried: Carried, event: ReactPointerEvent, onClick: () => void) => void;
  onArmDevice: (device: HardwareNode, how: ArmedHow) => void;
  onArmItem: (kind: RackItemKind, how: ArmedHow) => void;
}

const chip =
  'rack-view-chip inline-flex h-8 shrink-0 cursor-grab select-none items-center gap-1.5 rounded-md border bg-background px-2 text-xs text-foreground transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing aria-disabled:cursor-default aria-disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-muted';

export const RackViewTray = forwardRef<HTMLDivElement, TrayProps>(function RackViewTray(
  { tray, locked, armed, takesOut, carryingFromRack, cables, onHot, onBegin, onArmDevice, onArmItem },
  ref,
) {
  const cableCount = cables ? Object.keys(cables.labels).length : 0;
  const [chosen, setChosen] = useState<Exclude<Tab, 'cables'>>('tray');
  const [showCables, setShowCables] = useState(cableCount > 0);
  // A device with cables selected shows its cables; no device selected, the tab chosen before.
  // Placed by the pane itself (`quiet`), a selected device leaves the tab as it is.
  const followKey = cables && cableCount > 0 && !cables.quiet ? cables.deviceId : null;
  const [followed, setFollowed] = useState(followKey);
  if (followKey !== followed) {
    setFollowed(followKey);
    setShowCables(followKey !== null);
  }
  const tab: Tab = showCables && cables ? 'cables' : chosen;
  const tabs: Array<{ id: Tab; label: string; disabled?: boolean }> = [
    { id: 'tray', label: `Not in a rack (${tray.length})` },
    { id: 'items', label: 'Accessories' },
    { id: 'cables', label: `Cables (${cableCount})`, disabled: !cables },
  ];
  const choose = (next: Tab) => {
    if (next === 'cables') setShowCables(true);
    else {
      setChosen(next);
      setShowCables(false);
    }
  };
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = tabs.filter(entry => !entry.disabled);
    const at = enabled.findIndex(entry => entry.id === tab);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const next = enabled[(at + step + enabled.length) % enabled.length];
    choose(next.id);
    document.getElementById(`rack-view-tab-${next.id}`)?.focus();
  };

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
          <div className="rack-view-tabs" role="tablist" aria-label="Tray" onKeyDown={onTabKey}>
            {tabs.map(entry => (
              <button
                key={entry.id}
                id={`rack-view-tab-${entry.id}`}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                aria-controls="rack-view-tab-panel"
                tabIndex={tab === entry.id ? 0 : -1}
                disabled={entry.disabled}
                className="rack-view-tab"
                onClick={() => choose(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <div id="rack-view-tab-panel" role="tabpanel" aria-labelledby={`rack-view-tab-${tab}`} className="rack-view-tab-panel">
            {tab === 'cables' && cables ? (
              <RackCableList labels={cables.labels} onHot={onHot} />
            ) : tab === 'tray' ? (
              tray.length === 0 ? (
                <p className="text-xs text-muted-foreground">Every device that can be mounted is in a rack.</p>
              ) : (
                <ul className="rack-view-tray-list" aria-label="Not in a rack">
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
                          onPointerDown={event =>
                            !locked && onBegin({ kind: 'device', node: device }, event, () => onArmDevice(device, pointerHow(event)))
                          }
                          onClick={event => {
                            // A click from the keyboard (detail 0); a pointer click arrives through the drag above.
                            if (!locked && event.detail === 0) onArmDevice(device, 'keyboard');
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
              )
            ) : (
              <ul className="rack-view-tray-list" aria-label="Accessories">
                {ITEM_KINDS.map(kind => (
                  <li key={kind}>
                    <button
                      type="button"
                      className={chip}
                      aria-disabled={locked}
                      aria-pressed={armed === kind}
                      title={`${RACK_ITEM_KINDS[kind].label}: drag it onto the rack, or click it and then a free unit`}
                      onPointerDown={event =>
                        !locked && onBegin({ kind: 'new-item', itemKind: kind }, event, () => onArmItem(kind, pointerHow(event)))
                      }
                      onClick={event => {
                        if (!locked && event.detail === 0) onArmItem(kind, 'keyboard');
                      }}
                    >
                      <span className={cn('rack-view-item-swatch', `is-${kind}`)} aria-hidden />
                      {RACK_ITEM_KINDS[kind].label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
});
