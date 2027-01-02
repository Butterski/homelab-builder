import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createBuild, prime, saveTopology } from './helpers';

const [ROUTER, SWITCH, DESK] = [randomUUID(), randomUUID(), randomUUID()];

test.beforeEach(async ({ request }) => {
  await prime(request);
});

/** A router over a switch, and a PC that stands off to the side, so its cable has a level run to pull. */
async function openNetwork(page: Page): Promise<string> {
  const build = await createBuild(page.request, 'E2E cables');
  await saveTopology(
    page.request,
    build.id,
    build.revision,
    [
      { id: ROUTER, type: 'router', name: 'Edge', x: 400, y: 0 },
      { id: SWITCH, type: 'switch', name: 'Core', x: 400, y: 240 },
      { id: DESK, type: 'pc', name: 'Desk', x: 800, y: 560 },
    ],
    [
      { source: ROUTER, source_handle: 'eth0', target: SWITCH, target_handle: 'target-0', type: 'ethernet' },
      { source: SWITCH, source_handle: 'eth1', target: DESK, target_handle: 'target-0', type: 'ethernet' },
    ],
  );
  await page.goto(`/builder/${build.id}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  return build.id;
}

const cableTo = (page: Page, handle: string) => page.locator(`.cable-hit[data-cable="${SWITCH}:eth1>${handle}"]`);

test('a cable pulled out of the way stays there, and finds its own way again when asked to', async ({ page }) => {
  const id = await openNetwork(page);
  const cable = cableTo(page, `${DESK}:target-0`);
  const shape = () => cable.getAttribute('d');
  await expect.poll(shape).toBeTruthy();
  // The view is fitted a moment after the cards are measured.
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  await page.waitForTimeout(800);
  const straight = await shape();

  await cable.click();
  await expect(page.getByRole('button', { name: 'Connection settings' })).toBeVisible();
  const grip = (await page.locator('.cable-grip[data-level] rect').boundingBox())!;
  const at = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  const saved = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().includes('/topology') && response.ok());
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 60, { steps: 6 });
  await page.mouse.up();
  const bent = await shape();
  expect(bent).not.toBe(straight);
  await saved;

  const { edges } = (await (await page.request.get(`/api/builds/${id}`)).json()) as { edges: Array<{ bends?: unknown[] }> };
  expect(edges.filter(edge => edge.bends?.length)).toHaveLength(1);
  await page.reload();
  await expect.poll(shape).toBe(bent);

  await cable.click();
  await page.getByRole('button', { name: 'Undo the bends of this cable' }).click();
  await expect.poll(shape).toBe(straight);
});

test('tags take the place of cables, for the account', async ({ page }) => {
  await openNetwork(page);
  const choose = async (name: string) => {
    await page.getByRole('button', { name: /^View/ }).click();
    const kept = page.waitForResponse(response => response.url().endsWith('/auth/preferences') && response.ok());
    await page.getByRole('menuitemradio', { name }).click();
    await kept;
    await page.keyboard.press('Escape');
  };
  await choose('Tags on the ports');
  await expect(page.locator('.cable-tag', { hasText: 'Core eth1' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.cable-tag', { hasText: 'Desk NIC 1' })).toBeVisible();
  await choose('Side by side, in lanes');
  await expect(page.locator('.cable-tag')).toHaveCount(0);
});
