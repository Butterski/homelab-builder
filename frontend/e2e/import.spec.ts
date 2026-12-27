import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { card, createBuild, prime, saveTopology } from './helpers';

test.beforeEach(async ({ request }) => {
  await prime(request);
});

const scan = readFileSync(new URL('./fixtures/scan.xml', import.meta.url), 'utf-8');

test('devices from a pasted nmap scan arrive through a reviewed proposal', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E import');
  const router = randomUUID();
  const sw = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: router, type: 'router', name: 'Router', x: 0, y: 0, ip: '192.168.1.1' },
      { id: sw, type: 'switch', name: 'Switch', x: 0, y: 200 },
    ],
    [{ source: router, source_handle: 'eth0', target: sw, target_handle: 'target-0', type: 'ethernet' }],
  );

  await page.goto(`/builder/${build.id}`);
  await expect(card(page, 'Switch')).toBeVisible();

  await page.getByTitle('Project menu').click();
  await page.getByRole('menuitem', { name: 'Import devices…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import devices' });
  await dialog.getByRole('tab', { name: 'nmap scan' }).click();
  await dialog.getByLabel('Scan output (XML)').fill(scan);
  await dialog.getByRole('button', { name: 'Create a proposal' }).click();

  const review = page.getByRole('region', { name: 'Proposal review' });
  await review.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByText('Proposal applied')).toBeVisible();

  await expect(card(page, 'raspberrypi')).toBeVisible();
  await expect(card(page, 'nas')).toBeVisible();
});
