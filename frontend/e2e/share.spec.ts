import { expect, test } from '@playwright/test';
import { createBuild, prime } from './helpers';

test.beforeEach(async ({ request }) => {
  await prime(request);
});

test('a shared link carries a preview image for sites that unfurl it', async ({ request }) => {
  const build = await createBuild(request, 'E2E share');
  const shared = await request.post(`/api/builds/${build.id}/share`);
  expect(shared.ok()).toBeTruthy();
  const token = ((await shared.json()) as { share_token?: string }).share_token;
  expect(token).toMatch(/^[0-9a-f-]{36}$/);

  const page = await request.get(`/shared/${token}`);
  expect(page.ok()).toBeTruthy();
  const imagePath = `/api/shared/${token}/preview.png`;
  expect(await page.text()).toContain(imagePath);

  const image = await request.get(imagePath);
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toBe('image/png');

  // Some sites that unfurl links ask with HEAD first.
  const head = await request.head(imagePath);
  expect(head.status()).toBe(200);
  expect(head.headers()['content-type']).toBe('image/png');
});
