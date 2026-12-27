import { useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { useAddressPlan } from '@/features/address-plan/api/address-plan';
import { computeSites } from '@/features/builder/lib/sites';
import { SPEED_COLORS } from '@/features/builder/lib/link-speeds';
import {
  cableRows,
  deviceRows,
  guestRows,
  interfaceRows,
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

type Tab = 'devices' | 'interfaces' | 'cables' | 'guests';
type Value = string | number | null;

type Column<Row> = {
  header: string;
  value: (row: Row) => Value;
  figure?: boolean;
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

const DEVICE_COLUMNS: Column<DeviceRow>[] = [
  { header: 'Name', value: r => r.name, edit: (r, t) => renameDevice(r.id, t) },
  { header: 'Type', value: r => r.typeLabel },
  { header: 'Model', value: r => r.model, edit: (r, t) => setDeviceModel(r.id, t) },
  { header: 'Site', value: r => r.site },
  { header: 'Network', value: r => r.network },
  { header: 'Mode', value: r => r.mode },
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
  { header: 'Kind', value: r => r.kind },
  { header: 'Role', value: r => r.role },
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
  { header: 'Type', value: r => r.type },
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
  { header: 'Type', value: r => r.type },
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
  { header: 'Mode', value: r => r.mode },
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
 * A cell edited in place: commits on blur or Enter, Escape puts the value back.
 * A refused value is put back too, with the reason under the cell.
 */
function EditCell({
  label,
  value,
  mono,
  options,
  locked,
  onCommit,
}: {
  label: string;
  value: string;
  mono?: boolean;
  options?: readonly string[];
  locked: boolean;
  onCommit: (text: string) => Refusal;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const described = error ? { 'aria-describedby': errorId, 'aria-invalid': true } : {};
  const field = options ? (
    <select
      aria-label={label}
      {...described}
      {...{ [CELL_EDITOR_ATTRIBUTE]: '' }}
      className="h-8 rounded-md border bg-background px-2 text-sm"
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
    </select>
  ) : (
    <Input
      aria-label={label}
      {...described}
      {...{ [CELL_EDITOR_ATTRIBUTE]: '' }}
      value={draft ?? value}
      disabled={locked}
      className={mono ? 'h-8 font-mono' : 'h-8'}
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
    <div ref={ref} onScroll={onScroll} className="min-h-0 flex-1 overflow-auto" style={{ overflowAnchor: 'none' }}>
      <table className="app-table app-table-sticky">
        <thead>
          <tr>
            {columns.map((column, index) => {
              const active = sort?.index === index;
              return (
                <th
                  key={column.header}
                  scope="col"
                  className={column.figure ? 'is-end' : undefined}
                  aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSort(active && sort.dir === 1 ? { index, dir: -1 } : { index, dir: 1 })
                    }
                  >
                    {column.header}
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
              {columns.map(column => {
                const value = column.value(row);
                const edit = column.editable?.(row) === false ? undefined : column.edit;
                return (
                  <td
                    key={column.header}
                    className={column.figure ? 'is-figure is-end' : column.mono ? 'font-mono' : undefined}
                  >
                    {edit ? (
                      <EditCell
                        label={`${column.header} of ${rowName(row)}`}
                        value={asText(value)}
                        mono={column.mono}
                        options={column.options}
                        locked={locked}
                        onCommit={text => edit(row, text)}
                      />
                    ) : (
                      asText(value)
                    )}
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

function matches<Row>(columns: Column<Row>[], row: Row, query: string): boolean {
  return columns.some(column => asText(column.value(row)).toLowerCase().includes(query));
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

  const sites = useMemo(() => computeSites(hardwareNodes, edges), [hardwareNodes, edges]);
  const devices = useMemo(
    () => deviceRows(hardwareNodes, edges, plan, sites, tags),
    [hardwareNodes, edges, plan, sites, tags],
  );
  const interfaces = useMemo(() => interfaceRows(hardwareNodes, edges), [hardwareNodes, edges]);
  const cables = useMemo(() => cableRows(hardwareNodes, edges), [hardwareNodes, edges]);
  const guests = useMemo(() => guestRows(hardwareNodes, plan), [hardwareNodes, plan]);

  const needle = query.trim().toLowerCase();
  const pick = <Row,>(columns: Column<Row>[], rows: Row[]) =>
    needle ? rows.filter(row => matches(columns, row, needle)) : rows;

  const tabs: Array<{ id: Tab; label: string; count: number }> = [
    { id: 'devices', label: 'Devices', count: devices.length },
    { id: 'interfaces', label: 'Interfaces', count: interfaces.length },
    { id: 'cables', label: 'Cables', count: cables.length },
    { id: 'guests', label: 'Guests', count: guests.length },
  ];

  const download = () => {
    const name = `${fileLabel(projectName)}-${tab}.csv`;
    const csv =
      tab === 'devices'
        ? toCsv(DEVICE_COLUMNS, pick(DEVICE_COLUMNS, devices))
        : tab === 'interfaces'
          ? toCsv(INTERFACE_COLUMNS, pick(INTERFACE_COLUMNS, interfaces))
          : tab === 'cables'
            ? toCsv(CABLE_COLUMNS, pick(CABLE_COLUMNS, cables))
            : toCsv(GUEST_COLUMNS, pick(GUEST_COLUMNS, guests));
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
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-4">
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
          className="ml-auto h-9 w-56"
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
      {tab === 'devices' && (
        <DataTable
          columns={DEVICE_COLUMNS}
          rows={pick(DEVICE_COLUMNS, devices)}
          rowKey={r => r.id}
          rowName={r => r.name}
          locked={locked}
        />
      )}
      {tab === 'interfaces' && (
        <DataTable
          columns={INTERFACE_COLUMNS}
          rows={pick(INTERFACE_COLUMNS, interfaces)}
          rowKey={r => r.key}
          rowName={r => `${r.device} ${r.port}`}
          locked={locked}
        />
      )}
      {tab === 'cables' && (
        <DataTable
          columns={CABLE_COLUMNS}
          rows={pick(CABLE_COLUMNS, cables)}
          rowKey={r => r.key}
          rowName={r => `${r.from} to ${r.to}`}
          locked={locked}
        />
      )}
      {tab === 'guests' && (
        <DataTable
          columns={GUEST_COLUMNS}
          rows={pick(GUEST_COLUMNS, guests)}
          rowKey={r => r.id}
          rowName={r => r.name}
          locked={locked}
        />
      )}
    </div>
  );
}
