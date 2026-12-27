import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createBuild, prime, saveTopology } from './helpers';

test.beforeEach(async ({ request }) => {
  await prime(request);
});

type Bundle = { deployment: { compose: string }[] };

test('the Config Generator writes the per-host compose file and downloads the bundle', async ({
  page,
  request,
}) => {
  const build = await createBuild(request, 'E2E export');
  const router = randomUUID();
  const sw = randomUUID();
  const nas = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: router, type: 'router', name: 'Router', x: 0, y: 0 },
      { id: sw, type: 'switch', name: 'Switch', x: 0, y: 200 },
      {
        id: nas,
        type: 'nas',
        name: 'NAS',
        x: 0,
        y: 400,
        details: { cpu: 4, ram: 16, storage: 4000 },
        vms: [
          { id: randomUUID(), name: 'Jellyfin', type: 'container' },
          { id: randomUUID(), name: 'Nextcloud', type: 'container' },
        ],
      },
    ],
    [
      { source: router, source_handle: 'eth0', target: sw, target_handle: 'target-0', type: 'ethernet' },
      { source: sw, source_handle: 'eth0', target: nas, target_handle: 'target-0', type: 'ethernet' },
    ],
  );

  await page.goto('/generate');
  const generated = page.waitForResponse(
    response =>
      response.request().method() === 'POST' &&
      response.url().endsWith(`/api/builds/${build.id}/generate-config`),
  );
  await page.getByRole('combobox', { name: 'Project' }).selectOption(build.id);
  const response = await generated;
  expect(response.ok()).toBeTruthy();
  const bundle = (await response.json()) as Bundle;
  const compose = bundle.deployment.map(file => file.compose).join('\n');
  expect(compose).toContain('jellyfin/jellyfin:12.4');
  expect(compose).toContain('nextcloud-db');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the complete bundle' }).click();
  expect((await download).suggestedFilename()).toMatch(/-export\.zip$/);
});
