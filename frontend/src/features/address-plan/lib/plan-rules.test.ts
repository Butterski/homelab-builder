import { describe, expect, it } from 'vitest';
import { addressAt, parseSubnet } from './ipv4';
import { prunePlan, readDhcpRange, readLayout, readReservation } from './plan-rules';

const lan = parseSubnet('192.168.1.0/24');

describe('parseSubnet', () => {
  it('reads a gateway with a dotted mask as its network', () => {
    const subnet = parseSubnet('10.0.5.1/255.255.254.0');
    expect(subnet && addressAt(subnet, 1)).toBe('10.0.4.1');
    expect(subnet && addressAt(subnet, 511)).toBeNull();
  });
});

describe('readLayout', () => {
  const draft = (
    ranges: Record<string, { start: string; end: string }>,
    host = { start: '', block: '' },
  ) => ({
    ranges,
    hostStart: host.start,
    hostBlock: host.block,
  });

  it('keeps an open-ended range and leaves out empty rows', () => {
    const { value, errors } = readLayout(
      draft({ switch: { start: '10', end: '' }, access_point: { start: '', end: '' } }),
      lan,
    );
    expect(errors).toEqual({});
    expect(value).toEqual({ ranges: { switch: { start: 10, end: 0 } } });
  });

  it('refuses offsets beyond the limits and the subnet', () => {
    const { errors } = readLayout(
      draft(
        { switch: { start: '0', end: '' }, modem: { start: '250', end: '300' } },
        { start: '', block: '300' },
      ),
      lan,
    );
    expect(errors).toEqual({
      switch: 'Start is 1 to 65534',
      modem: 'Outside the subnet',
      host_block: 'A block is 1 to 256 addresses',
    });
  });
});

describe('readDhcpRange', () => {
  it('gives back the computed pool when both fields are empty', () => {
    expect(readDhcpRange('', '', lan, '192.168.1.1')).toEqual({ value: {} });
  });

  it('refuses a range that holds the gateway or runs backwards', () => {
    const range = (start: string, end: string) => readDhcpRange(start, end, lan, '192.168.1.1');
    expect(range('192.168.1.1', '192.168.1.50')).toEqual({
      error: 'The range holds the gateway 192.168.1.1',
    });
    expect(range('192.168.1.90', '192.168.1.50')).toEqual({
      error: 'The first address comes after the last',
    });
    expect(range('192.168.1.50', '192.168.1.255')).toEqual({
      error: 'Both addresses must be usable addresses of the subnet',
    });
  });
});

describe('readReservation', () => {
  const network = {
    subnet: lan,
    gateway: '192.168.1.1',
    pool: null,
    reservations: [{ ip: '192.168.1.40', label: 'Printer' }],
  };

  it('refuses an address reserved already and a label that is too long', () => {
    expect(readReservation('192.168.1.40', 'Plug', network)).toEqual({
      error: 'That address is reserved already',
    });
    expect(readReservation('192.168.1.41', 'x'.repeat(65), network)).toHaveProperty('error');
    expect(readReservation('192.168.1.1', 'Plug', network)).toEqual({
      error: 'That is the gateway',
    });
  });
});

describe('prunePlan', () => {
  it('drops a half DHCP range and empty lists, and nothing left is no plan', () => {
    expect(prunePlan({ dhcp_start: '192.168.1.50', ranges: {}, reservations: [] })).toBeNull();
    expect(prunePlan({ host_block: 8, reservations: [] })).toEqual({ host_block: 8 });
  });
});
