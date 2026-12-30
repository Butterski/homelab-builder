import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { createBuild, getBuild, prime, saveTopology, type NodeInput, type SavedNode } from './helpers';

// Racks on the real stack: what jsdom cannot see (pointer slop, scrolling,
// measured boxes). The rack view's elevation is the region "Elevation of
// <rack>"; its panels are buttons named "<name>, <unit label>, <face>".

test.use({ viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' });

test.beforeEach(async ({ request }) => {
  await prime(request);
});

type Box = { x: number; y: number; width: number; height: number };

/** A 24U, 19-inch rack numbered from the bottom: the label of `units` units whose top is row `slot`. */
function units24(slot: number, units = 1): string {
  const high = 24 - slot;
  const low = high - units + 1;
  return low === high ? `U${low}` : `U${low}–U${high}`;
}

function mounted(rack: string, id: string, type: string, name: string, details: Record<string, unknown>): NodeInput {
  return { id, type, name, x: 0, y: 0, parent_id: rack, details };
}

function flowNode(page: Page, id: string): Locator {
  return page.locator(`.react-flow__node[data-id="${id}"]`);
}

async function openBuild(page: Page, id: string, firstNode: string) {
  await page.goto(`/builder/${id}`);
  await expect(flowNode(page, firstNode)).toBeVisible();
  await settled(page);
}

/** Waits until the autosave has nothing left to send. */
async function settled(page: Page) {
  // Longer than the autosave delay (2 s), so a change made just before has been sent.
  await page.waitForTimeout(2500);
  await expect(page.locator('.builder-project-title [role=status]')).toHaveText('Saved', { timeout: 15_000 });
}

/** The box of a locator once it has stopped moving (fitView and layout glides animate). */
async function stableBox(locator: Locator): Promise<Box> {
  let last: Box | null = null;
  for (let i = 0; i < 40; i++) {
    const box = await locator.boundingBox();
    if (box && last && Math.abs(box.x - last.x) < 0.5 && Math.abs(box.y - last.y) < 0.5 && Math.abs(box.width - last.width) < 0.5 && Math.abs(box.height - last.height) < 0.5) {
      return box;
    }
    last = box;
    await locator.page().waitForTimeout(150);
  }
  throw new Error('the box never stopped moving');
}

async function runCommand(page: Page, label: string) {
  await page.keyboard.press('Control+K');
  const input = page.getByPlaceholder('Search pages and actions...');
  await input.fill(label);
  await page.locator('[cmdk-item]').filter({ hasText: label }).first().click();
  await expect(input).toBeHidden();
}

async function openRackView(page: Page, rack: string): Promise<Locator> {
  await runCommand(page, `Open rack view: ${rack}`);
  const area = page.getByRole('region', { name: `Elevation of ${rack}` });
  await expect(area).toBeVisible();
  return area;
}

/** The rack view's zoom, from its "Zoom 75%; set to 100%" button. */
async function rackViewZoom(page: Page): Promise<number> {
  const label = await page.getByRole('button', { name: /^Zoom \d+%; set to 100%$/ }).getAttribute('aria-label');
  const percent = Number(/(\d+)%/.exec(label ?? '')?.[1]);
  expect(percent).toBeGreaterThan(0);
  return percent / 100;
}

/** Press, move 5 px right and 3 px down, release: a click with a shaky hand. */
async function wobbleClick(page: Page, target: Locator) {
  const box = await stableBox(target);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 5, y + 3, { steps: 3 });
  await page.mouse.up();
}

async function saved(request: APIRequestContext, buildId: string, nodeId: string): Promise<SavedNode> {
  const node = (await getBuild(request, buildId)).nodes.find(n => n.id === nodeId);
  if (!node) throw new Error(`node ${nodeId} is not in the saved build`);
  return node;
}

/** Every pair of top-level canvas nodes (racks and cards, not the panels inside a rack) whose drawn boxes overlap. */
async function overlaps(page: Page, request: APIRequestContext, buildId: string): Promise<string[]> {
  const nodes = (await getBuild(request, buildId)).nodes.filter(node => !node.parent_id);
  const boxes: { name: string; box: Box }[] = [];
  for (const node of nodes) {
    boxes.push({ name: node.name, box: await stableBox(flowNode(page, node.id)) });
  }
  const found: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].box;
      const b = boxes[j].box;
      const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (width > 1 && height > 1) {
        found.push(`${boxes[i].name} ${JSON.stringify(boxes[i].box)} overlaps ${boxes[j].name} ${JSON.stringify(boxes[j].box)}`);
      }
    }
  }
  return found;
}

/** A 24U rack holding a 1U switch at the top and a 2U server ("App server", U19–U20). */
async function wobbleBuild(request: APIRequestContext, name: string) {
  const build = await createBuild(request, name);
  const rack = randomUUID();
  const server = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
      mounted(rack, randomUUID(), 'switch', 'Core switch', { rack_position: 0 }),
      mounted(rack, server, 'server', 'App server', { rack_position: 4, rack_units: 2 }),
    ],
    [],
  );
  return { build, rack, server };
}

