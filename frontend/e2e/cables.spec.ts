import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createBuild, prime, saveTopology } from './helpers';

test.beforeEach(async ({ request }) => {
  await prime(request);
});

/** A router over a switch, and a PC that stands off to the side, so its cable has a level run to pull. */
async function openNetwork(page: Page): Promise<{ id: string; cable: Locator }> {
  const [router, core, desk] = [randomUUID(), randomUUID(), randomUUID()];
  const build = await createBuild(page.request, 'E2E cables');
  await saveTopology(
    page.request,
    build.id,
    build.revision,
    [
      { id: router, type: 'router', name: 'Edge', x: 400, y: 0 },
      { id: core, type: 'switch', name: 'Core', x: 400, y: 240 },
      { id: desk, type: 'pc', name: 'Desk', x: 800, y: 560 },
    ],
    [
      { source: router, source_handle: 'eth0', target: core, target_handle: 'target-0', type: 'ethernet' },
      { source: core, source_handle: 'eth1', target: desk, target_handle: 'target-0', type: 'ethernet' },
    ],
  );
  await page.goto(`/builder/${build.id}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  return { id: build.id, cable: page.locator(`.cable-hit[data-cable="${core}:eth1>${desk}:target-0"]`) };
}

/** Clicks a cable on its line: the middle of the box around it is beside it. */
async function clickOn(page: Page, cable: Locator): Promise<void> {
  const at = await cable.evaluate((path: SVGPathElement) => {
    const point = path.getPointAtLength(path.getTotalLength() - 25);
    const { a, d, e, f } = path.getScreenCTM()!;
    return { x: point.x * a + e, y: point.y * d + f };
  });
  await page.mouse.click(at.x, at.y);
}

test('a cable pulled out of the way stays there, and finds its own way again when asked to', async ({ page }) => {
  const { id, cable } = await openNetwork(page);
  const shape = () => cable.getAttribute('d');
  await expect.poll(shape).toBeTruthy();
  // The view is fitted a moment after the cards are measured.
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  await page.waitForTimeout(800);
  const straight = await shape();

  await clickOn(page, cable);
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

  await clickOn(page, cable);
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
