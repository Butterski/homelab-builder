import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import type { HardwareNode } from '../../../types';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { TickBox } from '../../../components/ui/tick-box';
import { cn } from '../../../lib/utils';
import { useBuilderStore } from '../store/builder-store';
import { setDownBeside } from '../lib/rack/canvas';
import { isClassicRack, isRackable } from '../lib/rack/geometry';
import {
  MAX_RACK_SIZE,
  RACK_ITEM_KINDS,
  RACK_SIZES,
  canMountAtSide,
  classicSlotOf,
  deviceUnitsOf,
  mountOf,
  rackSpecOf,
  slotForLowestUnit,
  unitLabel,
  unitSpan,
  type RackFace,
  type RackItem,
  type RackItemKind,
  type RackSpec,
} from '../lib/rack/geometry';
import { facesOf, rackContents, usedUnits } from '../lib/rack/occupancy';
import { firstPlaceFor, type ItemPatch, type MountPatch, type RackPatch } from '../lib/rack/edits';
import { FIELD_LABEL, SECTION_HEADING } from './panel-styles';
import { Maximize2 } from 'lucide-react';
import { useRackView } from '../store/rack-view';
import { redrawToScale } from '../lib/rack/switch-view';

// The rack sections of the properties panel: a rack's own settings and what is
// in it, the place of a mounted device, and mounting a device that is not.

const SELECT = 'h-8 w-full rounded-md border border-input bg-background px-2 text-xs';
const FACE_LABELS: Record<RackFace, string> = { front: 'front', rear: 'rear' };

/**
 * A field that commits its value on blur or Enter; Escape puts the stored one
 * back. `commit` returns why the value was refused, shown under the field.
 */
