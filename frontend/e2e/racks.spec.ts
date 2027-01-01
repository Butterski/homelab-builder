import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  createBuild,
  createToken,
  getBuild,
  prime,
  proposeOverMcp,
  saveTopology,
  type EdgeInput,
  type NodeInput,
  type SavedNode,
} from './helpers';

// Racks on the real stack: what jsdom cannot see (pointer slop, scrolling,
// measured boxes). The rack view's elevation is the region "Elevation of
// <rack>"; its panels are buttons named "<name>, <unit label>, <face>".

test.use({ viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' });

test.beforeEach(async ({ request }) => {
  await prime(request);
});

type Box = { x: number; y: number; width: number; height: number };

/** The canvas box of a 24U, 19-inch rack (lib/rack/geometry.ts): 472 px wide with only a front, 984 with its rear. */
const RACK24_FRONT = { width: 472, height: 966 };
const RACK24_BOTH = { width: 984, height: 966 };

/** Two boxes share more than a hairline. */
function intersects(a: Box, b: Box): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 1 && height > 1;
}

/** A rack of `size` units numbered from the bottom: the label of `units` units whose top is row `slot`. */
function unitsAt(slot: number, units = 1, size = 24): string {
  const high = size - slot;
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

/**
 * A device or accessory in the rack view by "<name>, <units>, <face>". A device
 * with an address is named with it after its name ("Proxmox 1, 192.168.1.151, U7–U8, front").
 */
function panel(area: Locator, label: string): Locator {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const comma = label.indexOf(', ');
  return area.getByRole('button', {
    name: new RegExp(`^${escape(label.slice(0, comma))}(, [^,]+)?${escape(label.slice(comma))}$`),
  });
}

/** The middle of unit `unit` on the front of the rack drawn in the rack view, between its two rail numbers. */
async function unitPoint(area: Locator, unit: number): Promise<{ x: number; y: number }> {
  const numbers = area.locator('.rack-card-face[data-face="front"] .rack-card-unit').filter({ hasText: new RegExp(`^${unit}$`) });
  await expect(numbers).toHaveCount(2);
  const [left, right] = [await stableBox(numbers.nth(0)), await stableBox(numbers.nth(1))];
  return { x: (left.x + left.width / 2 + right.x + right.width / 2) / 2, y: left.y + left.height / 2 };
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
      if (intersects(boxes[i].box, boxes[j].box)) {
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
  const name = `App server, ${unitsAt(4, 2)}, front`;
  await openBuild(page, build.id, rack);

  // Grabbed by its name.
  const area = await openRackView(page, 'Main rack');
  const thing = panel(area, name);
  await expect(thing).toBeVisible();
  const viewBefore = await stableBox(thing);
  await wobbleClick(page, thing.getByText(/^App server$/i).first());
  await expect(panel(area, name)).toBeVisible();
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
  await expect(panel(area, `Core switch, ${unitsAt(0)}, front`)).toBeVisible();

  // Select the rear device on the canvas (the rack view shows the canvas selection).
  await page.getByRole('button', { name: 'Show on canvas' }).click();
  const canvasPanel = flowNode(page, rear);
  await stableBox(canvasPanel);
  await canvasPanel.click();

  const thing = panel(area, `Edge switch, ${unitsAt(2)}, rear`);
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

  await expect(panel(area, `Edge switch, ${unitsAt(3)}, rear`)).toBeVisible();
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
  await panel(area, `NAS 1, ${unitsAt(4, 2)}, front`).click();
  const strip = page.getByRole('group', { name: 'Selected: NAS 1' });
  await strip.getByRole('button', { name: 'Take out', exact: true }).click();
  await expect.poll(async () => (await saved(request, build.id, nas1)).parent_id ?? null, { timeout: 15_000 }).toBeNull();
  await settled(page);
  expect(await overlaps(page, request, build.id), 'after taking out NAS 1').toEqual([]);

  // Delete in the elevation takes a device out too.
  await panel(area, `Core switch, ${unitsAt(0)}, front`).click();
  await expect(page.getByRole('group', { name: 'Selected: Core switch' })).toBeVisible();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await saved(request, build.id, sw)).parent_id ?? null, { timeout: 15_000 }).toBeNull();
  await settled(page);
  expect(await overlaps(page, request, build.id), 'after taking out Core switch').toEqual([]);
  // Taken out, not deleted.
  expect((await getBuild(request, build.id)).nodes.map(node => node.name)).toEqual(expect.arrayContaining(['NAS 1', 'Core switch']));
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('a finger swipe over a device in the rack view scrolls and moves nothing', async ({ page, request }) => {
    const { build, rack, server } = await wobbleBuild(request, 'E2E rack swipe');
    const name = `App server, ${unitsAt(4, 2)}, front`;
    await openBuild(page, build.id, rack);
    const area = await openRackView(page, 'Main rack');
    const scroll = page.locator('.rack-view-scroll');

    // Zoomed in far enough that the pane has 150 px to scroll.
    const room = () => scroll.evaluate(element => element.scrollHeight - element.clientHeight);
    for (let i = 0; i < 6 && (await room()) < 200; i++) {
      await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    }
    expect(await room(), 'the rack view has nothing to scroll').toBeGreaterThanOrEqual(200);
    await scroll.evaluate(element => element.scrollTo({ top: 0 }));
    const thing = panel(area, name);
    const box = await stableBox(thing);
    const startTop = await scroll.evaluate(element => element.scrollTop);

    // Finger down on the device and straight up 150 px, without holding first.
    const cdp = await page.context().newCDPSession(page);
    const x = box.x + box.width / 2;
    const y = Math.min(box.y + box.height / 2, 860);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 10; step++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 15 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect
      .poll(() => scroll.evaluate(element => element.scrollTop), { message: 'the swipe did not scroll the rack view' })
      .toBeGreaterThan(startTop + 50);
    await expect(panel(area, name)).toHaveCount(1);
    await settled(page);
    const stored = await saved(request, build.id, server);
    expect(stored.parent_id).toBe(rack);
    expect(stored.details?.rack_position).toBe(4);
    expect(stored.details?.rack_face ?? 'front').toBe('front');
  });

  test('a tap on a tray chip, then a tap on a free unit, mounts the device there; a tap on a free unit alone shows its "+"', async ({ page, request }) => {
    const build = await createBuild(request, 'E2E rack tap');
    const rack = randomUUID();
    const spare = randomUUID();
    await saveTopology(
      request,
      build.id,
      build.revision,
      [
        { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
        mounted(rack, randomUUID(), 'switch', 'Core switch', { rack_position: 0 }),
        { id: spare, type: 'switch', name: 'Spare switch', x: 700, y: 0 },
      ],
      [],
    );

    await openBuild(page, build.id, rack);
    const area = await openRackView(page, 'Main rack');
    const fit = page.getByRole('button', { name: 'Fit the height' });
    await fit.tap();
    await expect(fit).toHaveAttribute('aria-pressed', 'true');

    // Nothing armed: a tap on a free unit offers its "+".
    const u10 = await unitPoint(area, 10);
    await page.touchscreen.tap(u10.x, u10.y);
    await expect.soft(page.getByRole('button', { name: 'Add at U10, front', exact: true }), 'a tap on a free unit shows no "+"').toBeVisible();

    // A tap on the chip arms it; a tap on U12 puts it there.
    const chip = page.getByRole('list', { name: 'Not in a rack' }).getByRole('button', { name: /^Spare switch\b/ });
    await chip.tap();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect.soft(page.getByText('Tap a free unit to put', { exact: false }), 'the strip does not say "Tap"').toBeVisible();
    const u12 = await unitPoint(area, 12);
    await page.touchscreen.tap(u12.x, u12.y);

    await expect(panel(area, 'Spare switch, U12, front')).toBeVisible();
    await expect
      .poll(async () => {
        const node = await saved(request, build.id, spare);
        return { rack: node.parent_id ?? null, slot: node.details?.rack_position, face: node.details?.rack_face ?? 'front' };
      }, { timeout: 15_000 })
      .toEqual({ rack, slot: 12, face: 'front' });
  });
});

test('a proposal that puts a PDU at the rear of a rack leaves the rack beside it and every card clear', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack proposal push');
  const rackA = randomUUID();
  const rackB = randomUUID();
  const pdu = randomUUID();
  const router = randomUUID();
  const desk = randomUUID();
  // Rack B stands 60 px right of rack A, the router 60 px right of rack B, the desk PC 60 px below rack A.
  const bX = RACK24_FRONT.width + 60;
  const routerAt = { x: bX + RACK24_FRONT.width + 60, y: 0 };
  const deskAt = { x: 0, y: RACK24_FRONT.height + 60 };
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rackA, type: 'rack', name: 'Rack A', x: 0, y: 0, details: { rack_size: 24 } },
      { id: rackB, type: 'rack', name: 'Rack B', x: bX, y: 0, details: { rack_size: 24 } },
      mounted(rackA, randomUUID(), 'switch', 'Switch A', { rack_position: 0 }),
      mounted(rackA, pdu, 'pdu', 'PDU A', { rack_position: 23 }),
      mounted(rackB, randomUUID(), 'switch', 'Switch B', { rack_position: 0 }),
      { id: router, type: 'router', name: 'Router', ...routerAt },
      { id: desk, type: 'pc', name: 'Desk PC', ...deskAt },
    ],
    [],
  );

  const token = await createToken(request);
  const proposalId = await proposeOverMcp(request, token, build.id, [{ op: 'update_node', node: 'PDU A', rack_face: 'rear' }]);
  const applied = await request.post(`/api/builds/${build.id}/proposals/${proposalId}/apply`, { data: {} });
  expect(applied.ok(), await applied.text()).toBeTruthy();

  // What the server saved, before any canvas opens the build.
  const nodes = (await getBuild(request, build.id)).nodes;
  const at = (id: string) => {
    const node = nodes.find(candidate => candidate.id === id);
    if (!node) throw new Error(`node ${id} is gone`);
    return node;
  };
  expect(at(pdu).details?.rack_face).toBe('rear');
  const a: Box = { x: at(rackA).x, y: at(rackA).y, ...RACK24_BOTH };
  const b: Box = { x: at(rackB).x, y: at(rackB).y, ...RACK24_FRONT };
  expect(intersects(a, b), `Rack B ${JSON.stringify(b)} is under Rack A ${JSON.stringify(a)}`).toBe(false);
  // A card's own size is the canvas's business; its top-left corner must lie outside both racks.
  const routerBox: Box = { x: at(router).x, y: at(router).y, width: 2, height: 2 };
  for (const rackBox of [a, b]) {
    expect(intersects(routerBox, rackBox), `Router ${JSON.stringify(routerBox)} is under ${JSON.stringify(rackBox)}`).toBe(false);
  }
  // Rack A grew sideways only: the card below it stays where it was.
  expect({ x: at(desk).x, y: at(desk).y }).toEqual(deskAt);

  // And as drawn on the canvas.
  await openBuild(page, build.id, rackA);
  expect(await overlaps(page, request, build.id)).toEqual([]);
});

