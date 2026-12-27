import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../../types';
import type { TrafficReport } from '../../../traffic/api/traffic';
import { isPowerSource } from '../../../../lib/hardware-config';
import { isGatewayNode } from '../gateways';
import { isSecondaryHandle } from '../host-interfaces';
import { isPowerEdge, poeFeeds } from '../poe-feeds';
import { POWER_IN_PREFIX, powerHandleIndex, powerInputCount } from '../power-ports';

// What stops when one device fails: power first, then the network walk from
// the gateways and from the Internet node. Pure; the PoE feed is the rule of
// backend/internal/wiring/poe.go (PoEFeeds).

export type DnsServer = { guestId: string; hostId: string; name: string };
export type BlastInput = { nodes: HardwareNode[]; edges: Edge[]; dnsServers: DnsServer[] };
export type BlastResult = {
  failedId: string;
  /** The failed node and every node that loses power. */
  down: Set<string>;
  /** UPS units still running because power upstream of them failed. */
  onBattery: Set<string>;
  /** Powered nodes that reached a gateway before and no longer do. */
  cutOff: Set<string>;
  /** Nodes that still reach a gateway, reached the Internet node before, and no longer do. */
  noInternet: Set<string>;
  /** Guests whose host is down or cut off. */
  guestsDown: string[];
  /** There is a DNS server and every one is on a host that is down or cut off. */
  dnsLost: boolean;
  impact: number;
};
export type Spof = { nodeId: string; name: string; impact: number; result: BlastResult };

const SPOF_TYPES: Record<string, true> = Object.fromEntries(
  ['router', 'firewall', 'switch', 'access_point', 'modem', 'ups', 'pdu', 'power_outlet',
    'server', 'server_v2', 'nas', 'minipc', 'pc', 'sbc', 'vps'].map(type => [type, true]),
);

const connectionType = (edge: Edge) => (edge.data?.connection_type as string | undefined) ?? 'ethernet';

/**
 * The build as index arrays, computed once per input: power feeds, network links
 * and the walks with nothing failed. Index i is input.nodes[i].
 */
type Graph = {
  nodes: HardwareNode[];
  index: Map<string, number>;
  /** consumer -> the nodes that can feed it power (socket owners, or its PSE). */
  feeders: number[][];
  /** feeder -> the consumers it feeds. */
  feeds: number[][];
  /** Nodes powered without a planned feed: outlets, UPS units, devices with no power cable. */
  roots: number[];
  pluggedUps: number[];
  /** Per node, the neighbours the walk may enter, with whether they forward from that link. */
  next: number[][];
  forwards: boolean[][];
  /** Whether a node forwards out of each link (false on its secondary interfaces). */
  leaves: boolean[][];
  gateways: number[];
  passive: boolean[];
  internet: number;
  dnsHosts: number[];
  baseGateway: Uint8Array;
  baseInternet: Uint8Array | null;
};

