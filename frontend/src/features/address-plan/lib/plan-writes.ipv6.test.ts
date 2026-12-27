import { describe, expect, it } from 'vitest';
import { withLiveSubnets } from './plan-writes';

describe('withLiveSubnets', () => {
  it('drops the subnet ids of networks the plan no longer has', () => {
    const settings = { enabled: true, prefix: 'fd00::/48', subnets: { lan: 1, gone: 2 } };
    expect(withLiveSubnets(settings, ['lan'])).toEqual({ enabled: true, prefix: 'fd00::/48', subnets: { lan: 1 } });
    expect(withLiveSubnets(settings, [])).toEqual({ enabled: true, prefix: 'fd00::/48' });
  });
});