test('the rack view lists every cable of the selected switch and its grouped labels do not overlap', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack cable list');
  const rack = randomUUID();
  const sw = randomUUID();
  const pcs: NodeInput[] = [];
  const edges: EdgeInput[] = [];
  // Ten PCs outside the rack: five on its left, five on its right.
  for (let i = 0; i < 10; i++) {
    const id = randomUUID();
    const left = i < 5;
    pcs.push({ id, type: 'pc', name: `PC ${i + 1}`, x: left ? -420 : RACK24_FRONT.width + 200, y: (i % 5) * 180 });
    edges.push({ source: sw, source_handle: `eth${i}`, target: id, target_handle: 'target-0', type: 'ethernet' });
  }
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
      mounted(rack, sw, 'switch', 'Core switch', { rack_position: 2, ports: 24 }),
      ...pcs,
    ],
    edges,
  );

  await openBuild(page, build.id, rack);
  const area = await openRackView(page, 'Main rack');
  const thing = panel(area, `Core switch, ${unitsAt(2)}, front`);
  await thing.click();
  await expect(page.getByRole('group', { name: 'Selected: Core switch' })).toBeVisible();

  // One row per cabled port: "eth3 → PC 4 NIC 1 · 1 GbE".
  const pane = page.locator('.rack-view');
  const rows = pane.getByText(/^\s*eth\d+\s*→/);
  await expect(rows.first()).toBeAttached();
  const listed = new Map<string, string>();
  for (const text of await rows.allTextContents()) {
    // A container of several rows matches too; only single rows count.
    if (text.split('→').length !== 2) continue;
    const match = /^\s*(eth\d+)\s*→\s*(.+?)\s*$/.exec(text);
    if (match) listed.set(match[1], match[2]);
  }
  const wanted = new Map(Array.from({ length: 10 }, (_, i) => [`eth${i}`, `PC ${i + 1} NIC 1 · 1 GbE`]));
  expect(Object.fromEntries(listed)).toEqual(Object.fromEntries(wanted));

  // The cables that leave the rack are grouped, one label per side: "5 cables → PC 1, PC 2, +3".
  const labels = pane.getByText(/^\s*\d+ cables\b/);
  await expect(labels.first()).toBeVisible();
  const boxes: { text: string; box: Box }[] = [];
  for (const label of await labels.all()) {
    const box = await label.boundingBox();
    if (box) boxes.push({ text: (await label.textContent()) ?? '', box });
  }
  expect(boxes.length, 'grouped labels').toBeGreaterThanOrEqual(2);
  const nameBox = await stableBox(thing.getByText(/^Core switch$/i).first());
  const clashes: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    if (intersects(boxes[i].box, nameBox)) clashes.push(`"${boxes[i].text}" covers the switch's name`);
    for (let j = i + 1; j < boxes.length; j++) {
      if (intersects(boxes[i].box, boxes[j].box)) clashes.push(`"${boxes[i].text}" overlaps "${boxes[j].text}"`);
    }
  }
  expect(clashes).toEqual([]);
});

