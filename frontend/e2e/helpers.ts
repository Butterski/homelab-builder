import { readFileSync } from 'node:fs';
import {
  expect,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from '@playwright/test';

// The stack runs without a login: every request is the local admin, which the
// backend creates on the first request it sees.

const APP_VERSION: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
).version;

export type NodeInput = {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  ip?: string;
  /** The rack a device is mounted in. */
  parent_id?: string;
  details?: Record<string, unknown>;
  vms?: GuestInput[];
};

/** A node as the API returns it. */
export type SavedNode = {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  parent_id?: string | null;
  details?: Record<string, unknown> | null;
};

export type GuestInput = {
  id: string;
  name: string;
  type: 'vm' | 'container' | 'lxc' | 'other';
  cpu_cores?: number;
  ram_mb?: number;
  status?: string;
  details?: Record<string, unknown>;
};

export type EdgeInput = {
  source: string;
  source_handle: string;
  target: string;
  target_handle: string;
  type: 'ethernet' | 'wireless' | 'vpn' | 'power';
};

export type BuildRef = { id: string; name: string; revision: number };

async function ok<T>(response: APIResponse, what: string): Promise<T> {
  if (!response.ok()) {
    throw new Error(`${what}: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/**
 * Signs in as the local admin, switches to the full interface (new accounts
 * start in simple mode, which hides import and other controls) and marks the
 * running release as seen, so the What's new dialog does not cover the page.
 */
export async function prime(request: APIRequestContext): Promise<void> {
  await ok(await request.get('/auth/me'), 'GET /auth/me');
  await ok(
    await request.put('/auth/preferences', { data: { preferences: { interface_mode: 'full' } } }),
    'PUT /auth/preferences',
  );
  const seen = await request.post('/api/whats-new/seen', { data: { version: APP_VERSION } });
  if (!seen.ok()) throw new Error(`POST /api/whats-new/seen: ${seen.status()} ${await seen.text()}`);
}

export async function createBuild(request: APIRequestContext, name: string): Promise<BuildRef> {
  const build = await ok<BuildRef>(await request.post('/api/builds', { data: { name } }), 'POST /api/builds');
  return { id: build.id, name: build.name, revision: build.revision };
}

/** Saves a whole topology through the atomic endpoint; returns the new revision. */
export async function saveTopology(
  request: APIRequestContext,
  id: string,
  revision: number,
  nodes: NodeInput[],
  edges: EdgeInput[],
): Promise<number> {
  const current = await ok<{ name: string }>(await request.get(`/api/builds/${id}`), 'GET build');
  const body = {
    name: current.name,
    revision,
    services: [],
    edges,
    nodes: nodes.map(node => ({
      power_draw: 0,
      details: {},
      internal_components: [],
      ...node,
      vms: (node.vms ?? []).map(vm => ({ status: 'running', cpu_cores: 1, ram_mb: 1024, details: {}, ...vm })),
    })),
  };
  const saved = await ok<{ build: { revision: number } }>(
    await request.put(`/api/builds/${id}/topology`, { data: body }),
    'PUT topology',
  );
  return saved.build.revision;
}

/** The saved build with its nodes. */
export async function getBuild(
  request: APIRequestContext,
  id: string,
): Promise<{ id: string; revision: number; nodes: SavedNode[] }> {
  return ok(await request.get(`/api/builds/${id}`), 'GET build');
}

/** A personal access token that may propose changes over MCP. */
export async function createToken(request: APIRequestContext): Promise<string> {
  const created = await ok<{ token: string }>(
    await request.post('/api/tokens', { data: { name: `e2e ${Date.now()}`, scope: 'propose' } }),
    'POST /api/tokens',
  );
  return created.token;
}

/** Calls propose_changes over MCP and returns the proposal id. */
export async function proposeOverMcp(
  request: APIRequestContext,
  token: string,
  buildId: string,
  operations: Record<string, unknown>[],
): Promise<string> {
  const response = await request.post('/mcp', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json, text/event-stream',
    },
    data: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'propose_changes',
        arguments: { build_id: buildId, summary: 'End-to-end test proposal', operations },
      },
    },
  });
  const body = await ok<{
    error?: { message: string };
    result?: {
      isError?: boolean;
      content?: { text?: string }[];
      structuredContent?: { proposal_id?: string };
    };
  }>(response, 'POST /mcp');
  if (body.error) throw new Error(`propose_changes: ${body.error.message}`);
  const result = body.result;
  expect(result?.isError, result?.content?.map(c => c.text).join('\n')).toBeFalsy();
  const proposalId = result?.structuredContent?.proposal_id;
  if (!proposalId) throw new Error(`propose_changes returned no proposal id: ${JSON.stringify(body)}`);
  return proposalId;
}

/**
 * The card of a device on the canvas, by its whole name. Cards capitalise the
 * words of a name ("New router" shows as "New Router"), so case is ignored.
 */
export function card(page: Page, name: string): Locator {
  const whole = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  return page.locator('.react-flow__node').filter({ has: page.getByText(whole) }).first();
}
