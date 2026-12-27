import { useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { useAddressPlan } from '@/features/address-plan/api/address-plan';
import { computeSites } from '@/features/builder/lib/sites';
import { SPEED_COLORS } from '@/features/builder/lib/link-speeds';
import { cn } from '@/lib/utils';
import {
  CABLE_TYPE_LABELS,
  cableRows,
  deviceRows,
  GUEST_TYPE_LABELS,
  guestRows,
  interfaceCount,
  interfaceRows,
  KIND_LABELS,
  MODE_LABELS,
  ROLE_LABELS,
  type CableRow,
  type DeviceRow,
  type GuestRow,
  type InterfaceRow,
} from '../lib/table-rows';
import { downloadText, toCsv } from '../lib/csv';
import {
  addDevices,
  devicesFromCsv,
  editGuest,
  renameDevice,
  setCableSpeed,
  setDeviceIp,
  setDeviceMac,
  setDeviceModel,
  takesAddress,
  type Refusal,
} from '../lib/table-writes';
import { useWindowedRows, WINDOWED_ROW_ATTRIBUTE } from '../hooks/use-windowed-rows';
import { CELL_EDITOR_ATTRIBUTE } from '../store/table-view-panel';
import { CellInput, CellSelect, Missing } from './cell-input';

type Tab = 'devices' | 'interfaces' | 'cables' | 'guests';
type Value = string | number | null;

type Column<Row> = {
  header: string;
  value: (row: Row) => Value;
  /** A number: monospace, right-aligned in the header and the cells. */
  figure?: boolean;
  /** Compared character by character (addresses): monospace, never cut. */
  mono?: boolean;
  /** A text cell that commits on blur or Enter; the reason when refused. */
  edit?: (row: Row, text: string) => Refusal;
  /** Rows whose cell may be edited; every row when absent. */
  editable?: (row: Row) => boolean;
  /** A select of these options instead of text. */
  options?: readonly string[];
};

const SPEEDS = Object.keys(SPEED_COLORS);
const numberOrNull = (text: string) => (text.trim() === '' ? null : Number(text));
const labelOf = (labels: Record<string, string>, id: string) => labels[id] ?? id;

/** Text cells are cut past this width, with the whole text in their title. */
const TEXT_WIDTH = 'max-w-[16rem]';
/** The first column stays in view when the table scrolls sideways; a phone keeps it narrow. */
const FIRST_WIDTH = 'max-w-[9rem] sm:max-w-[16rem]';

const DEVICE_COLUMNS: Column<DeviceRow>[] = [
  { header: 'Name', value: r => r.name, edit: (r, t) => renameDevice(r.id, t) },
  { header: 'Type', value: r => r.typeLabel },
  { header: 'Model', value: r => r.model, edit: (r, t) => setDeviceModel(r.id, t) },
  { header: 'Site', value: r => r.site },
  { header: 'Network', value: r => r.network },
  { header: 'Mode', value: r => labelOf(MODE_LABELS, r.mode) },
  {
    header: 'IP',
    value: r => r.ip,
    mono: true,
    edit: (r, t) => setDeviceIp(r.id, t),
    editable: r => takesAddress(r.type),
  },
  { header: 'IPv6', value: r => r.ipv6, mono: true },
  { header: 'MAC', value: r => r.mac, mono: true, edit: (r, t) => setDeviceMac(r.id, t) },
  { header: 'Rack', value: r => r.rack },
  { header: 'Power (W)', value: r => r.powerW, figure: true },
  { header: 'Tags', value: r => r.tags },
  { header: 'Inventory', value: r => r.inventory },
];
const INTERFACE_COLUMNS: Column<InterfaceRow>[] = [
  { header: 'Device', value: r => r.device },
  { header: 'Port', value: r => r.port },
  { header: 'Kind', value: r => KIND_LABELS[r.kind] },
  { header: 'Role', value: r => labelOf(ROLE_LABELS, r.role) },
  { header: 'Address', value: r => r.address, mono: true },
  { header: 'VLANs', value: r => r.vlans, mono: true },
  { header: 'PoE', value: r => r.poe },
  { header: 'Peer', value: r => r.peer },
  { header: 'Peer port', value: r => r.peerPort },
  { header: 'Speed', value: r => r.speed },
];
const CABLE_COLUMNS: Column<CableRow>[] = [
  { header: 'From', value: r => r.from },
  { header: 'From port', value: r => r.fromPort },
  { header: 'To', value: r => r.to },
  { header: 'To port', value: r => r.toPort },
  { header: 'Type', value: r => labelOf(CABLE_TYPE_LABELS, r.type) },
  {
    header: 'Speed',
    value: r => r.speed,
    options: SPEEDS,
    edit: (r, t) => setCableSpeed(r.edgeId, t),
    editable: r => r.type === 'ethernet',
  },
  { header: 'VLAN', value: r => r.vlan, mono: true },
];
const GUEST_COLUMNS: Column<GuestRow>[] = [
  { header: 'Name', value: r => r.name, edit: (r, t) => editGuest(r.hostId, r.id, { name: t }) },
  { header: 'Host', value: r => r.host },
  { header: 'Type', value: r => labelOf(GUEST_TYPE_LABELS, r.type) },
  { header: 'Service', value: r => r.service },
  {
    header: 'CPU',
    value: r => r.cpu,
    figure: true,
    edit: (r, t) => invalidFigure(t) ?? editGuest(r.hostId, r.id, { cpu: numberOrNull(t) }),
  },
  {
    header: 'RAM (MB)',
    value: r => r.ramMb,
    figure: true,
    edit: (r, t) => invalidFigure(t) ?? editGuest(r.hostId, r.id, { ramMb: numberOrNull(t) }),
  },
  {
    header: 'Disk (GB)',
    value: r => r.diskGb,
    figure: true,
    edit: (r, t) => invalidFigure(t) ?? editGuest(r.hostId, r.id, { diskGb: numberOrNull(t) }),
  },
  { header: 'Mode', value: r => labelOf(MODE_LABELS, r.mode) },
  { header: 'IP', value: r => r.ip, mono: true },
  { header: 'IPv6', value: r => r.ipv6, mono: true },
];

/** Why a resource figure is refused: it is empty or a number from 0. */
function invalidFigure(text: string): Refusal {
  const value = numberOrNull(text);
  return value === null || (Number.isFinite(value) && value >= 0) ? null : 'Type a number from 0, or leave it empty.';
}

const asText = (value: Value) => (value === null ? '' : String(value));

/**
 * A cell edited in place: it reads like text, commits on blur or Enter, and
 * Escape puts the value back. A refused value is put back too, with the reason
 * under the cell.
 */
function EditCell({
  label,
  value,
  mono,
  end,
  maxWidth,
  options,
  locked,
  onCommit,
}: {
  label: string;
  value: string;
  mono?: boolean;
  end?: boolean;
  maxWidth?: string;
  options?: readonly string[];
  locked: boolean;
  onCommit: (text: string) => Refusal;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const described = error ? { 'aria-describedby': errorId, 'aria-invalid': true } : {};
  const field = options ? (
    <CellSelect
      aria-label={label}
      {...described}
      {...{ [CELL_EDITOR_ATTRIBUTE]: '' }}
      value={value}
      disabled={locked}
      onChange={event => setError(onCommit(event.target.value))}
    >
      {!options.includes(value) && <option value={value}>{value || '—'}</option>}
      {options.map(option => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </CellSelect>
  ) : (
    <CellInput
      aria-label={label}
      {...described}
      {...{ [CELL_EDITOR_ATTRIBUTE]: '' }}
      value={draft ?? value}
      mono={mono}
      end={end}
      maxWidth={maxWidth}
      disabled={locked}
      onChange={event => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== value) setError(onCommit(draft));
        setDraft(null);
      }}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          setDraft(null);
          setError(null);
        }
      }}
    />
  );
  return (
    <>
      {field}
      {error && (
        <p id={errorId} role="alert" className="mt-1 max-w-56 whitespace-normal text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

/** The text of a cell that is not edited: one line, cut with an ellipsis, whole in its title. */
function TextCell({ text, cut }: { text: string; cut?: string }) {
  if (text === '') return <Missing />;
  if (!cut) return <>{text}</>;
  return (
    <span className={cn('block truncate', cut)} title={text}>
      {text}
    </span>
  );
}

function DataTable<Row extends object>({
  columns,
  rows,
  rowKey,
  rowName,
  locked,
}: {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  rowName: (row: Row) => string;
  locked: boolean;
}) {
  const [sort, setSort] = useState<{ index: number; dir: 1 | -1 } | null>(null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const value = columns[sort.index].value;
    return [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * sort.dir;
      return asText(x).localeCompare(asText(y), undefined, { numeric: true }) * sort.dir;
    });
  }, [rows, columns, sort]);
  const { ref, onScroll, start, end, padTop, padBottom } = useWindowedRows(sorted.length);

  return (
    <div
      ref={ref}
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-auto overscroll-contain"
      style={{ overflowAnchor: 'none' }}
    >
      {/* Spreadsheet rows: one line each, cells as wide as their text. */}
      <table className="app-table app-table-sticky w-max min-w-full [&_:is(td,th)]:whitespace-nowrap [&_:is(td,th)]:py-1 [&_:is(td,th)]:align-middle [&_:is(td,th):first-child]:pl-2 [&_:is(td,th):last-child]:pr-2 [&_thead_th]:py-2">
        <thead>
          <tr>
            {columns.map((column, index) => {
              const active = sort?.index === index;
              const Arrow = active && sort.dir === -1 ? ArrowDown : ArrowUp;
              return (
                <th
                  key={column.header}
                  scope="col"
                  className={cn(column.figure && 'is-end', index === 0 && 'left-0 z-[2] pr-4')}
                  aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    type="button"
                    className={cn(
                      'inline-flex items-center gap-1 hover:text-foreground',
                      column.figure && 'flex-row-reverse',
                      active && 'text-foreground',
                    )}
                    onClick={() =>
                      setSort(active && sort.dir === 1 ? { index, dir: -1 } : { index, dir: 1 })
                    }
                  >
                    {column.header}
                    {active && <Arrow className="size-3" aria-hidden="true" />}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {padTop > 0 && (
            <tr aria-hidden="true" style={{ height: padTop }}>
              <td colSpan={columns.length} />
            </tr>
          )}
          {sorted.slice(start, end).map(row => (
            <tr key={rowKey(row)} {...{ [WINDOWED_ROW_ATTRIBUTE]: '' }}>
              {columns.map((column, index) => {
                const text = asText(column.value(row));
                const edit = column.editable?.(row) === false ? undefined : column.edit;
                const cut = column.mono || column.figure ? undefined : index === 0 ? FIRST_WIDTH : TEXT_WIDTH;
                const content = edit ? (
                  <EditCell
                    label={`${column.header} of ${rowName(row)}`}
                    value={text}
                    mono={column.mono || column.figure}
                    end={column.figure}
                    maxWidth={cut}
                    options={column.options}
                    locked={locked}
                    onCommit={value => edit(row, value)}
                  />
                ) : (
                  <TextCell text={text} cut={cut} />
                );
                const className = cn(
                  (column.mono || column.figure) && 'is-figure',
                  column.figure && 'is-end',
                );
                return index === 0 ? (
                  <th
                    key={column.header}
                    scope="row"
                    className={cn(className, 'sticky left-0 z-[1] bg-background pr-4')}
                  >
                    {content}
                  </th>
                ) : (
                  <td key={column.header} className={className || undefined}>
                    {content}
                  </td>
                );
              })}
            </tr>
          ))}
          {padBottom > 0 && (
            <tr aria-hidden="true" style={{ height: padBottom }}>
              <td colSpan={columns.length} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** The rows in which any cell holds the search text; all of them without one. */
function pick<Row>(columns: Column<Row>[], rows: Row[] | null, needle: string): Row[] | null {
  if (!rows || !needle) return rows;
  return rows.filter(row => columns.some(column => asText(column.value(row)).toLowerCase().includes(needle)));
}

function fileLabel(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
}

/** The four tables of the open build, with search, sorting, edits and CSV. */
export function TableViewBody({ locked }: { locked: boolean }) {
  const { hardwareNodes, edges, tags, projectName } = useBuilderStore(
    useShallow(state => ({
      hardwareNodes: state.hardwareNodes,
      edges: state.edges,
      tags: state.tags,
      projectName: state.projectName,
    })),
  );
  const { data: plan } = useAddressPlan();
  const [tab, setTab] = useState<Tab>('devices');
  const [query, setQuery] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const [imported, setImported] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Only the open tab's rows are built; the other tabs need their counts only.
  const devices = useMemo(
    () =>
      tab === 'devices' ? deviceRows(hardwareNodes, edges, plan, computeSites(hardwareNodes, edges), tags) : null,
    [tab, hardwareNodes, edges, plan, tags],
  );
  const interfaces = useMemo(
    () => (tab === 'interfaces' ? interfaceRows(hardwareNodes, edges) : null),
    [tab, hardwareNodes, edges],
  );
  const cables = useMemo(() => (tab === 'cables' ? cableRows(hardwareNodes, edges) : null), [tab, hardwareNodes, edges]);
  const guests = useMemo(() => (tab === 'guests' ? guestRows(hardwareNodes, plan) : null), [tab, hardwareNodes, plan]);
  const interfaceTotal = useMemo(
    () => interfaces?.length ?? interfaceCount(hardwareNodes),
    [interfaces, hardwareNodes],
  );
  const guestTotal = useMemo(
    () => hardwareNodes.reduce((sum, node) => sum + (node.vms?.length ?? 0), 0),
    [hardwareNodes],
  );

  const needle = query.trim().toLowerCase();
  const shownDevices = useMemo(() => pick(DEVICE_COLUMNS, devices, needle), [devices, needle]);
  const shownInterfaces = useMemo(() => pick(INTERFACE_COLUMNS, interfaces, needle), [interfaces, needle]);
  const shownCables = useMemo(() => pick(CABLE_COLUMNS, cables, needle), [cables, needle]);
  const shownGuests = useMemo(() => pick(GUEST_COLUMNS, guests, needle), [guests, needle]);

  const tabs: Array<{ id: Tab; label: string; count: number }> = [
    { id: 'devices', label: 'Devices', count: hardwareNodes.length },
    { id: 'interfaces', label: 'Interfaces', count: interfaceTotal },
    { id: 'cables', label: 'Cables', count: edges.length },
    { id: 'guests', label: 'Guests', count: guestTotal },
  ];

  const download = () => {
    const name = `${fileLabel(projectName)}-${tab}.csv`;
    const csv = shownDevices
      ? toCsv(DEVICE_COLUMNS, shownDevices)
      : shownInterfaces
        ? toCsv(INTERFACE_COLUMNS, shownInterfaces)
        : shownCables
          ? toCsv(CABLE_COLUMNS, shownCables)
          : toCsv(GUEST_COLUMNS, shownGuests ?? []);
    downloadText(name, csv, 'text/csv');
  };

  const importFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void file.text().then(text => {
      const result = devicesFromCsv(text, useBuilderStore.getState().hardwareNodes);
      setImportErrors(result.errors);
      setImportNotes(result.notes);
      if (result.nodes.length > 0 && addDevices(result.nodes)) {
        setImported(`Added ${result.nodes.length} devices to the canvas.`);
      } else {
        setImported(null);
      }
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Tables" className="flex flex-wrap gap-2">
          {tabs.map(item => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              aria-pressed={tab === item.id}
              className="app-filter"
              onClick={() => setTab(item.id)}
            >
              {item.label} ({item.count})
            </button>
          ))}
        </div>
        <Input
          aria-label="Search"
          placeholder="Search"
          value={query}
          className="h-9 w-full sm:ml-auto sm:w-56"
          onChange={event => setQuery(event.target.value)}
        />
        <Button variant="outline" size="sm" onClick={download}>
          Download CSV
        </Button>
        {tab === 'devices' && (
          <>
            <Button variant="outline" size="sm" disabled={locked} onClick={() => fileRef.current?.click()}>
              Import CSV
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV file of devices"
              className="hidden"
              onChange={importFile}
            />
          </>
        )}
      </div>
      {tab === 'devices' && (imported || importErrors.length > 0) && (
        <div className="space-y-1 text-sm">
          {imported && <p className="text-muted-foreground">{imported}</p>}
          {imported && importNotes.length > 0 && (
            <ul className="space-y-0.5 text-muted-foreground">
              {importNotes.map(note => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          {importErrors.length > 0 && (
            <ul role="alert" className="space-y-0.5 text-destructive">
              {importErrors.map(error => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {shownDevices && (
        <DataTable
          columns={DEVICE_COLUMNS}
          rows={shownDevices}
          rowKey={r => r.id}
          rowName={r => r.name}
          locked={locked}
        />
      )}
      {shownInterfaces && (
        <DataTable
          columns={INTERFACE_COLUMNS}
          rows={shownInterfaces}
          rowKey={r => r.key}
          rowName={r => `${r.device} ${r.port}`}
          locked={locked}
        />
      )}
      {shownCables && (
        <DataTable
          columns={CABLE_COLUMNS}
          rows={shownCables}
          rowKey={r => r.key}
          rowName={r => `${r.from} to ${r.to}`}
          locked={locked}
        />
      )}
      {shownGuests && (
        <DataTable
          columns={GUEST_COLUMNS}
          rows={shownGuests}
          rowKey={r => r.id}
          rowName={r => r.name}
          locked={locked}
        />
      )}
    </div>
  );
}
