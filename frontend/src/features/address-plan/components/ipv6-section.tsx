import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { IPv6Settings } from '@/features/builder/api/builds';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { generatePrivatePrefix, ipv6PrefixError } from '@/lib/ipv6';
import { CellInput } from '@/features/table-view/components/cell-input';
import { withLiveSubnets } from '../lib/plan-writes';

/** The IPv6 settings of the build: whether it is planned, and the prefix every network's /64 comes from. */
export function IPv6Section({ locked, networkIds }: { locked: boolean; networkIds: readonly string[] }) {
  const settings = useBuilderStore(state => state.buildSettings.ipv6);
  const setIPv6Settings = useBuilderStore(state => state.setIPv6Settings);
  const stored = settings?.prefix ?? '';
  const [draft, setDraft] = useState(stored);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(stored);
  // A prefix written elsewhere (an undo, the generator) replaces the draft.
  if (seen !== stored) {
    setSeen(stored);
    setDraft(stored);
  }

  const write = (enabled: boolean, prefix: string) => {
    if (locked) return;
    setIPv6Settings(withLiveSubnets({ ...settings, enabled, prefix }, networkIds));
  };

  const commitPrefix = (text: string) => {
    const prefix = text.trim().toLowerCase();
    if (prefix === stored) {
      setError(null);
      return;
    }
    if (prefix === '' && !settings?.enabled) {
      setError(null);
      setIPv6Settings(null);
      return;
    }
    const problem = ipv6PrefixError(prefix);
    setError(problem);
    if (!problem) write(settings?.enabled ?? false, prefix);
  };

  const toggle = (enabled: boolean) => {
    if (enabled && ipv6PrefixError(stored)) {
      setError('Set a prefix first, or generate a private one');
      return;
    }
    setError(null);
    write(enabled, stored);
  };

  return (
    <section className="space-y-3 rounded-md border p-4" aria-labelledby="ipv6-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="ipv6-heading" className="text-sm font-semibold">
          IPv6
        </h3>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings?.enabled ?? false}
            disabled={locked}
            onChange={event => toggle(event.target.checked)}
          />
          Plan IPv6
        </label>
      </div>
      <div className="space-y-1">
        <Label htmlFor="ipv6-prefix">Prefix</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="ipv6-prefix"
            aria-invalid={error !== null}
            className="h-8 w-72 font-mono text-xs"
            placeholder="fd12:3456:789a::/48"
            value={draft}
            disabled={locked}
            onChange={event => setDraft(event.target.value)}
            onBlur={() => commitPrefix(draft)}
            onKeyDown={event => {
              if (event.key === 'Enter') commitPrefix(draft);
              if (event.key === 'Escape') {
                setDraft(stored);
                setError(null);
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locked}
            onClick={() => {
              const prefix = generatePrivatePrefix();
              setDraft(prefix);
              setError(null);
              write(settings?.enabled ?? false, prefix);
            }}
          >
            Generate a private prefix
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Your provider&apos;s delegated prefix (often a /56) or a private one; every network gets a
          /64.
        </p>
        {error && (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/** The subnet id of one network inside the prefix; empty takes the next free one. */
export function SubnetInput({
  networkId,
  name,
  networkIds,
  locked,
}: {
  networkId: string;
  name: string;
  networkIds: readonly string[];
  locked: boolean;
}) {
  const settings = useBuilderStore(state => state.buildSettings.ipv6);
  const setIPv6Settings = useBuilderStore(state => state.setIPv6Settings);
  const stored = settings?.subnets?.[networkId];
  const shown = stored === undefined ? '' : String(stored);
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    if (!settings || locked) return;
    const text = draft.trim();
    if (text === shown) {
      setError(null);
      return;
    }
    const subnets = { ...withLiveSubnets(settings, networkIds).subnets };
    if (text === '') {
      delete subnets[networkId];
    } else {
      const bits = Number(/\/(\d+)$/.exec(settings.prefix)?.[1] ?? 64);
      const max = Math.min(2 ** (64 - bits), 65536) - 1;
      const id = Number(text);
      if (!/^\d+$/.test(text) || id > max) {
        setError(`A whole number from 0 to ${max}`);
        return;
      }
      if (Object.entries(subnets).some(([key, value]) => key !== networkId && value === id)) {
        setError('Another network uses this number');
        return;
      }
      subnets[networkId] = id;
    }
    setError(null);
    const next: IPv6Settings = { ...settings, subnets };
    if (Object.keys(subnets).length === 0) delete next.subnets;
    setIPv6Settings(next);
  };

  return (
    <>
      <CellInput
        aria-label={`Subnet of ${name}`}
        aria-invalid={error !== null}
        mono
        inputMode="numeric"
        placeholder="Auto"
        value={draft}
        disabled={locked}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') {
            setDraft(shown);
            setError(null);
          }
        }}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </>
  );
}
