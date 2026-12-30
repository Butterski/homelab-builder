import { useState } from 'react';
import { ArrowDown, ArrowUp, Pencil } from 'lucide-react';
import { MAX_ITEM_LABEL, unitLabel, type RackSpec } from '../../lib/rack/geometry';
import { placeOf, type ElevationThing } from './rack-view-model';

// A slim line under the elevation about the selected thing: its name (renamed
// here), where it is, how tall, and the quick actions. Everything else is in
// the canvas's properties panel, which shows the selected device. Always one
// line of the same height; on a narrow pane the face and width buttons go,
// the name, unit and "Take out" stay.

interface StripProps {
  spec: RackSpec;
  thing: ElevationThing | null;
  locked: boolean;
  /** A tray chip waiting for a free unit. */
  armedName: string | null;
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

export function RackSelectionStrip({ spec, thing, locked, armedName, onStep, onFace, onHalf, onSide, onRemove, onRename, onDisarm }: StripProps) {
  const [renaming, setRenaming] = useState<string | null>(null);
  if (armedName) {
    return (
      <div className="rack-view-strip" role="group" aria-label="Placing">
        <span className="min-w-0 flex-1 truncate text-xs" title="Or move to a free unit with the arrow keys and press Enter.">
          Click a free unit to put <span className="font-medium">{armedName}</span> there.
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
          {locked ? 'Read only.' : 'Click a device or an accessory to select it; point at a free unit to add one.'}
        </span>
      </div>
    );
  }
  const place = placeOf(thing);
  const width = place.side ? `, ${place.side} channel` : place.half ? `, ${place.half} half` : '';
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
      <span className="is-optional shrink-0 text-xs text-muted-foreground">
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
        <button type="button" className={`${action} is-optional`} disabled={locked} onClick={onFace}>
          {place.face === 'front' ? 'To the rear' : 'To the front'}
        </button>
        {place.side ? (
          <button type="button" className={`${action} is-optional`} disabled={locked} onClick={onSide}>
            {place.side === 'left' ? 'Right channel' : 'Left channel'}
          </button>
        ) : (
          <button type="button" className={`${action} is-optional`} disabled={locked} onClick={onHalf} title="Full width, left half, right half">
            {place.half === null ? 'Half width' : place.half === 'left' ? 'Right half' : 'Full width'}
          </button>
        )}
      </span>
    </div>
  );
}
