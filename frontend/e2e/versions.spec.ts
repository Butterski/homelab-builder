import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { card, createBuild, prime, saveTopology } from './helpers';

test.beforeEach(async ({ request }) => {
  await prime(request);
});

async function openHistory(page: Page) {
  await page.getByTitle('Project menu').click();
  await page.getByRole('menuitem', { name: 'History' }).click();
  return page.getByRole('dialog', { name: 'Version history' });
}

test('a saved version brings a deleted device back', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E versions');
  const router = randomUUID();
  const sw = randomUUID();
  const server = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: router, type: 'router', name: 'Router', x: 0, y: 0 },
      { id: sw, type: 'switch', name: 'Switch', x: 0, y: 200 },
      { id: server, type: 'server_v2', name: 'App server', x: 0, y: 400 },
    ],
    [
      { source: router, source_handle: 'eth0', target: sw, target_handle: 'target-0', type: 'ethernet' },
      { source: sw, source_handle: 'eth0', target: server, target_handle: 'target-0', type: 'ethernet' },
    ],
  );

  await page.goto(`/builder/${build.id}`);
  await expect(card(page, 'App server')).toBeVisible();

  let history = await openHistory(page);
  await history.getByLabel('Save a version').fill('Before');
  await history.getByRole('button', { name: 'Save version' }).click();
  await expect(history.getByRole('button', { name: 'Restore “Before”' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();

  const saved = page.waitForResponse(
    response =>
      response.request().method() === 'PUT' &&
      response.url().endsWith(`/api/builds/${build.id}/topology`) &&
      response.ok(),
  );
  await card(page, 'App server').click();
  await page.keyboard.press('Delete');
  await saved;
  await expect(card(page, 'App server')).toBeHidden();

  history = await openHistory(page);
  await history.getByRole('button', { name: 'Restore “Before”' }).click();
  await page
    .getByRole('dialog', { name: 'Restore “Before”?' })
    .getByRole('button', { name: 'Restore', exact: true })
    .click();

  await expect(page.getByText('Restored “Before”')).toBeVisible();
  await expect(card(page, 'App server')).toBeVisible();
});
