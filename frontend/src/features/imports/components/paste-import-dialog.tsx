import { useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { canNodeHostVMs } from '@/lib/hardware-config';
import { importPaste, type PasteFormat } from '../api/paste-import';
import { usePasteImportPanel } from '../store/paste-import-panel';

const TABS: { format: PasteFormat; label: string }[] = [
  { format: 'nmap', label: 'nmap scan' },
  { format: 'compose', label: 'Docker Compose' },
  { format: 'opnsense', label: 'OPNsense' },
  { format: 'pfsense', label: 'pfSense' },
];

/** The label and an example of what each paste area takes. */
const PASTE_FIELD: Record<PasteFormat, { label: string; placeholder: string }> = {
  nmap: {
    label: 'Scan output (XML)',
    placeholder: '<?xml version="1.0"?>\n<nmaprun scanner="nmap" args="nmap -sn -oX scan.xml 192.168.1.0/24">\n  <host>…</host>\n</nmaprun>',
  },
  compose: {
    label: 'Compose file',
    placeholder: 'services:\n  jellyfin:\n    image: jellyfin/jellyfin:12.4\n  vaultwarden:\n    image: vaultwarden/server:1.38.0',
  },
  opnsense: {
    label: 'OPNsense config.xml',
    placeholder: '<?xml version="1.0"?>\n<opnsense>\n  <interfaces>…</interfaces>\n</opnsense>',
  },
  pfsense: {
    label: 'pfSense config.xml',
    placeholder: '<?xml version="1.0"?>\n<pfsense>\n  <interfaces>…</interfaces>\n</pfsense>',
  },
};

const MAX_NOTES = 5;

/** A message as a sentence: a capital first letter and a full stop at the end. */
function asSentence(message: string): string {
  const text = message.trim();
  const capital = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`;
}

function Instructions({ format }: { format: PasteFormat }) {
  if (format === 'nmap') {
    return (
      <div className="space-y-1 text-sm text-muted-foreground">
        <pre className="app-code">nmap -sn -oX scan.xml 192.168.1.0/24</pre>
        <p>Run it with sudo on the same network, so MAC addresses and vendors are read.</p>
      </div>
    );
  }
  if (format === 'compose') {
    return <p className="text-sm text-muted-foreground">Paste a docker-compose.yml; its services become containers on the host you choose.</p>;
  }
  return (
    <p className="text-sm text-muted-foreground">
      {format === 'opnsense'
        ? 'In OPNsense, open System → Configuration → Backups and download the configuration; paste it here or open the file.'
        : 'In pfSense, open Diagnostics → Backup & Restore and download the configuration as XML; paste it here or open the file.'}
    </p>
  );
}

/**
 * Pasted nmap, Compose, OPNsense or pfSense output becomes a proposal that is
 * reviewed on the canvas; nothing is written by itself.
 */
export function PasteImportDialog({ onProposal }: { onProposal: (proposalId: string) => void }) {
  const open = usePasteImportPanel(state => state.open);
  const setOpen = usePasteImportPanel(state => state.setOpen);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Anchored at the top, so the dialog does not move when a tab of another height is chosen. */}
      <DialogContent className="top-4 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-2xl translate-y-0 flex-col gap-4 overflow-y-auto sm:top-[10vh] sm:max-h-[80vh]">
        {open && <PasteImportBody onProposal={onProposal} close={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PasteImportBody({ onProposal, close }: { onProposal: (proposalId: string) => void; close: () => void }) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const { buildId, reviewing, ready, nodes } = useBuilderStore(
    useShallow(state => ({
      buildId: state.currentBuildId,
      reviewing: state.proposalPreview !== null,
      ready: state.buildStatus === 'ready',
      nodes: state.hardwareNodes,
    })),
  );
  const locked = reviewing || !ready;

  const [format, setFormat] = useState<PasteFormat>('nmap');
  const [text, setText] = useState('');
  const [hostId, setHostId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [nothing, setNothing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hosts = useMemo(
    () =>
      nodes
        .filter(node => node.type !== 'router' && canNodeHostVMs(node.type))
        .map(node => ({ id: node.id, name: node.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [nodes],
  );
  const chosenHost = hostId || hosts[0]?.id || '';

  const switchTab = (next: PasteFormat) => {
    setFormat(next);
    setError(null);
    setNothing(null);
  };

  const openFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setText(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => setError('The file could not be read.');
    reader.readAsText(file);
  };

  const submit = async () => {
    if (locked || busy || !buildId) return;
    setError(null);
    setNothing(null);
    if (!text.trim()) {
      setError('Paste the output or open a file first.');
      return;
    }
    if (format === 'compose' && !chosenHost) {
      setError('Add a host for the containers to the canvas first.');
      return;
    }
    setBusy(true);
    try {
      const result = await importPaste(buildId, {
        format,
        text,
        ...(format === 'compose' ? { host_id: chosenHost } : {}),
      });
      if (result.outcome === 'proposal' && result.proposal_id) {
        close();
        onProposal(result.proposal_id);
        const notes = result.notes ?? [];
        toast.success(notes.length ? `${result.summary} · ${notes.length} notes` : result.summary, {
          // At most five notes, then an ellipsis.
          // One line each: a toast collapses newlines in plain text.
          description: notes.length ? (
            <span className="flex flex-col">
              {[...notes.slice(0, MAX_NOTES), ...(notes.length > MAX_NOTES ? ['…'] : [])].map((note, i) => (
                <span key={i}>{note}</span>
              ))}
            </span>
          ) : undefined,
        });
      } else {
        setNothing(result.summary);
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? asSentence(err.message) : 'The import failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>Import devices</DialogTitle>
        <DialogDescription>What is not on the canvas yet becomes a proposal you review.</DialogDescription>
      </DialogHeader>

      {reviewing && <p className="text-sm text-muted-foreground">Finish reviewing the proposal on the canvas first.</p>}
      {!reviewing && !ready && <p className="text-sm text-muted-foreground">The project is not loaded yet.</p>}

      <div role="tablist" aria-label="Source" className="app-filter flex flex-wrap gap-1">
        {TABS.map(tab => (
          <Button
            key={tab.format}
            type="button"
            role="tab"
            size="sm"
            variant={format === tab.format ? 'secondary' : 'ghost'}
            aria-selected={format === tab.format}
            onClick={() => switchTab(tab.format)}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      <div role="tabpanel" className="space-y-3">
        <Instructions format={format} />
        {format === 'compose' && (
          <div className="space-y-1">
            <label htmlFor={`${id}-host`} className="text-xs text-muted-foreground">
              Host
            </label>
            <select
              id={`${id}-host`}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={chosenHost}
              disabled={locked || hosts.length === 0}
              onChange={event => setHostId(event.target.value)}
            >
              {hosts.length === 0 && <option value="">No host on the canvas</option>}
              {hosts.map(host => (
                <option key={host.id} value={host.id}>
                  {host.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-1">
          <label htmlFor={`${id}-text`} className="text-xs text-muted-foreground">
            {PASTE_FIELD[format].label}
          </label>
          <Textarea
            id={`${id}-text`}
            rows={10}
            className="font-mono text-xs"
            placeholder={PASTE_FIELD[format].placeholder}
            value={text}
            disabled={locked}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={event => setText(event.target.value)}
          />
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {nothing && <p className="text-sm text-muted-foreground">{nothing}</p>}
      </div>

      <div className="flex justify-between gap-2">
        <input
          ref={fileRef}
          type="file"
          accept=".xml,.yml,.yaml,.txt"
          className="hidden"
          onChange={event => {
            openFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <Button type="button" variant="outline" disabled={locked} onClick={() => fileRef.current?.click()}>
          Open a file
        </Button>
        <Button type="button" disabled={locked || busy} onClick={() => void submit()}>
          {busy ? 'Creating…' : 'Create a proposal'}
        </Button>
      </div>
    </>
  );
}