function inside(box: Box, frame: Box): boolean {
  return box.x >= frame.x - 0.5 && box.y >= frame.y - 0.5 && box.x + box.width <= frame.x + frame.width + 0.5 && box.y + box.height <= frame.y + frame.height + 0.5;
}

test('a shaky click on a mounted 2U panel on the canvas moves nothing', async ({ page, request }) => {
  const { build, rack, server } = await wobbleBuild(request, 'E2E rack wobble canvas');
  await openBuild(page, build.id, rack);

  // Grabbed by its name.
  const panel = flowNode(page, server);
  const before = await stableBox(panel);
  await wobbleClick(page, panel.getByText(/^App server$/i).first());
  const after = await stableBox(panel);
  expect(Math.abs(after.x - before.x), 'the panel moved sideways on the canvas').toBeLessThan(1);
  expect(Math.abs(after.y - before.y), 'the panel moved up or down on the canvas').toBeLessThan(1);
  await settled(page);
  const stored = await saved(request, build.id, server);
  expect(stored.parent_id).toBe(rack);
  expect(stored.details?.rack_position).toBe(4);
});

test('a shaky click on a mounted 2U panel in the rack view moves nothing', async ({ page, request }) => {
  const { build, rack, server } = await wobbleBuild(request, 'E2E rack wobble view');
  const name = `App server, ${units24(4, 2)}, front`;
  await openBuild(page, build.id, rack);

  // Grabbed by its name.
  const area = await openRackView(page, 'Main rack');
  const thing = area.getByRole('button', { name, exact: true });
  await expect(thing).toBeVisible();
  const viewBefore = await stableBox(thing);
  await wobbleClick(page, thing.getByText(/^App server$/i).first());
  await expect(area.getByRole('button', { name, exact: true })).toBeVisible();
  const viewAfter = await stableBox(thing);
  expect(Math.abs(viewAfter.y - viewBefore.y), 'the panel moved in the rack view').toBeLessThan(1);
  await settled(page);
  const stored = await saved(request, build.id, server);
  expect(stored.parent_id).toBe(rack);
  expect(stored.details?.rack_position).toBe(4);
});

test('selecting a rear device in the rack view shows the rear, and a one-unit drag keeps it there', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack rear');
  const rack = randomUUID();
  const front = randomUUID();
  const rear = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
      mounted(rack, front, 'switch', 'Core switch', { rack_position: 0 }),
      mounted(rack, rear, 'switch', 'Edge switch', { rack_position: 2, rack_face: 'rear' }),
    ],
    [],
  );

  await openBuild(page, build.id, rack);
  const area = await openRackView(page, 'Main rack');
  const faces = page.getByRole('group', { name: 'Faces' });
  const frontButton = faces.getByRole('button', { name: 'Front', exact: true });
  if ((await frontButton.getAttribute('aria-pressed')) !== 'true') await frontButton.click();
  await expect(frontButton).toHaveAttribute('aria-pressed', 'true');
  await expect(area.getByRole('button', { name: `Core switch, ${units24(0)}, front`, exact: true })).toBeVisible();

  // Select the rear device on the canvas (the rack view shows the canvas selection).
  await page.getByRole('button', { name: 'Show on canvas' }).click();
  const canvasPanel = flowNode(page, rear);
  await stableBox(canvasPanel);
  await canvasPanel.click();

  const thing = area.getByRole('button', { name: `Edge switch, ${units24(2)}, rear`, exact: true });
  await expect(thing, 'selecting a rear device shows the rear').toBeVisible();
  await expect(frontButton).toHaveAttribute('aria-pressed', 'false');
  const pane = await stableBox(page.locator('.rack-view-scroll'));
  expect(inside(await stableBox(thing), pane), 'the rear device lies outside the rack view').toBe(true);

  // One unit down, by the pointer.
  const zoom = await rackViewZoom(page);
  const box = await stableBox(thing);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 8, { steps: 2 });
  await page.mouse.move(x, y + 36 * zoom, { steps: 8 });
  await page.mouse.up();

  await expect(area.getByRole('button', { name: `Edge switch, ${units24(3)}, rear`, exact: true })).toBeVisible();
  await expect
    .poll(async () => {
      const node = await saved(request, build.id, rear);
      return { rack: node.parent_id, slot: node.details?.rack_position, face: node.details?.rack_face };
    }, { timeout: 15_000 })
    .toEqual({ rack, slot: 3, face: 'rear' });
});