function buildGraph(input: BlastInput): Graph {
  const nodes = input.nodes;
  const count = nodes.length;
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const empty = <T,>(): T[][] => Array.from({ length: count }, () => [] as T[]);
  const feeders = empty<number>();
  const next = empty<number>();
  const forwards = empty<boolean>();
  const leaves = empty<boolean>();
  /** Per node and link, whether the node's own end of the link is its uplink (target-0). */
  const uplink = empty<boolean>();

  for (const edge of input.edges) {
    const s = index.get(edge.source);
    const t = index.get(edge.target);
    if (s === undefined || t === undefined) continue;
    if (isPowerEdge(edge)) {
      // The input end is the consumer, the other end its source.
      const targetIsInput = powerHandleIndex(edge.targetHandle, POWER_IN_PREFIX) >= 0;
      const [consumer, feeder] = targetIsInput ? [t, s] : [s, t];
      if (powerInputCount(nodes[consumer].type, nodes[consumer].details) > 0) feeders[consumer].push(feeder);
      continue;
    }
    const type = connectionType(edge);
    if (type !== 'ethernet' && type !== 'wireless') continue;
    // A management port carries no traffic of the host or the network behind it.
    if (edge.sourceHandle === 'bmc' || edge.targetHandle === 'bmc') continue;
    // A host does not forward from a secondary interface: the walk may enter it there, not leave.
    // The Internet node does not join the networks cabled to it: entered, it forwards nothing.
    const sForwards = !isSecondaryHandle(edge.sourceHandle) && nodes[s].type !== 'internet';
    const tForwards = !isSecondaryHandle(edge.targetHandle) && nodes[t].type !== 'internet';
    next[s].push(t);
    forwards[s].push(tForwards);
    leaves[s].push(!isSecondaryHandle(edge.sourceHandle));
    uplink[s].push(edge.sourceHandle === 'target-0');
    next[t].push(s);
    forwards[t].push(sForwards);
    leaves[t].push(!isSecondaryHandle(edge.targetHandle));
    uplink[t].push(!edge.targetHandle || edge.targetHandle === 'target-0');
  }

  const pse = poeFeeds(nodes, input.edges);
  nodes.forEach((node, i) => {
    if (node.details?.poe_powered !== true) return;
    const feeder = pse.get(node.id);
    feeders[i] = feeder === undefined ? [] : [index.get(feeder)!];
  });

  const feeds = empty<number>();
  feeders.forEach((list, consumer) => list.forEach(feeder => feeds[feeder].push(consumer)));

  const roots: number[] = [];
  const pluggedUps: number[] = [];
  const gateways: number[] = [];
  nodes.forEach((node, i) => {
    const fed = feeders[i].length > 0;
    if (node.type === 'power_outlet' || node.type === 'ups' || !fed) roots.push(i);
    if (node.type === 'ups' && fed) pluggedUps.push(i);
    if (isGatewayNode(node)) gateways.push(i);
  });
  const internet = nodes.findIndex(node => node.type === 'internet');

  const graph: Graph = {
    nodes,
    index,
    feeders,
    feeds,
    roots,
    pluggedUps,
    next,
    forwards,
    leaves,
    gateways,
    passive: nodes.map(node => isPowerSource(node.type) || node.type === 'internet'),
    internet,
    dnsHosts: input.dnsServers.map(server => index.get(server.hostId) ?? -1),
    baseGateway: new Uint8Array(count),
    baseInternet: null,
  };
  // A gateway's uplink leads away from the networks it serves when another
  // gateway lies that way: a lab router or a server gateway on the LAN switch
  // must not keep the LAN reached when the main router fails. Decided on the
  // links as drawn, then applied, so the order of the gateways does not matter.
  const isGateway = new Uint8Array(count);
  for (const g of gateways) isGateway[g] = 1;
  const blocked: Array<[number, number]> = [];
  for (const g of gateways) {
    const without = new Uint8Array(count);
    without[g] = 1;
    for (let k = 0; k < next[g].length; k++) {
      if (!uplink[g][k] || !leaves[g][k]) continue;
      const to = next[g][k];
      let other = isGateway[to] === 1 && to !== g;
      if (!other && forwards[g][k]) {
        const seen = reach(graph, [to], without);
        other = gateways.some(o => o !== g && seen[o] === 1);
      }
      if (other) blocked.push([g, k]);
    }
  }
  for (const [g, k] of blocked) leaves[g][k] = false;

  const none = new Uint8Array(count);
  graph.baseGateway = reach(graph, gateways, none);
  graph.baseInternet = internet >= 0 ? reach(graph, [internet], none) : null;
  return graph;
}

/** 1 for every node that keeps power when `failed` fails: spread from the roots along the feeds. */
function powered(graph: Graph, failed: number): Uint8Array {
  const on = new Uint8Array(graph.nodes.length);
  const queue: number[] = [];
  for (const root of graph.roots) {
    if (root === failed) continue;
    on[root] = 1;
    queue.push(root);
  }
  for (let i = 0; i < queue.length; i++) {
    for (const consumer of graph.feeds[queue[i]]) {
      if (consumer === failed || on[consumer]) continue;
      on[consumer] = 1;
      queue.push(consumer);
    }
  }
  return on;
}

/** 1 for every node the walk reaches from `starts`; down nodes neither are reached nor forward. */
function reach(graph: Graph, starts: number[], down: Uint8Array): Uint8Array {
  const reached = new Uint8Array(graph.nodes.length);
  const expanded = new Uint8Array(graph.nodes.length);
  const queue: number[] = [];
  for (const start of starts) {
    if (down[start] || expanded[start]) continue;
    reached[start] = 1;
    expanded[start] = 1;
    queue.push(start);
  }
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i];
    const next = graph.next[at];
    for (let k = 0; k < next.length; k++) {
      const to = next[k];
      if (!graph.leaves[at][k] || down[to]) continue;
      reached[to] = 1;
      // Entered through a secondary interface: reached, but it forwards nothing from there.
      if (graph.forwards[at][k] && !expanded[to]) {
        expanded[to] = 1;
        queue.push(to);
      }
    }
  }
  return reached;
}

