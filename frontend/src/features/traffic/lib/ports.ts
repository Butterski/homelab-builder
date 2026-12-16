import type { CellAllowed } from '../api/traffic';

// The port tokens of a traffic rule, read exactly as the server reads them
// (ParsePortToken in services/build_settings.go), with the same messages.

/** The most ports one allow rule may list (maxTrafficRulePorts on the server). */
export const MAX_RULE_PORTS = 32;

export type PortProto = 'tcp' | 'udp' | 'icmp';

interface PortToken {
  proto: 'any' | PortProto;
  /** 0 for any and icmp. */
  from: number;
  to: number;
}

const NUMBER = /^[+-]?\d+$/;

/** A port read as Go's strconv.Atoi reads it, or null when it is not 1 to 65535. */
function readPort(text: string): number | null {
  if (!NUMBER.test(text)) return null;
  const port = Number(text);
  return port >= 1 && port <= 65535 ? port : null;
}

/** One token, or the reason it is not one. */
function parsePortToken(raw: string): PortToken | { error: string } {
  const token = raw.trim().toLowerCase();
  if (token === 'any' || token === 'icmp') return { proto: token, from: 0, to: 0 };
  const quoted = JSON.stringify(token);
  const slash = token.indexOf('/');
  const proto = slash < 0 ? '' : token.slice(0, slash);
  if (proto !== 'tcp' && proto !== 'udp') {
    return { error: `${quoted} is not a port: use any, icmp, tcp/443, udp/53 or tcp/8000-8100` };
  }
  const ports = token.slice(slash + 1);
  const dash = ports.indexOf('-');
  const from = readPort(dash < 0 ? ports : ports.slice(0, dash));
  const to = dash < 0 ? from : readPort(ports.slice(dash + 1));
  if (from === null || to === null) {
    return { error: `${quoted}: a port is a number from 1 to 65535` };
  }
  if (to < from) return { error: `${quoted}: a range starts at the lower port` };
  return { proto, from, to };
}

function tokenText(token: PortToken): string {
  if (token.proto === 'any' || token.proto === 'icmp') return token.proto;
  return token.from === token.to
    ? `${token.proto}/${token.from}`
    : `${token.proto}/${token.from}-${token.to}`;
}

function tokenCovers(token: PortToken, proto: PortProto, port: number): boolean {
  if (token.proto === 'any') return true;
  if (token.proto === 'icmp') return proto === 'icmp';
  return token.proto === proto && port >= token.from && port <= token.to;
}

/**
 * Reads the ports of an allow rule as typed: tokens separated by commas or
 * spaces. Gives them back in the server's spelling ("TCP/0443" is "tcp/443"),
 * each once, or the first reason the list is refused.
 */
export function parsePortList(text: string): { tokens: string[] } | { error: string } {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_RULE_PORTS) {
    return { error: `an allow rule needs 1 to ${MAX_RULE_PORTS} ports` };
  }
  const tokens: string[] = [];
  for (const part of parts) {
    const parsed = parsePortToken(part);
    if ('error' in parsed) return parsed;
    if (parsed.proto === 'any' && parts.length > 1) return { error: '"any" must stand alone' };
    const spelled = tokenText(parsed);
    if (!tokens.includes(spelled)) tokens.push(spelled);
  }
  return { tokens };
}

/** Tokens in the server's spelling; unreadable ones are left out, as on the server. */
export function normalizePorts(tokens: readonly string[]): string[] {
  const out: string[] = [];
  for (const token of tokens) {
    const parsed = parsePortToken(token);
    if (!('error' in parsed)) out.push(tokenText(parsed));
  }
  return out;
}

/** Whether a cell of the matrix lets proto/port through. */
export function covers(
  cell: { allowed: CellAllowed; ports: readonly string[] },
  proto: PortProto,
  port: number,
): boolean {
  if (cell.allowed === 'all') return true;
  if (cell.allowed === 'none') return false;
  return cell.ports.some(raw => {
    const token = parsePortToken(raw);
    return !('error' in token) && tokenCovers(token, proto, port);
  });
}