test('clicking three devices in a 12U rack in the rack view keeps the zoom and each device under the pointer', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack zoom');
  const rack = randomUUID();
  const devices = [
    { id: randomUUID(), name: 'Core switch', slot: 0, units: 1, type: 'switch' },
    { id: randomUUID(), name: 'Proxmox 1', slot: 2, units: 2, type: 'server' },
    { id: randomUUID(), name: 'NAS', slot: 5, units: 2, type: 'nas' },
    { id: randomUUID(), name: 'UPS', slot: 10, units: 2, type: 'ups' },
  ];
  // The switch has eight cables and the servers one each, so the cable list under the strip changes height per device.
  const outside: NodeInput[] = [];
  const edges: EdgeInput[] = [];
  for (let port = 0; port < 6; port++) {
    const id = randomUUID();
    outside.push({ id, type: 'pc', name: `PC ${port + 1}`, x: 700, y: port * 160 });
    edges.push({ source: devices[0].id, source_handle: `eth${port}`, target: id, target_handle: 'target-0', type: 'ethernet' });
  }
  for (const [port, device] of [devices[1], devices[2]].entries()) {
    edges.push({ source: devices[0].id, source_handle: `eth${6 + port}`, target: device.id, target_handle: 'target-0', type: 'ethernet' });
  }
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Small rack', x: 0, y: 0, details: { rack_size: 12 } },
      ...devices.map(device =>
        mounted(rack, device.id, device.type, device.name, { rack_position: device.slot, rack_units: device.units }),
      ),
      ...outside,
    ],
    edges,
  );

  await openBuild(page, build.id, rack);
  const area = await openRackView(page, 'Small rack');
  await page.waitForTimeout(500);
  const zoom = await rackViewZoom(page);

  for (const device of [devices[1], devices[0], devices[2]]) {
    const thing = panel(area, `${device.name}, ${unitsAt(device.slot, device.units, 12)}, front`);
    const before = await stableBox(thing);
    const x = before.x + before.width / 2;
    const y = before.y + before.height / 2;
    await page.mouse.click(x, y);
    await expect(page.getByRole('group', { name: `Selected: ${device.name}` })).toBeVisible();
    await expect(thing).toHaveAttribute('aria-pressed', 'true');
    const after = await stableBox(thing);
    expect(await rackViewZoom(page), `the zoom changed when ${device.name} was clicked`).toBe(zoom);
    expect(inside({ x, y, width: 1, height: 1 }, after), `${device.name} ${JSON.stringify(after)} left the pointer at ${x},${y}`).toBe(true);
  }
});

