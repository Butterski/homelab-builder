import type { HardwareNode } from '../../../types';

/** Whether a device routes for a network: a router, a firewall or a NAT gateway. */
export function isGatewayNode(node: HardwareNode): boolean {
  return (
    node.type === 'router' ||
    node.type === 'firewall' ||
    !!node.details?.routing_enabled ||
    !!node.details?.nat_enabled ||
    !!node.details?.dhcp_enabled ||
    !!node.details?.lan_gateway_ip
  );
}
