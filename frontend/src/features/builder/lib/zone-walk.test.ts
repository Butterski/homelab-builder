import { describe, expect, it } from 'vitest';
import { walkZone } from './zone-walk';

const edges = [
  { source: 'router', target: 'switchA' },
  { source: 'switchA', target: 'nas' },
  // The NAS's second NIC on another network's switch.
  { source: 'switchB', target: 'nas', targetHandle: 'nic-1' },
  { source: 'switchB', target: 'pc' },
];
const edgesOf = (id: string) => edges.filter(edge => edge.source === id || edge.target === id);
const all = () => true;

describe('walkZone', () => {
  it('does not cross a host from its uplink to a secondary interface', () => {
    expect([...walkZone(['router'], edgesOf, all, all)].sort()).toEqual(['nas', 'router', 'switchA']);
  });

  it('holds a host entered on a secondary interface without walking past it', () => {
    expect([...walkZone(['switchB'], edgesOf, all, all)].sort()).toEqual(['nas', 'pc', 'switchB']);
  });
});