test('the exported SVG leaves out the library and the rack pills', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack export');
  const rack = randomUUID();
  const classic = randomUUID();
  const sw = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 12 } },
      mounted(rack, sw, 'switch', 'Core switch', { rack_position: 0 }),
      { id: classic, type: 'rack', name: 'Old rack', x: 700, y: 0, details: { rack_style: 'classic', rack_size: 6 } },
      mounted(classic, randomUUID(), 'router', 'Old router', { rack_position: 0 }),
    ],
    [],
  );

  await openBuild(page, build.id, rack);
  // The library open, a device in the rack selected (its rack shows "Rack view"), the classic rack's "Redraw to scale".
  const expand = page.getByRole('button', { name: 'Expand library panel' });
  if (await expand.isVisible()) await expand.click();
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await flowNode(page, sw).click();
  await expect(page.getByText('Rack view', { exact: true })).toBeVisible();
  await expect(page.getByText('Redraw to scale', { exact: true })).toBeVisible();

  await page.getByTitle('Project menu').click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export diagram (SVG)' }).click();
  const file = await (await download).path();
  const svg = readFileSync(file, 'utf-8');
  expect(svg, 'the export holds no drawing').toContain('Main rack');
  for (const text of ['Library', 'Rack view', 'Redraw to scale']) {
    expect(svg.includes(text), `the export contains "${text}"`).toBe(false);
  }
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
]) {
  test(`the library folded, dragged to the bottom and unfolded stays usable at ${viewport.width}x${viewport.height}, also after a reload`, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const build = await createBuild(request, 'E2E library bottom');
    const router = randomUUID();
    await saveTopology(request, build.id, build.revision, [{ id: router, type: 'router', name: 'Router', x: 0, y: 0 }], []);
    await openBuild(page, build.id, router);

    const library = page.locator('.builder-floating-panel').filter({ has: page.getByRole('heading', { name: 'Library', exact: true }) });
    const fold = page.getByRole('button', { name: 'Minimize library panel' });
    const unfold = page.getByRole('button', { name: 'Expand library panel' });
    const inView = (box: Box) => box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height;
    // At least 12rem of the open library (its header and the start of its list) shows, and its fold button can be reached.
    const usable = async (when: string) => {
      await expect(fold, `${when}: the library is not open`).toBeVisible();
      const box = await stableBox(library);
      const shown = Math.min(box.y + box.height, viewport.height) - Math.max(box.y, 0);
      expect(shown, `${when}: only ${shown} px of the library ${JSON.stringify(box)} shows`).toBeGreaterThanOrEqual(192);
      expect(inView(await stableBox(fold)), `${when}: the fold button is out of view`).toBe(true);
    };

    if (await unfold.isVisible()) await unfold.click();
    await fold.click();
    await expect(unfold).toBeVisible();
    const handle = await stableBox(page.getByRole('heading', { name: 'Library', exact: true }));
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, viewport.height - 2, { steps: 12 });
    await page.mouse.up();
    // Folded at the bottom, its button must still be reachable.
    await unfold.click({ timeout: 5_000 });
    await usable('unfolded at the bottom');

    await page.reload();
    await expect(flowNode(page, router)).toBeVisible();
    if (await unfold.isVisible()) await unfold.click({ timeout: 5_000 });
    await usable('after a reload');
  });
}

