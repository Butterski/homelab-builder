import { useState } from 'react';
import { ArrowDown, ArrowUp, Pencil } from 'lucide-react';
import { MAX_ITEM_LABEL, unitLabel, type RackSpec } from '../../lib/rack/geometry';
import type { ElevationThing } from './rack-view-model';

// A slim line under the elevation about the selected thing: where it is, how
// tall, and the quick actions. Everything else is in the canvas's properties
// panel, which shows the selected device.

interface StripProps {
  spec: RackSpec;
  thing: ElevationThing | null;
  locked: boolean;
  onStep: (direction: -1 | 1) => void;
  onFace: () => void;
  onHalf: () => void;
  onSide: () => void;
  onRemove: () => void;
  onRename: (label: string) => void;
}

const action =
  'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40';

export function RackSelectionStrip({ spec, thing, locked, onStep, onFace, onHalf, onSide, onRemove, onRename }: StripProps) {
  const [renaming, setRenaming] = useState<string | null>(null);
  if (!thing) {
    return (
      <div className="rack-view-strip is-empty" role="group" aria-label="Selected">
        <span className="text-xs text-muted-foreground">
          {locked
            ? 'Read only.'
            : 'Click a device or an accessory to select it; point at a free unit to add one.'}
        </span>
      </div>
    );
  }
  const place =
    thing.kind === 'device'
      ? thing.mount
      : { slot: thing.item.slot, units: thing.item.units, face: thing.item.face, half: thing.item.half, side: null };
  const width = place.side ? `${place.side} channel` : place.half ? `${place.half} half` : 'full width';
  const commitRename = () => {
    if (renaming !== null) onRename(renaming);
    setRenaming(null);
  };
  return (
    <div className="rack-view-strip" role="group" aria-label={`Selected: ${thing.name}`}>
      {renaming !== null ? (
        <input
          autoFocus
          aria-label="Label of the accessory"
          className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
          value={renaming}
          maxLength={MAX_ITEM_LABEL}
          onChange={event => setRenaming(event.target.value)}
          onBlur={commitRename}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === 'Enter') commitRename();
            if (event.key === 'Escape') setRenaming(null);
          }}
        />
      ) : (
        <span className="min-w-0 truncate text-xs font-medium text-foreground" title={thing.name}>
          {thing.name}
        </span>
      )}
      <span className="rack-view-figure shrink-0 text-xs">{unitLabel(spec, place.slot, place.units)}</span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {place.units}U, {place.face}, {width}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-0.5">
        <button type="button" className={action} disabled={locked} onClick={() => onStep(-1)} aria-label="Move up" title="Move up (↑; Shift: 5 units)">
          <ArrowUp className="size-3.5" aria-hidden />
        </button>
        <button type="button" className={action} disabled={locked} onClick={() => onStep(1)} aria-label="Move down" title="Move down (↓; Shift: 5 units)">
          <ArrowDown className="size-3.5" aria-hidden />
        </button>
        <button type="button" className={action} disabled={locked} onClick={onFace}>
          {place.face === 'front' ? 'To the rear' : 'To the front'}
        </button>
        {place.side ? (
          <button type="button" className={action} disabled={locked} onClick={onSide}>
            {place.side === 'left' ? 'Right channel' : 'Left channel'}
          </button>
        ) : (
          <button type="button" className={action} disabled={locked} onClick={onHalf} title="Full width, left half, right half">
            {place.half === null ? 'Half width' : place.half === 'left' ? 'Right half' : 'Full width'}
          </button>
        )}
        {thing.kind === 'item' && renaming === null && (
          <button type="button" className={action} disabled={locked} onClick={() => setRenaming(thing.item.label)} aria-label="Rename" title="Rename">
            <Pencil className="size-3.5" aria-hidden />
          </button>
        )}
        <button type="button" className={action} disabled={locked} onClick={onRemove}>
          {thing.kind === 'device' ? 'Take out' : 'Remove'}
        </button>
      </span>
    </div>
  );
}