function CommitField({
  label,
  value,
  commit,
  type = 'text',
  min,
  max,
  list,
  placeholder,
}: {
  label: string;
  value: string;
  commit: (value: string) => string | null;
  type?: 'text' | 'number';
  min?: number;
  max?: number;
  list?: string;
  placeholder?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? value;
  const save = () => {
    if (draft === null || draft === value) {
      setDraft(null);
      return;
    }
    const refused = commit(draft.trim());
    setError(refused);
    setDraft(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') save();
    if (event.key === 'Escape') {
      setDraft(null);
      setError(null);
    }
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </Label>
      <Input
        id={id}
        type={type}
        min={min}
        max={max}
        list={list}
        placeholder={placeholder}
        value={shown}
        onChange={event => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={onKeyDown}
        aria-invalid={error ? true : undefined}
        className="h-8 text-xs"
      />
      {error && (
        <p role="alert" className="text-[11px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** A select that commits at once and shows why a change was refused. */
function CommitSelect({
  label,
  value,
  options,
  commit,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<readonly [string, string]>;
  commit: (value: string) => string | null;
}) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </Label>
      <select id={id} className={SELECT} value={value} onChange={event => setError(commit(event.target.value))}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="text-[11px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

const wholeNumber = (text: string) => (/^\d+$/.test(text) ? Number(text) : NaN);

/** The devices in a rack, read once per change of the device list. */
function useRackDevices(rackId: string): HardwareNode[] {
  return useBuilderStore(useShallow(state => state.hardwareNodes.filter(node => node.parent_id === rackId)));
}

function AccessoryRow({ rack, spec, item, picked }: { rack: HardwareNode; spec: RackSpec; item: RackItem; picked: boolean }) {
  const store = useBuilderStore.getState;
  const update = (patch: ItemPatch) =>
    store().updateRackItem(rack.id, item.id, patch);
  const low = unitSpan(spec, item.slot, item.units).low;
  // An accessory picked on the canvas brings its fields into sight.
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (picked) row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [picked]);
  return (
    <li
      ref={row}
      className={cn('space-y-2 rounded-md border p-2', picked && 'border-primary')}
      aria-label={`${item.label}, ${unitLabel(spec, item.slot, item.units)}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium">{RACK_ITEM_KINDS[item.kind].label}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 text-xs text-destructive hover:text-destructive"
          onClick={() => store().removeRackItem(rack.id, item.id)}
        >
          Remove
        </Button>
      </div>
      <CommitField label="Label" value={item.label} commit={label => update({ label })} />
      <div className="grid grid-cols-2 gap-2">
        <CommitField
          label="Height (U)"
          type="number"
          min={1}
          max={spec.size}
          value={String(item.units)}
          commit={text => update({ units: wholeNumber(text), slot: slotForLowestUnit(spec, low, wholeNumber(text)) })}
        />
        <CommitField
          label="Position (lowest U)"
          type="number"
          min={1}
          max={spec.size}
          value={String(low)}
          commit={text => update({ slot: slotForLowestUnit(spec, wholeNumber(text), item.units) })}
        />
        <CommitSelect
          label="Face"
          value={item.face}
          options={[
            ['front', 'Front'],
            ['rear', 'Rear'],
          ]}
          commit={face => update({ face: face as RackFace })}
        />
        <CommitSelect
          label="Width"
          value={item.half ?? 'full'}
          options={[
            ['full', 'Full width'],
            ['left', 'Left half'],
            ['right', 'Right half'],
          ]}
          commit={half => update({ half: half === 'left' || half === 'right' ? half : null })}
        />
        {item.kind === 'patch_panel' && (
          <CommitField
            label="Ports"
            type="number"
            min={1}
            max={96}
            value={String(item.ports)}
            commit={text => update({ ports: wholeNumber(text) })}
          />
        )}
      </div>
    </li>
  );
}

/** A rack's settings, what takes its units, and its accessories. */
export function RackSettingsFields({ rack }: { rack: HardwareNode }) {
  const devices = useRackDevices(rack.id);
  const pickedItem = useBuilderStore(state => (state.selectedRackItem?.rackId === rack.id ? state.selectedRackItem.itemId : null));
  const [kind, setKind] = useState<RackItemKind>('patch_panel');
  const sizesId = useId();
  const spec = rackSpecOf(rack.details);
  const mounted = devices.filter(device => isRackable(device.type));
  const faces = facesOf(spec, mounted);
  const contents = rackContents(spec, mounted);
  const rearInUse = mounted.some(device => mountOf(device.type, device.details).face === 'rear') || spec.items.some(item => item.face === 'rear');
  const store = useBuilderStore.getState;
  const update = (patch: RackPatch) => store().updateRack(rack.id, patch);
  const names = new Map(mounted.map(device => [device.id, device]));
  const rows = [...contents.blocks, ...contents.strips.map(strip => ({ ...strip, kind: 'device' as const, half: null }))].sort(
    (a, b) => a.slot - b.slot || a.face.localeCompare(b.face),
  );

  return (
    <section className="space-y-3 border-t pt-3" aria-label="Rack">
      <div className="flex items-center justify-between gap-2">
        <h3 className={SECTION_HEADING}>Rack</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 text-xs"
          onClick={() => useRackView.getState().open(rack.id)}
        >
          <Maximize2 className="size-3.5" aria-hidden="true" />
          Open rack view
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <CommitSelect
          label="Width"
          value={String(spec.width)}
          options={[
            ['19', '19-inch'],
            ['10', '10-inch'],
          ]}
          commit={width => update({ width: width === '10' ? 10 : 19 })}
        />
        <CommitField
          label="Size (U)"
          type="number"
          min={1}
          max={MAX_RACK_SIZE}
          list={sizesId}
          value={String(spec.size)}
          commit={text => update({ size: wholeNumber(text) })}
        />
        <datalist id={sizesId}>
          {RACK_SIZES.map(size => (
            <option key={size} value={size} />
          ))}
        </datalist>
      </div>
      <CommitSelect
        label="Numbering"
        value={spec.numbering}
        options={[
          ['bottom', 'U1 at the bottom'],
          ['top', 'U1 at the top'],
        ]}
        commit={numbering => update({ numbering: numbering === 'top' ? 'top' : 'bottom' })}
      />
      <label className="flex items-center gap-2 text-xs">
        <TickBox
          checked={spec.showRear || rearInUse}
          disabled={rearInUse}
          onChange={event => {
            const error = update({ showRear: event.target.checked });
            if (error) toast.error(error);
          }}
        />
        Show the rear
      </label>
      {rearInUse && <p className="text-[11px] text-muted-foreground">Something is mounted at the rear, so it is shown.</p>}

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        {faces.map(face => {
          const used = usedUnits(spec, contents.blocks, face);
          return (
            <div key={face} className="contents">
              <dt className="text-muted-foreground">{face === 'front' ? 'Front' : 'Rear'}</dt>
              <dd className="font-mono">
                {used} used, {spec.size - used} free
              </dd>
            </div>
          );
        })}
      </dl>

      <div className="space-y-1">
        <span className={FIELD_LABEL}>Contents</span>
        {rows.length === 0 ? (
          <p className="py-1 text-xs italic text-muted-foreground">Drop devices or accessories onto this rack.</p>
        ) : (
          <ul className="space-y-1">
            {rows.map(row => (
              <li key={row.id}>
                <button
                  type="button"
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs hover:bg-muted',
                    pickedItem === row.id ? 'bg-muted' : 'bg-muted/50',
                  )}
                  onClick={() =>
                    names.has(row.id) ? store().selectNode(row.id) : store().selectRackItem(rack.id, row.id)
                  }
                >
                  <span className="truncate">{row.name}</span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {unitLabel(spec, row.slot, row.units)}
                    {faces.length > 1 ? ` · ${FACE_LABELS[row.face]}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {spec.items.length > 0 && (
        <div className="space-y-1">
          <span className={FIELD_LABEL}>Accessories</span>
          <ul className="space-y-2">
            {spec.items.map(item => (
              <AccessoryRow key={item.id} rack={rack} spec={spec} item={item} picked={pickedItem === item.id} />
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${sizesId}-kind`} className={FIELD_LABEL}>
            Add accessory
          </Label>
          <select
            id={`${sizesId}-kind`}
            className={SELECT}
            value={kind}
            onChange={event => setKind(event.target.value as RackItemKind)}
          >
            {(Object.keys(RACK_ITEM_KINDS) as RackItemKind[]).map(entry => (
              <option key={entry} value={entry}>
                {RACK_ITEM_KINDS[entry].label}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="button"
          size="sm"
          className="h-8"
          onClick={() => {
            const error = store().addRackItem(rack.id, kind);
            if (error) toast.error(error);
          }}
        >
          Add
        </Button>
      </div>
    </section>
  );
}

/** The place of a mounted device in its rack. */
export function MountFields({ device }: { device: HardwareNode }) {
  const rack = useBuilderStore(state => state.hardwareNodes.find(node => node.id === device.parent_id));
  if (!rack) return null;
  const spec = rackSpecOf(rack.details);
  const mount = mountOf(device.type, device.details);
  const store = useBuilderStore.getState;
  const update = (patch: MountPatch) => store().updateMount(device.id, patch);
  const slot = mount.slot ?? 0;
  const low = unitSpan(spec, slot, mount.units).low;
  const takeOut = () => {
    // The rack as it is drawn without the device, so it lands clear of what stays.
    const rest = store().hardwareNodes.filter(node => node.id !== device.id);
    const error = store().unmountDevice(device.id, setDownBeside(rest, rack, rack.y + device.y, device));
    if (error) toast.error(error);
  };

  return (
    <section className="space-y-3 border-t pt-3" aria-label="Rack">
      <h3 className={SECTION_HEADING}>Rack</h3>
      <p className="text-xs text-muted-foreground">
        {rack.name} · {mount.side ? `${mount.side} channel` : unitLabel(spec, slot, mount.units)} · {mount.face}
      </p>
      {canMountAtSide(device.type) && (
        <CommitSelect
          label="Mounting"
          value={mount.side ? 'side' : 'units'}
          options={[
            ['units', 'In the units'],
            ['side', 'Vertical, at the side'],
          ]}
          commit={value => update({ atSide: value === 'side' })}
        />
      )}
      <div className="grid grid-cols-2 gap-2">
        {mount.side ? (
          <>
            <CommitSelect
              label="Side"
              value={mount.side}
              options={[
                ['left', 'Left channel'],
                ['right', 'Right channel'],
              ]}
              commit={side => update({ side: side === 'left' ? 'left' : 'right' })}
            />
            <CommitField
              label="Length (U)"
              type="number"
              min={1}
              max={spec.size}
              value={String(mount.units)}
              commit={text => update({ units: wholeNumber(text) })}
            />
          </>
        ) : (
          <>
            <CommitField
              label="Position (lowest U)"
              type="number"
              min={1}
              max={spec.size}
              value={String(low)}
              commit={text => update({ slot: slotForLowestUnit(spec, wholeNumber(text), mount.units) })}
            />
            <CommitField
              label="Height (U)"
              type="number"
              min={1}
              max={spec.size}
              value={String(mount.units)}
              commit={text => update({ units: wholeNumber(text), slot: slotForLowestUnit(spec, low, wholeNumber(text)) })}
            />
            <CommitSelect
              label="Width"
              value={mount.half ?? 'full'}
              options={[
                ['full', 'Full width'],
                ['left', 'Left half'],
                ['right', 'Right half'],
              ]}
              commit={half => update({ half: half === 'left' || half === 'right' ? half : null })}
            />
            <CommitSelect
              label="Depth"
              value={mount.depth}
              options={[
                ['full', 'Full depth'],
                ['half', 'Half depth'],
              ]}
              commit={depth => update({ depth: depth === 'half' ? 'half' : 'full' })}
            />
          </>
        )}
        <CommitSelect
          label="Face"
          value={mount.face}
          options={[
            ['front', 'Front'],
            ['rear', 'Rear'],
          ]}
          commit={face => update({ face: face === 'rear' ? 'rear' : 'front' })}
        />
      </div>
      <Button type="button" variant="outline" size="sm" className="h-8 w-full text-xs" onClick={takeOut}>
        Take out of the rack
      </Button>
    </section>
  );
}

/** Mounts a device that can be mounted but is not, in the first free gap of a rack. */
export function MountInRackField({ device }: { device: HardwareNode }) {
  // A classic rack takes cards by drag only, as before.
  const racks = useBuilderStore(
    useShallow(state => state.hardwareNodes.filter(node => node.type === 'rack' && !isClassicRack(node.details))),
  );
  const [rackId, setRackId] = useState('');
  const id = useId();
  if (!isRackable(device.type) || racks.length === 0) return null;
  const chosen = racks.find(rack => rack.id === rackId) ?? racks[0];
  const mount = () => {
    const store = useBuilderStore.getState();
    const place = firstPlaceFor(store.hardwareNodes, device, chosen.id);
    if (!place) {
      toast.error(`${chosen.name} has no free ${mountOf(device.type, device.details).units}U.`);
      return;
    }
    const error = store.mountDevice(device.id, chosen.id, place);
    if (error) toast.error(error);
  };
  return (
    <section className="flex items-end gap-2 border-t pt-3" aria-label="Mount in a rack">
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={id} className={FIELD_LABEL}>
          Mount in a rack
        </Label>
        <select id={id} className={SELECT} value={chosen.id} onChange={event => setRackId(event.target.value)}>
          {racks.map(rack => (
            <option key={rack.id} value={rack.id}>
              {rack.name}
            </option>
          ))}
        </select>
      </div>
      <Button type="button" size="sm" className="h-8" onClick={mount}>
        Mount
      </Button>
    </section>
  );
}

// ─── Classic racks ──────────────────────────────────────────────────────────

/** The sizes a classic rack offered. */
const CLASSIC_SIZES: ReadonlyArray<readonly [number, string]> = [
  [4, '4U, wall mount'],
  [12, '12U, small cabinet'],
  [24, '24U, standard homelab'],
  [42, '42U, full height'],
  [48, '48U, extended'],
];

/** The redraw to scale, offered wherever a classic rack is edited. */
function RedrawToScale({ rack }: { rack: HardwareNode }) {
  return (
    <div className="space-y-1.5 rounded-md border p-2">
      <p className="text-[11px] text-muted-foreground">
        This is a classic rack. Drawn to scale, it shows its front and rear, accessories and half-width devices;
        every device keeps its units. Undo takes it back.
      </p>
      <Button type="button" size="sm" className="h-8 w-full text-xs" onClick={() => redrawToScale(rack.id)}>
        Redraw to scale
      </Button>
    </div>
  );
}

/** A classic rack's fields, as they were: its size, the units in use and what is in it, plus the switch. */
export function ClassicRackFields({ rack }: { rack: HardwareNode }) {
  const devices = useRackDevices(rack.id);
  const id = useId();
  const size = rackSpecOf(rack.details).size;
  const store = useBuilderStore.getState;
  const usedU = devices.reduce((sum, device) => sum + deviceUnitsOf(device.type, device.details, 'classic'), 0);
  const pct = Math.min(100, Math.round((usedU / size) * 100));
  const isWarn = pct > 80;
  const sizes = CLASSIC_SIZES.some(([value]) => value === size) ? CLASSIC_SIZES : [...CLASSIC_SIZES, [size, `${size}U`] as const];

  return (
    <section className="space-y-3 border-t pt-3" aria-label="Rack">
      <h3 className={SECTION_HEADING}>Rack</h3>
      <RedrawToScale rack={rack} />
      <div className="space-y-2">
        <Label htmlFor={id} className={FIELD_LABEL}>
          Rack size
        </Label>
        <select
          id={id}
          className={SELECT}
          value={size}
          onChange={event =>
            store().updateHardware(rack.id, { details: { ...rack.details, rack_size: Number(event.target.value) } })
          }
        >
          {sizes.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Occupancy</span>
          <span className={cn('font-mono text-xs', isWarn ? 'text-status-warn' : 'text-muted-foreground')}>
            {usedU} of {size}U ({pct}%)
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full rounded-full', isWarn ? 'bg-status-warn' : 'bg-primary')} style={{ width: `${pct}%` }} />
        </div>
      </div>
      {devices.length === 0 ? (
        <p className="py-2 text-xs italic text-muted-foreground">Drop devices into this rack to mount them.</p>
      ) : (
        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Mounted devices</span>
          <ul className="max-h-32 space-y-1 overflow-y-auto">
            {devices.map(device => (
              <li key={device.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between rounded bg-muted/50 px-2 py-1 text-left text-xs hover:bg-muted"
                  onClick={() => store().selectNode(device.id)}
                >
                  <span className="truncate">{device.name}</span>
                  <span className="ml-2 shrink-0 font-mono text-muted-foreground">
                    {deviceUnitsOf(device.type, device.details, 'classic')}U
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** A card in a classic rack: its height and its row, numbered from the top as on the rack's rail. */
export function ClassicMountFields({ device }: { device: HardwareNode }) {
  const rack = useBuilderStore(state => state.hardwareNodes.find(node => node.id === device.parent_id));
  if (!rack) return null;
  const size = rackSpecOf(rack.details).size;
  const units = deviceUnitsOf(device.type, device.details, 'classic');
  const row = classicSlotOf(device.details, device.y);
  const store = useBuilderStore.getState;
  return (
    <section className="space-y-3 border-t pt-3" aria-label="Rack">
      <h3 className={SECTION_HEADING}>In a rack</h3>
      <p className="text-xs text-muted-foreground">{rack.name} uses the classic view.</p>
      <div className="grid grid-cols-2 gap-2">
        <CommitField
          label="Height (U)"
          type="number"
          min={1}
          max={size}
          value={String(units)}
          commit={text => {
            const next = wholeNumber(text);
            if (!(next >= 1 && next <= size)) return `The height must be a whole number from 1 to ${size}`;
            store().updateHardware(device.id, { details: { ...device.details, rack_units: next } });
            return null;
          }}
        />
        <CommitField
          label="Position (U from the top)"
          type="number"
          min={1}
          max={size}
          value={String(row + 1)}
          commit={text => {
            const next = wholeNumber(text);
            if (!(next >= 1 && next <= size)) return `The position must be a whole number from 1 to ${size}`;
            return store().mountClassic(device.id, rack.id, next - 1);
          }}
        />
      </div>
      <RedrawToScale rack={rack} />
    </section>
  );
}