test('the keyboard cursor of an armed device survives an autosave, and Enter places at the unit walked to', async ({ page, request }) => {
  const build = await createBuild(request, 'E2E rack keyboard');
  const rack = randomUUID();
  const first = randomUUID();
  const second = randomUUID();
  await saveTopology(
    request,
    build.id,
    build.revision,
    [
      { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
      mounted(rack, randomUUID(), 'switch', 'Core switch', { rack_position: 0 }),
      { id: first, type: 'switch', name: 'Spare one', x: 700, y: 0 },
      { id: second, type: 'switch', name: 'Spare two', x: 700, y: 200 },
    ],
    [],
  );

  await openBuild(page, build.id, rack);
  const area = await openRackView(page, 'Main rack');
  const chips = page.getByRole('list', { name: 'Not in a rack' });

  // Place the first one by keyboard where the cursor starts (U23): its autosave lands about 2 s later.
  const autosave = page.waitForResponse(
    response => response.request().method() === 'PUT' && response.url().endsWith(`/api/builds/${build.id}/topology`) && response.ok(),
  );
  await chips.getByRole('button', { name: /^Spare one\b/ }).focus();
  await page.keyboard.press('Enter');
  await expect(area).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(area, `Spare one, ${unitsAt(1)}, front`)).toBeVisible();

  // Arm the second, walk three units down from where it starts (U22), then let the autosave land.
  const chip = chips.getByRole('button', { name: /^Spare two\b/ });
  await chip.focus();
  await page.keyboard.press('Enter');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(area).toBeFocused();
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowDown');
  await autosave;
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');

  await expect(panel(area, `Spare two, ${unitsAt(5)}, front`), 'Spare two did not land at U19, three units below U22').toBeVisible();
  await expect
    .poll(async () => {
      const nodes = (await getBuild(request, build.id)).nodes;
      return [first, second].map(id => nodes.find(node => node.id === id)?.details?.rack_position);
    }, { timeout: 15_000 })
    .toEqual([1, 5]);
});

