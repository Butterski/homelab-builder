import { describe, expect, it } from 'vitest';
import type { VirtualMachine } from '../../../types';
import { deviceKind } from './device-categories';
import { panelCard, type PanelDevice } from './panel-card';

const device = (type: PanelDevice['type'], details: PanelDevice['details'] = {}, extra: Partial<PanelDevice> = {}): PanelDevice => ({
  type,
  ip: '192.168.1.20',
  details,
  ...extra,
});
const guests = (count: number): VirtualMachine[] =>
  Array.from({ length: count }, (_, i) => ({ id: `g${i}`, name: `guest-${i}`, type: 'vm', cpu_cores: 2, ram_mb: 4096, status: 'running' }) as VirtualMachine);

describe('what a front panel says', () => {
  it('names a device by its model, or by what it is', () => {
    expect(panelCard(device('switch', { model: 'USW-Pro-24' }))).toMatchObject({ model: 'USW-Pro-24', namesKind: false });
    expect(panelCard(device('pc'))).toMatchObject({ model: '', namesKind: true });
    expect(deviceKind('device', { category: 'camera' })).toBe('Camera');
    expect(deviceKind('minipc', {})).toBe('Mini PC');
  });

  it('shows the address, the mode that has none, or that there is none', () => {
    expect(panelCard(device('pc')).address).toBe('192.168.1.20');
    expect(panelCard(device('pc', { address_mode: 'dhcp' })).address).toBe('DHCP');
    expect(panelCard(device('pc', {}, { ip: '' })).address).toBe('No address');
    expect(panelCard(device('ups')).address).toBe('');
  });

  it('gives a host without guests its size, and one with guests its load', () => {
    const size = { cpu: 8, ram: 32, storage: 1000 };
    expect(panelCard(device('server_v2', size)).figures).toBe('8 cores · 32 GB RAM · 1 TB');
    const loaded = panelCard(device('server_v2', size, { vms: guests(5) }));
    expect(loaded.figures).toBe('');
    expect(loaded.meters.map(meter => [meter.name, meter.text])).toEqual([
      ['CPU', '10 of 8'],
      ['RAM', '20 GB of 32 GB'],
      ['Disk', '50 GB of 1 TB'],
    ]);
    expect(loaded.meters[0].part).toBeGreaterThan(1);
  });

  it('keeps what only a card shows: PoE, power, seats, roles, pools, the provider, notes and parts', () => {
    expect(panelCard(device('switch', { poe_budget_w: 400, poe_load: { load_w: 46, ports: 6 } as never })).figures).toBe('PoE 46 of 400 W');
    expect(
      panelCard(device('ups', { power_load: { load_w: 320, capacity_w: 900, sockets_used: 5, sockets: 8, runtime_min: 41 } as never })).figures,
    ).toBe('320 of 900 W · 5 of 8 sockets · ~41 min');
    expect(panelCard(device('lan_table', { seats: 12, switch_ports: 16 })).figures).toBe('12 seats · 16 ports 1 GbE');
    expect(
      panelCard(
        device('router', { nat_enabled: true, lan_gateway_ip: '10.0.0.1', dhcp_pool: { start: '10.0.0.50', end: '10.0.0.135', size: 86, clients: 3 } }),
      ).network,
    ).toBe('NAT · LAN 10.0.0.1 · DHCP .50–.135');
    expect(panelCard(device('modem', { uplink_down_mbps: 1000, uplink_up_mbps: 300 }), { isLine: true }).figures).toContain('1000/300 Mbit/s');
    const noted = panelCard(device('pc', { notes: 'Behind the TV\nReplace the fan' }, { internal_components: [{ id: 'c', type: 'gpu', name: 'RTX 4090' }] as never }));
    expect([noted.notes, noted.noteLines, noted.parts]).toEqual(['Behind the TV\nReplace the fan', 2, 'RTX 4090']);
  });
});

describe('the size of a front panel', () => {
  it('grows by what it shows, and shrinks by what is hidden', () => {
    const host = device('server_v2', { cpu: 8, ram: 32 }, { vms: guests(3) });
    const whole = panelCard(host);
    expect(whole.height - panelCard({ ...host, vms: guests(2) }).height).toBe(16);
    expect(panelCard(host, { hidden: ['guests'] })).toMatchObject({ guests: [], more: 0, height: whole.height - 15 - 3 * 16 });
    expect(panelCard(host, { hidden: ['address', 'model', 'load', 'notes', 'guests', 'ports'] }).height).toBeLessThan(70);
    expect(panelCard({ ...host, vms: guests(9) })).toMatchObject({ more: 4 });
  });

  it('is wide enough for its ports', () => {
    expect(panelCard(device('pc')).width).toBe(232);
    const many = panelCard(device('switch', { ports: 48 }));
    expect(many.width / (many.ports + 1)).toBeGreaterThanOrEqual(16);
  });

  it('has no sockets in the simple interface', () => {
    const ups = device('ups', { outlets: 8 });
    expect(panelCard(ups).sockets).toBe(8);
    expect(panelCard(ups, { simpleMode: true }).sockets).toBe(0);
  });
});