test('two classic racks redrawn to scale do not land on each other or on a card', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack redraw');
  const rackA = randomUUID();
  const rackB = randomUUID();
  const router = randomUUID();
  const server = randomUUID();
  const firewall = randomUUID();
  const classic = { rack_style: 'classic', rack_size: 12 };
  // A classic rack is 280 px wide: the two racks and the firewall card stand 60 px apart.
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rackA, type: 'rack', name: 'Rack A', x: 0, y: 0, details: classic },
      { id: rackB, type: 'rack', name: 'Rack B', x: 340, y: 0, details: classic },
      mounted(rackA, router, 'router', 'Edge router', { rack_position: 0 }),
      mounted(rackB, server, 'server', 'Proxmox 1', { rack_position: 1, rack_units: 2 }),
      { id: firewall, type: 'firewall', name: 'Firewall', x: 680, y: 0 },
    ],
    [],
  );

  await openBuild(page, build.id, rackA);
  expect(await overlaps(page, request, build.id), 'the classic racks overlap before the redraw').toEqual([]);

  await runCommand(page, 'Redraw every rack to scale');
  await expect
    .poll(async () => (await getBuild(request, build.id)).nodes.filter(node => node.type === 'rack' && node.details?.rack_style).length, {
      timeout: 15_000,
    })
    .toBe(0);
  await settled(page);

  expect(await overlaps(page, request, build.id)).toEqual([]);
});

test('fit height shows the whole 24U rack in the rack view at 1440x900', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack fit');
  const rack = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
      mounted(rack, randomUUID(), 'switch', 'Core switch', { rack_position: 0 }),
      mounted(rack, randomUUID(), 'ups', 'UPS', { rack_position: 22, rack_units: 2 }),
    ],
    [],
  );

  await openBuild(page, build.id, rack);
  const area = await openRackView(page, 'Main rack');
  const fit = page.getByRole('button', { name: 'Fit the height' });
  await fit.click();
  await expect(fit).toHaveAttribute('aria-pressed', 'true');

  const scroll = page.locator('.rack-view-scroll');
  await stableBox(area);
  const pane = await stableBox(scroll);
  const overflow = await scroll.evaluate(element => element.scrollHeight - element.clientHeight);
  expect(overflow, 'the rack view still scrolls after fit height').toBeLessThanOrEqual(1);

  const numbers = area.locator('.rack-card-unit');
  const seen = new Set<string>();
  const outside: string[] = [];
  for (const number of await numbers.all()) {
    const text = (await number.textContent())?.trim() ?? '';
    const box = await number.boundingBox();
    if (!box || !(await number.isVisible())) continue;
    seen.add(text);
    if (!inside(box, pane)) outside.push(`U${text} at ${JSON.stringify(box)}`);
  }
  expect(outside, `unit numbers outside the pane ${JSON.stringify(pane)}`).toEqual([]);
  const missing = Array.from({ length: 24 }, (_, index) => String(index + 1)).filter(unit => !seen.has(unit));
  expect(missing, 'unit numbers not shown').toEqual([]);
});

test('a device taken out of the rack is set down clear of every card and rack', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack take out');
  const rack = randomUUID();
  const nas1 = randomUUID();
  const nas2 = randomUUID();
  const sw = randomUUID();
  // A 24U rack with only a front is 472 x 966 px; cards stand 40 px right of it and below it.
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
      mounted(rack, sw, 'switch', 'Core switch', { rack_position: 0 }),
      mounted(rack, nas1, 'nas', 'NAS 1', { rack_position: 4, rack_units: 2 }),
      mounted(rack, nas2, 'nas', 'NAS 2', { rack_position: 8, rack_units: 2 }),
      { id: randomUUID(), type: 'router', name: 'Router', x: 512, y: 0 },
      { id: randomUUID(), type: 'firewall', name: 'Firewall', x: 512, y: 220 },
      { id: randomUUID(), type: 'pc', name: 'Desk PC', x: 512, y: 440 },
      { id: randomUUID(), type: 'minipc', name: 'Mini PC', x: 0, y: 1010 },
    ],
    [],
  );

  await openBuild(page, build.id, rack);
  const area = await openRackView(page, 'Main rack');

  // "Take out" in the selection strip.
  await area.getByRole('button', { name: `NAS 1, ${units24(4, 2)}, front`, exact: true }).click();
  const strip = page.getByRole('group', { name: 'Selected: NAS 1' });
  await strip.getByRole('button', { name: 'Take out', exact: true }).click();
  await expect.poll(async () => (await saved(request, build.id, nas1)).parent_id ?? null, { timeout: 15_000 }).toBeNull();
  await settled(page);
  expect(await overlaps(page, request, build.id), 'after taking out NAS 1').toEqual([]);

  // Delete in the elevation takes a device out too.
  await area.getByRole('button', { name: `Core switch, ${units24(0)}, front`, exact: true }).click();
  await expect(page.getByRole('group', { name: 'Selected: Core switch' })).toBeVisible();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await saved(request, build.id, sw)).parent_id ?? null, { timeout: 15_000 }).toBeNull();
  await settled(page);
  expect(await overlaps(page, request, build.id), 'after taking out Core switch').toEqual([]);
  // Taken out, not deleted.
  expect((await getBuild(request, build.id)).nodes.map(node => node.name)).toEqual(expect.arrayContaining(['NAS 1', 'Core switch']));
});
