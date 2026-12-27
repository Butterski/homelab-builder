import { expect, test } from '@playwright/test';
import { card, prime } from './helpers';

test.beforeEach(async ({ request }) => {
  await prime(request);
});

test('a new project saves what is drawn and keeps it after a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project', exact: true }).first().click();
  await page.getByLabel('Project Name').fill('E2E save');
  await page.getByRole('button', { name: 'Create Project' }).click();
  await page.waitForURL(/\/builder\/[0-9a-f-]{36}/);

  await page.getByRole('button', { name: 'Add Router to canvas' }).click();
  const saved = page.waitForResponse(
    response =>
      response.request().method() === 'PUT' &&
      /\/api\/builds\/[^/]+\/topology$/.test(response.url()) &&
      response.ok(),
  );
  await page.getByRole('button', { name: 'Add Switch to canvas' }).click();
  await saved;

  const chip = page.locator('.builder-project-title [role=status]');
  await expect(chip).toHaveText('Saved');

  await page.reload();
  await expect(card(page, 'New router')).toBeVisible();
  await expect(card(page, 'New switch')).toBeVisible();
});
