import { Plus } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { HardwareNode } from '../../../../types';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../../components/ui/dropdown-menu';
import { RACK_ITEM_KINDS, deviceUnitsOf, isRackable, type RackItemKind } from '../../lib/rack/geometry';
import { useInventory } from '../../../inventory/api/inventory';
import { inventoryItemToDragData } from '../../../inventory/lib/inventory';
import { useBuilderStore } from '../../store/builder-store';
import { NEW_RACK_DEVICES, type AddChoice } from './rack-view-actions';

// The "+" on a free unit (or a free half) of the elevation and its menu: an
// accessory there, a device from the tray there, an owned device from My
// inventory there, or a new device of a common rack type, added to the build
// and mounted there in one step.

const ITEM_KINDS = Object.keys(RACK_ITEM_KINDS) as RackItemKind[];

interface AddMenuProps {
  /** "U12, front": where it adds. */
  where: string;
  tray: readonly HardwareNode[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (choice: AddChoice) => void;
  style: CSSProperties;
}

/** Owned devices that can be mounted and are not on this canvas yet; fetched only while the menu is open. */
function InventoryItems({ onChoose }: { onChoose: (choice: AddChoice) => void }) {
  const { data } = useInventory();
  // The canvas's devices that stand for an item, read once when the menu opens.
  const placed = new Set(
    useBuilderStore
      .getState()
      .hardwareNodes.map(node => node.details?.inventory_item_id)
      .filter(Boolean),
  );
  const items = (data?.items ?? [])
    .filter(item => item.kind === 'device' && item.status !== 'sold' && item.status !== 'broken' && !placed.has(item.id))
    .map(item => inventoryItemToDragData(item))
    .filter(entry => isRackable(entry.type));
  if (items.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs">My inventory</DropdownMenuLabel>
      {items.map(entry => (
        <DropdownMenuItem key={entry.inventory.id} onSelect={() => onChoose({ kind: 'inventory', data: entry })}>
          <span className="min-w-0 flex-1 truncate">{entry.name}</span>
          <span className="rack-view-figure text-muted-foreground">{deviceUnitsOf(entry.type, entry.details)}U</span>
        </DropdownMenuItem>
      ))}
    </>
  );
}

export function RackAddMenu({ where, tray, open, onOpenChange, onChoose, style }: AddMenuProps) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="rack-view-plus"
          style={style}
          aria-label={`Add at ${where}`}
          title={`Add at ${where}`}
          // The elevation must not start a selection or a drag under it.
          onPointerDown={event => event.stopPropagation()}
        >
          <Plus className="size-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="right" className="w-60" onCloseAutoFocus={event => event.preventDefault()}>
        <DropdownMenuLabel className="text-xs text-muted-foreground">Add at {where}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs">Accessory</DropdownMenuLabel>
        {ITEM_KINDS.map(kind => (
          <DropdownMenuItem key={kind} onSelect={() => onChoose({ kind: 'item', itemKind: kind })}>
            {RACK_ITEM_KINDS[kind].label}
          </DropdownMenuItem>
        ))}
        {tray.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs">Not in a rack</DropdownMenuLabel>
            {tray.map(device => (
              <DropdownMenuItem key={device.id} onSelect={() => onChoose({ kind: 'tray', device })}>
                <span className="min-w-0 flex-1 truncate">{device.name}</span>
                <span className="rack-view-figure text-muted-foreground">{deviceUnitsOf(device.type, device.details)}U</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
        {open && <InventoryItems onChoose={onChoose} />}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs">New device</DropdownMenuLabel>
        {NEW_RACK_DEVICES.map(device => (
          <DropdownMenuItem key={device.type} onSelect={() => onChoose({ kind: 'new', type: device.type, name: device.name })}>
            <span className="min-w-0 flex-1">{device.label}</span>
            <span className="rack-view-figure text-muted-foreground">{deviceUnitsOf(device.type, {})}U</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