test.describe('on a touch screen, with a chip armed', () => {
  test.use({ hasTouch: true });

  test('a tap on an occupied panel says who takes the unit and keeps the chip armed', async ({ page, request }) => {
    const build = await createBuild(request, 'E2E rack tap taken');
    const rack = randomUUID();
    const core = randomUUID();
    await saveTopology(
      request,
      build.id,
      build.revision,
      [
        { id: rack, type: 'rack', name: 'Main rack', x: 0, y: 0, details: { rack_size: 24 } },
        mounted(rack, core, 'switch', 'Core switch', { rack_position: 12 }),
        { id: randomUUID(), type: 'switch', name: 'Spare switch', x: 700, y: 0 },
      ],
      [],
    );

    await openBuild(page, build.id, rack);
    const area = await openRackView(page, 'Main rack');
    const chip = page.getByRole('list', { name: 'Not in a rack' }).getByRole('button', { name: /^Spare switch\b/ });
    await chip.tap();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');

    const taken = panel(area, `Core switch, ${unitsAt(12)}, front`);
    const box = await stableBox(taken);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);

    await expect.soft(page.getByText(`${unitsAt(12)} is taken by Core switch`, { exact: false }), 'no "taken by" message').toBeVisible();
    await expect(chip, 'the chip was disarmed').toHaveAttribute('aria-pressed', 'true');
    await settled(page);
    expect((await saved(request, build.id, core)).details?.rack_position).toBe(12);
  });
});
