import { useState } from 'react';
import { ArrowDown, ArrowUp, Ellipsis, Pencil } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../../components/ui/dropdown-menu';
import { MAX_ITEM_LABEL, unitLabel, type RackSpec } from '../../lib/rack/geometry';
import { placeOf, type ArmedHow, type ElevationThing } from './rack-view-model';
import { useCoarsePointer } from './use-coarse-pointer';

// A slim line under the elevation about the selected thing: its name (renamed
// here), where it is, how tall, and the quick actions. Everything else is in
// the canvas's properties panel, which shows the selected device. Always one
// line of the same height. As the pane narrows, the words "1U, front" go
// first; then the face and width buttons move behind a "…" menu.

interface StripProps {
  spec: RackSpec;
  thing: ElevationThing | null;
  locked: boolean;
  /** A tray chip waiting for a free unit. */
  armedName: string | null;
  armedHow: ArmedHow | null;
  onStep: (direction: -1 | 1) => void;
  onFace: () => void;
  onHalf: () => void;
  onSide: () => void;
  onRemove: () => void;
  onRename: (name: string) => void;
  onDisarm: () => void;
}

const action =
  'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40';

export function RackSelectionStrip(props: StripProps) {
  const { spec, thing, locked, armedName, armedHow, onStep, onFace, onHalf, onSide, onRemove, onRename, onDisarm } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  const touch = useCoarsePointer();
  if (armedName) {
    const name = <span className="font-medium">{armedName}</span>;
    return (
      <div className="rack-view-strip" role="group" aria-label="Placing">
        <span className="min-w-0 flex-1 truncate text-xs" title="Or move to a free unit with the arrow keys and press Enter.">
          {armedHow === 'keyboard' ? (
            <>Use the arrow keys, then Enter, to put {name} on a free unit.</>
          ) : (
            <>
              {armedHow === 'touch' ? 'Tap' : 'Click'} a free unit to put {name} there.
            </>
          )}
        </span>
        <button type="button" className={action} onClick={onDisarm}>
          Cancel
        </button>
      </div>
    );
  }
  if (!thing) {
    return (
      <div className="rack-view-strip is-empty" role="group" aria-label="Selected">
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {locked
            ? 'Read only.'
            : touch
              ? 'Tap a device to select it, hold it to move it; tap a free unit to add one.'
              : 'Click a device or an accessory to select it; point at a free unit to add one.'}
        </span>
      </div>
    );
  }
  const place = placeOf(thing);
  const width = place.side ? `, ${place.side} channel` : place.half ? `, ${place.half} half` : '';
  const faceLabel = place.face === 'front' ? 'To the rear' : 'To the front';
  const widthLabel = place.side
    ? place.side === 'left' ? 'Right channel' : 'Left channel'
    : place.half === null ? 'Half width' : place.half === 'left' ? 'Right half' : 'Full width';
  const widthAction = place.side ? onSide : onHalf;
  const widthTitle = place.side ? undefined : 'Full width, left half, right half';
  const commitRename = () => {
    if (renaming !== null) onRename(renaming);
    setRenaming(null);
  };
  return (
    <div className="rack-view-strip" role="group" aria-label={`Selected: ${thing.name}`}>
      <span className="rack-view-strip-name">
        {renaming !== null ? (
          <input
            autoFocus
            aria-label={thing.kind === 'item' ? 'Label of the accessory' : 'Name of the device'}
            className="h-7 w-full min-w-0 rounded-md border bg-background px-2 text-xs"
            value={renaming}
            maxLength={thing.kind === 'item' ? MAX_ITEM_LABEL : 80}
            onChange={event => setRenaming(event.target.value)}
            onBlur={commitRename}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.key === 'Enter') commitRename();
              if (event.key === 'Escape') setRenaming(null);
            }}
          />
        ) : (
          <>
            <span className="min-w-0 truncate text-xs font-medium text-foreground" title={thing.name}>
              {thing.name}
            </span>
            <button
              type="button"
              className={action}
              disabled={locked}
              onClick={() => setRenaming(thing.name)}
              aria-label="Rename"
              title="Rename"
            >
              <Pencil className="size-3.5" aria-hidden />
            </button>
          </>
        )}
      </span>
      <span className="rack-view-figure shrink-0 text-xs">{unitLabel(spec, place.slot, place.units)}</span>
      <span className="rack-view-strip-words shrink-0 text-xs text-muted-foreground">
        {place.units}U, {place.face}
        {width}
      </span>
      <span className="rack-view-strip-actions">
        <button type="button" className={action} disabled={locked} onClick={onRemove}>
          {thing.kind === 'device' ? 'Take out' : 'Remove'}
        </button>
        <button type="button" className={action} disabled={locked} onClick={() => onStep(-1)} aria-label="Move up" title="Move up (↑; Shift: 5 units)">
          <ArrowUp className="size-3.5" aria-hidden />
        </button>
        <button type="button" className={action} disabled={locked} onClick={() => onStep(1)} aria-label="Move down" title="Move down (↓; Shift: 5 units)">
          <ArrowDown className="size-3.5" aria-hidden />
        </button>
        <button type="button" className={`${action} rack-view-strip-wide`} disabled={locked} onClick={onFace}>
          {faceLabel}
        </button>
        <button type="button" className={`${action} rack-view-strip-wide`} disabled={locked} onClick={widthAction} title={widthTitle}>
          {widthLabel}
        </button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" className={`${action} rack-view-strip-more`} disabled={locked} aria-label="More actions" title="More actions">
              <Ellipsis className="size-3.5" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          {/* Closed by an item or Escape, the menu gives focus back to "…". */}
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onFace}>{faceLabel}</DropdownMenuItem>
            <DropdownMenuItem onSelect={widthAction}>{widthLabel}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  );
}
