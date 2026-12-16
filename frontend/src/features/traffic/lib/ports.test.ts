import { describe, expect, it } from 'vitest';
import { covers, parsePortList } from './ports';

describe('parsePortList', () => {
  it.each([
    ['any', ['any']],
    ['icmp', ['icmp']],
    ['tcp/443', ['tcp/443']],
    ['udp/1000-2000', ['udp/1000-2000']],
    [' TCP/443, udp/53  icmp ', ['tcp/443', 'udp/53', 'icmp']],
    ['tcp/0443,tcp/443', ['tcp/443']],
  ])('reads %j', (text, tokens) => {
    expect(parsePortList(text)).toEqual({ tokens });
  });

  it.each([
    ['tcp/0', '"tcp/0": a port is a number from 1 to 65535'],
    ['tcp/70000', '"tcp/70000": a port is a number from 1 to 65535'],
    ['tcp/80-', '"tcp/80-": a port is a number from 1 to 65535'],
    ['tcp/9-3', '"tcp/9-3": a range starts at the lower port'],
    ['http/80', '"http/80" is not a port: use any, icmp, tcp/443, udp/53 or tcp/8000-8100'],
    ['443', '"443" is not a port: use any, icmp, tcp/443, udp/53 or tcp/8000-8100'],
    ['', 'an allow rule needs 1 to 32 ports'],
    [' , ', 'an allow rule needs 1 to 32 ports'],
    ['any, tcp/443', '"any" must stand alone'],
  ])('refuses %j', (text, error) => {
    expect(parsePortList(text)).toEqual({ error });
  });

  it('refuses more than 32 ports', () => {
    const text = Array.from({ length: 33 }, (_, i) => `tcp/${i + 1}`).join(',');
    expect(parsePortList(text)).toEqual({ error: 'an allow rule needs 1 to 32 ports' });
  });
});

describe('covers', () => {
  const ports = (list: string[]) => ({ allowed: 'ports' as const, ports: list });

  it('lets everything through an open cell and nothing through a closed one', () => {
    expect(covers({ allowed: 'all', ports: [] }, 'udp', 53)).toBe(true);
    expect(covers({ allowed: 'none', ports: [] }, 'icmp', 0)).toBe(false);
  });

  it('matches protocol and port range', () => {
    const cell = ports(['tcp/8000-8100', 'udp/53']);
    expect(covers(cell, 'tcp', 8000)).toBe(true);
    expect(covers(cell, 'tcp', 8100)).toBe(true);
    expect(covers(cell, 'tcp', 8101)).toBe(false);
    expect(covers(cell, 'udp', 8050)).toBe(false);
    expect(covers(cell, 'udp', 53)).toBe(true);
    expect(covers(cell, 'tcp', 53)).toBe(false);
  });

  it('reads icmp as icmp only and any as everything', () => {
    expect(covers(ports(['icmp']), 'icmp', 0)).toBe(true);
    expect(covers(ports(['icmp']), 'tcp', 443)).toBe(false);
    expect(covers(ports(['any']), 'udp', 53)).toBe(true);
  });
});