function radius(graph: Graph, failedId: string): BlastResult {
  const { nodes } = graph;
  const failed = graph.index.get(failedId) ?? -1;
  const on = powered(graph, failed);
  const downMask = new Uint8Array(nodes.length);
  const down = new Set<string>([failedId]);
  for (let i = 0; i < nodes.length; i++) {
    if (on[i]) continue;
    downMask[i] = 1;
    down.add(nodes[i].id);
  }

  const onBattery = new Set<string>();
  for (const ups of graph.pluggedUps) {
    if (!downMask[ups] && !graph.feeders[ups].some(feeder => on[feeder])) onBattery.add(nodes[ups].id);
  }

  const now = reach(graph, graph.gateways, downMask);
  const lostMask = new Uint8Array(downMask);
  const cutOff = new Set<string>();
  for (let i = 0; i < nodes.length; i++) {
    if (!graph.baseGateway[i] || graph.passive[i] || downMask[i] || now[i]) continue;
    lostMask[i] = 1;
    cutOff.add(nodes[i].id);
  }

  const noInternet = new Set<string>();
  if (graph.baseInternet) {
    const after = reach(graph, [graph.internet], downMask);
    for (let i = 0; i < nodes.length; i++) {
      if (!graph.baseInternet[i] || graph.passive[i] || after[i] || lostMask[i] || !now[i]) continue;
      noInternet.add(nodes[i].id);
    }
  }

  const guestsDown: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (lostMask[i]) for (const vm of nodes[i].vms ?? []) guestsDown.push(vm.id);
  }
  const dnsLost = graph.dnsHosts.length > 0 && graph.dnsHosts.every(host => host >= 0 && lostMask[host] === 1);
  const impact = down.size - 1 + cutOff.size + guestsDown.length + (dnsLost ? 1 : 0);
  return { failedId, down, onBattery, cutOff, noInternet, guestsDown, dnsLost, impact };
}

export function blastRadius(input: BlastInput, failedId: string): BlastResult {
  return radius(buildGraph(input), failedId);
}

/**
 * The impact of one failure, counted as `radius` counts it, without building
 * its sets or walking from the Internet node (which adds nothing to it).
 */
function impactOf(graph: Graph, failed: number): number {
  const count = graph.nodes.length;
  const on = powered(graph, failed);
  const lost = new Uint8Array(count);
  let impact = 0;
  for (let i = 0; i < count; i++) {
    if (on[i]) continue;
    lost[i] = 1;
    if (i !== failed) impact++;
  }
  const now = reach(graph, graph.gateways, lost);
  for (let i = 0; i < count; i++) {
    if (!graph.baseGateway[i] || graph.passive[i] || lost[i] || now[i]) continue;
    lost[i] = 1;
    impact++;
  }
  for (let i = 0; i < count; i++) {
    if (lost[i]) impact += graph.nodes[i].vms?.length ?? 0;
  }
  if (graph.dnsHosts.length > 0 && graph.dnsHosts.every(host => host >= 0 && lost[host] === 1)) impact++;
  return impact;
}

/**
 * The dominator tree of the walk with nothing failed. Every node is two
 * vertices, reached (2i) and expanded (2i + 1), under one root joined to the
 * gateways: a link the walk may take leads to the far node's reached vertex,
 * and to its expanded vertex when the far node forwards from it. When a failure
 * takes only the failed node down, the nodes it cuts off are exactly the
 * reached vertices its expanded vertex dominates. Cooper, Harvey and Kennedy's
 * iterative algorithm; `post` is the DFS postorder, in which every vertex comes
 * after the vertices it dominates.
 */
function walkDominators(graph: Graph): { idom: Int32Array; postOrder: number[] } {
  const count = graph.nodes.length;
  const root = 2 * count;
  const succ: number[][] = Array.from({ length: root + 1 }, () => []);
  for (const g of graph.gateways) succ[root].push(2 * g + 1);
  for (let u = 0; u < count; u++) {
    const out = succ[2 * u + 1];
    out.push(2 * u);
    const next = graph.next[u];
    for (let k = 0; k < next.length; k++) {
      if (!graph.leaves[u][k]) continue;
      out.push(2 * next[k]);
      if (graph.forwards[u][k]) out.push(2 * next[k] + 1);
    }
  }

  const post = new Int32Array(root + 1).fill(-1);
  const postOrder: number[] = [];
  const visited = new Uint8Array(root + 1);
  const cursor = new Int32Array(root + 1);
  const stack = [root];
  visited[root] = 1;
  while (stack.length > 0) {
    const v = stack[stack.length - 1];
    if (cursor[v] < succ[v].length) {
      const w = succ[v][cursor[v]++];
      if (!visited[w]) {
        visited[w] = 1;
        stack.push(w);
      }
      continue;
    }
    stack.pop();
    post[v] = postOrder.length;
    postOrder.push(v);
  }

  const preds: number[][] = Array.from({ length: root + 1 }, () => []);
  for (const v of postOrder) for (const w of succ[v]) preds[w].push(v);
  const idom = new Int32Array(root + 1).fill(-1);
  idom[root] = root;
  const intersect = (a: number, b: number) => {
    while (a !== b) {
      while (post[a] < post[b]) a = idom[a];
      while (post[b] < post[a]) b = idom[b];
    }
    return a;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (let k = postOrder.length - 2; k >= 0; k--) {
      const b = postOrder[k];
      let next = -1;
      for (const p of preds[b]) {
        if (idom[p] !== -1) next = next === -1 ? p : intersect(p, next);
      }
      if (idom[b] !== next) {
        idom[b] = next;
        changed = true;
      }
    }
  }
  return { idom, postOrder };
}

