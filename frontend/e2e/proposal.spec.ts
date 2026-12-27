import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { card, createBuild, createToken, prime, proposeOverMcp, saveTopology } from './helpers';

test.beforeEach(async ({ request }) => {
  await prime(request);
});

test('a proposal sent over MCP is applied from the review bar', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E proposal');
  const router = randomUUID();
  const sw = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: router, type: 'router', name: 'Router', x: 0, y: 0 },
      { id: sw, type: 'switch', name: 'Switch', x: 0, y: 200 },
    ],
    [{ source: router, source_handle: 'eth0', target: sw, target_handle: 'target-0', type: 'ethernet' }],
  );

  const token = await createToken(request);
  const proposalId = await proposeOverMcp(request, token, build.id, [
    { op: 'add_node', ref: 'nas', type: 'nas', name: 'Backup NAS' },
    { op: 'connect', source: 'Switch', target: 'nas' },
  ]);

  await page.goto(`/builder/${build.id}?proposal=${proposalId}`);
  const review = page.getByRole('region', { name: 'Proposal review' });
  await review.getByRole('button', { name: 'Apply', exact: true }).click();

  await expect(page.getByText('Proposal applied')).toBeVisible();
  await expect(card(page, 'Backup NAS')).toBeVisible();

  const response = await request.get(`/api/builds/${build.id}`);
  expect(response.ok()).toBeTruthy();
  const saved = (await response.json()) as { nodes: unknown[] };
  expect(saved.nodes).toHaveLength(3);
});
