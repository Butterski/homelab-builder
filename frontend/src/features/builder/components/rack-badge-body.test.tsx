import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RACK_BADGE_MAX_PX, rackBadgeRoomForName } from '../lib/cable-path';
import { RackBadgeBody } from './rack-badge-body';

const vlan = { key: 'vlan', text: '· VLAN 20', className: 'text-muted-foreground' };

describe('RackBadgeBody', () => {
  it('shortens only the far device\'s name: the speed and the VLAN stay whole, the title holds everything', () => {
    render(
      <RackBadgeBody lead={<span>1 GbE</span>} leadText="1 GbE" leadIcon={false} name="pve1 - Dell R730xd with 24 bays" tail={[vlan]} />,
    );
    const badge = screen.getByTitle('1 GbE · pve1 - Dell R730xd with 24 bays · VLAN 20');
    expect(badge.style.maxWidth).toBe(`${RACK_BADGE_MAX_PX}px`);
    // The name is the one part that may shrink, with an ellipsis.
    const name = screen.getByText('· pve1 - Dell R730xd with 24 bays');
    expect(name.className).toMatch(/\bmin-w-0\b/);
    expect(name.className).toMatch(/\boverflow-hidden\b/);
    expect(name.className).toMatch(/\btext-ellipsis\b/);
    // Speed and VLAN never shrink, and their text is whole.
    const vlanPart = screen.getByText('· VLAN 20');
    expect(vlanPart.className).toMatch(/\bflex-none\b/);
    expect(vlanPart.className).not.toMatch(/overflow-hidden|text-ellipsis/);
    expect(screen.getByText('1 GbE').parentElement?.className).toMatch(/\bflex-none\b/);
    expect(badge.className).not.toMatch(/overflow-hidden|text-ellipsis/);
  });

  it('leaves the name out when the speed and the VLAN alone fill the badge, rather than cutting the VLAN', () => {
    const tail = [
      { key: 'vlan', text: '· VLAN 10, 20, 30, 40, 50 · trunk' },
      { key: 'bond', text: '· bond0 · LACP' },
    ];
    expect(rackBadgeRoomForName('10 GbE', false, tail.map(part => part.text))).toBe(false);
    render(<RackBadgeBody lead={<span>10 GbE</span>} leadText="10 GbE" leadIcon={false} name="Core switch" tail={tail} />);
    const badge = screen.getByTitle('10 GbE · Core switch · VLAN 10, 20, 30, 40, 50 · trunk · bond0 · LACP');
    expect(screen.queryByText(/Core switch/)).toBeNull();
    // No cap: the badge grows to keep the VLAN whole.
    expect(badge.style.maxWidth).toBe('');
    expect(screen.getByText('· VLAN 10, 20, 30, 40, 50 · trunk')).toBeTruthy();
  });

  it('has room for a name while five of its characters fit beside the rest', () => {
    // 118 px inside the frame, 5.4 px a character: "1 GbE" (27) + 4 + "· VLAN 20" (48.6)
    // leaves 38.4 px, and a name takes 4 + 27; one character more leaves too little.
    expect(rackBadgeRoomForName('1 GbE', false, ['· VLAN 20'])).toBe(true);
    expect(rackBadgeRoomForName('1 GbE', false, ['· VLAN 2030'])).toBe(false);
  });
});