/** The devices whose failure stops at least two others, worst first. */
export function singlePointsOfFailure(input: BlastInput, limit = 10): Spof[] {
  const graph = buildGraph(input);
  const count = graph.nodes.length;
  const root = 2 * count;
  const allPowered = powered(graph, -1).every(value => value === 1);
  const { idom, postOrder } = walkDominators(graph);

  // What a cut-off node adds to the impact, summed up the dominator tree.
  const vmsOf = (i: number) => graph.nodes[i].vms?.length ?? 0;
  const dnsOf = new Int32Array(count);
  for (const host of graph.dnsHosts) if (host >= 0) dnsOf[host]++;
  const counts = (i: number) => (graph.baseGateway[i] && !graph.passive[i] ? 1 : 0);
  const cut = new Int32Array(root + 1);
  const cutGuests = new Int32Array(root + 1);
  const cutDns = new Int32Array(root + 1);
  for (const v of postOrder) {
    if (v !== root && v % 2 === 0 && counts(v / 2)) {
      cut[v] += 1;
      cutGuests[v] += vmsOf(v / 2);
      cutDns[v] += dnsOf[v / 2];
    }
    if (v === root) continue;
    cut[idom[v]] += cut[v];
    cutGuests[idom[v]] += cutGuests[v];
    cutDns[idom[v]] += cutDns[v];
  }
  const dnsKnown = graph.dnsHosts.length > 0 && graph.dnsHosts.every(host => host >= 0);

  const ranked: { index: number; impact: number }[] = [];
  graph.nodes.forEach((node, i) => {
    if (!SPOF_TYPES[node.type]) return;
    let impact: number;
    if (allPowered && graph.feeds[i].length === 0) {
      // Only the node itself goes down: it cuts off what its expanded vertex dominates, itself excepted.
      const expanded = 2 * i + 1;
      let at = 2 * i;
      while (at !== expanded && at !== root && at !== -1) at = idom[at];
      const self = at === expanded && counts(i) ? 1 : 0;
      const dominates = idom[expanded] !== -1;
      const cutNodes = dominates ? cut[expanded] - self : 0;
      const cutVms = dominates ? cutGuests[expanded] - self * vmsOf(i) : 0;
      const lostDns = dnsOf[i] + (dominates ? cutDns[expanded] - self * dnsOf[i] : 0);
      impact = cutNodes + vmsOf(i) + cutVms + (dnsKnown && lostDns === graph.dnsHosts.length ? 1 : 0);
    } else {
      impact = impactOf(graph, i);
    }
    if (impact >= 2) ranked.push({ index: i, impact });
  });
  ranked.sort((a, b) => b.impact - a.impact || graph.nodes[a.index].name.localeCompare(graph.nodes[b.index].name));
  return ranked.slice(0, limit).map(({ index }) => {
    const node = graph.nodes[index];
    const result = radius(graph, node.id);
    return { nodeId: node.id, name: node.name, impact: result.impact, result };
  });
}

/** The guests that answer DNS: zone services whose ports include udp/53. */
export function dnsServersFrom(report: TrafficReport | undefined): DnsServer[] {
  if (!report) return [];
  const seen = new Set<string>();
  const servers: DnsServer[] = [];
  for (const zone of report.zones) {
    for (const service of zone.services) {
      if (!service.ports.includes('udp/53') || seen.has(service.guest_id)) continue;
      seen.add(service.guest_id);
      servers.push({ guestId: service.guest_id, hostId: service.host_id, name: service.name });
    }
  }
  return servers;
}

/** The sentence of the failure bar: what stops when one device fails. */
export function blastSentence(result: BlastResult, nameOf: (id: string) => string): string {
  const parts = [
    [result.down.size - 1, 'devices stop'],
    [result.cutOff.size, 'lose the network'],
    [result.noInternet.size, 'lose the Internet'],
    [result.guestsDown.length, 'guests stop'],
  ] as const;
  const said = parts.filter(([count]) => count > 0).map(([count, text]) => `${count} ${text}`);
  let sentence = `If ${nameOf(result.failedId)} fails: ${said.length ? said.join(', ') : 'nothing else stops'}.`;
  if (result.dnsLost) sentence += ' Names stop resolving.';
  if (result.onBattery.size) sentence += ` ${[...result.onBattery].map(nameOf).join(', ')} run on battery.`;
  return sentence;
}
