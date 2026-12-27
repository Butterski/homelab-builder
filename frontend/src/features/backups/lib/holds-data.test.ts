/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STATEFUL_SERVICE_NAMES, guestHoldsData } from './holds-data';

/** Name and Aliases of every Stateful entry of the registry, read from the Go source. */
function statefulNamesInRegistry(): string[] {
  const source = readFileSync(
    resolve(process.cwd(), '../backend/internal/stacks/data.go'),
    'utf-8',
  );
  const start = source.indexOf('var services = []Service{\n');
  if (start < 0) throw new Error('data.go: "var services = []Service{" not found');
  const end = source.indexOf('\n}\n', start);
  if (end < 0) throw new Error('data.go: the end of the services slice not found');
  // Each top-level entry opens with a line holding only "\t{"; companions sit deeper.
  const entries = source.slice(start, end).split('\n\t{\n').slice(1);
  if (entries.length < 30) throw new Error(`data.go: only ${entries.length} service entries found`);

  const names: string[] = [];
  for (const entry of entries) {
    const name = entry.match(/^\t\tName: "([^"]+)"/m)?.[1];
    if (!name) throw new Error(`data.go: an entry without a Name:\n${entry.slice(0, 200)}`);
    if (!/\bStateful: true\b/.test(entry)) continue;
    names.push(name);
    const aliases = entry.match(/^\t\tName: "[^"]+", Aliases: \[\]string\{([^}]*)\}/m)?.[1];
    if (/\bAliases:/.test(entry) && aliases === undefined) {
      throw new Error(`data.go: Aliases of ${name} are not on its Name line`);
    }
    for (const alias of aliases?.matchAll(/"([^"]+)"/g) ?? []) names.push(alias[1]);
  }
  return names;
}

describe('holds data', () => {
  it('knows exactly the Stateful services of the registry and their aliases', () => {
    const registry = statefulNamesInRegistry();
    expect(registry.length).toBeGreaterThan(0);
    expect([...STATEFUL_SERVICE_NAMES].sort()).toEqual([...registry].sort());
  });

  it('follows the explicit choice, then the service, then the guest type', () => {
    expect(guestHoldsData({ name: 'pihole', type: 'container' })).toBe(true);
    expect(guestHoldsData({ name: 'Gatus', type: 'container' })).toBe(false);
    expect(guestHoldsData({ name: 'web01', type: 'vm' })).toBe(true);
    expect(guestHoldsData({ name: 'Jellyfin', type: 'container', details: { holds_data: false } })).toBe(false);
  });
});
