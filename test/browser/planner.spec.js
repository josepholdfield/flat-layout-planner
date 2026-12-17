import { test, expect } from '@playwright/test';
import { deriveKey, encrypt, bytesToBase64, ITERATIONS, decodeShare, decrypt } from '../../src/core.js';

const password = 'test-only-password';
const salt = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
const key = await deriveKey(password, salt);
const payload = {
  background: '<g class="plan-fixed"><rect x="100" y="140" width="730" height="1000" fill="#faf6eb" stroke="#50604d"/><text x="400" y="200">Test room</text><rect data-fixed="bath" x="680" y="200" width="90" height="150" fill="white"/></g>',
  layout: {
    version: 1, unitsPerMetre: null,
    items: [
      { id: 'sofa', name: 'Sofa', kind: 'sofa', x: 300, y: 350, width: 100, depth: 200, angle: 0 },
      { id: 'dining', name: 'Dining set', kind: 'dining', x: 500, y: 650, width: 145, depth: 177, angle: 0 },
    ],
  },
};
const envelope = { ...await encrypt(payload, key), salt, iterations: ITERATIONS };

test.beforeEach(async ({ page }) => {
  await page.route('**/plan.json', (route) => route.fulfill({ json: envelope }));
});

async function unlock(page, path = '/') {
  await page.goto(path);
  await page.getByLabel('Planner password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /Unlock the planner/ }).click();
  await expect(page.locator('#app')).toBeVisible();
}

async function coordinate(page, x, y) {
  return page.locator('#plan').evaluate((element, p) => {
    const point = new DOMPoint(p.x, p.y).matrixTransform(element.getScreenCTM());
    return { x: point.x, y: point.y };
  }, { x, y });
}

async function drawTape(page) {
  await page.getByRole('button', { name: 'Tape measure', exact: true }).click();
  const a = await coordinate(page, 180, 850), b = await coordinate(page, 250, 850);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 }); await page.mouse.up();
}

test('rejects an incorrect password without revealing the plan', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Planner password', { exact: true }).fill('incorrect');
  await page.getByRole('button', { name: /Unlock the planner/ }).click();
  await expect(page.getByRole('alert').first()).toContainText('did not unlock');
  await expect(page.locator('#app')).toBeHidden();
  await expect(page.locator('#background')).toBeEmpty();
});

test('drags a group as one object, rotates it, and supports undo and redo', async ({ page }) => {
  await unlock(page);
  const item = page.locator('[data-id="dining"]');
  const old = await item.getAttribute('transform');
  const a = await coordinate(page, 570, 730), b = await coordinate(page, 650, 780);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up();
  await expect(item).not.toHaveAttribute('transform', old);
  await expect(item.locator('.furniture-shape')).toHaveCount(7);
  await expect(page.locator('#group-note')).toContainText('one group');
  const dragged = await item.getAttribute('transform');
  await page.getByRole('button', { name: 'Rotate right 90 degrees' }).click();
  await expect(item).toHaveAttribute('transform', /rotate\(90 /);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(item).toHaveAttribute('transform', dragged);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(item).toHaveAttribute('transform', /rotate\(90 /);
  await expect(page.locator('[data-fixed="bath"]')).not.toHaveAttribute('data-id');
});

test('measures immediately, adds exact dimensions, restores locally and shares encrypted edits', async ({ page, browser }) => {
  await unlock(page);
  await expect(page.getByRole('button', { name: /calibrat|set.*scale|reference/i })).toHaveCount(0);
  await drawTape(page);
  await expect(page.locator('#measure-output')).toHaveText('0.762 m');
  await page.getByRole('button', { name: 'Add furniture', exact: true }).click();
  await expect(page.locator('#add-dialog')).toBeVisible();
  await page.getByLabel('Name', { exact: true }).last().fill('Partner’s bed');
  await page.getByLabel('Shape').selectOption('bed');
  await page.locator('#add-width').fill('1.5');
  await page.locator('#add-depth').fill('2');
  await page.getByRole('button', { name: /Add to the plan/ }).click();
  await expect(page.locator('#selected-title')).toHaveText('Partner’s bed');
  await expect(page.locator('#edit-width')).toHaveValue('1.50');
  await expect(page.locator('#measure-output')).toHaveText('0.762 m');
  await page.waitForFunction(() => localStorage.getItem('our-space-layout-v1') !== null);
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  const saved = await page.evaluate(() => localStorage.getItem('our-space-layout-v1'));
  expect(saved).not.toContain('Partner');
  await page.reload();
  await page.getByLabel('Planner password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /Unlock the planner/ }).click();
  await expect(page.locator('#item-count')).toHaveText('3');
  await page.getByRole('button', { name: /Share layout/ }).click();
  const link = await page.getByLabel('Layout link', { exact: true }).inputValue();
  expect(link).not.toContain(password);
  const restored = await decrypt(decodeShare(new URL(link).hash.slice(8)), key);
  expect(restored.items.at(-1).metres).toEqual({ width: 1.5, depth: 2 });
  const partnerContext = await browser.newContext();
  const partner = await partnerContext.newPage();
  await partner.route('**/plan.json', (route) => route.fulfill({ json: envelope }));
  await unlock(partner, link);
  await expect(partner.locator('#item-count')).toHaveText('3');
  await partner.locator('[data-select-id]').last().click();
  await expect(partner.locator('#selected-title')).toHaveText('Partner’s bed');
  await partner.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(partner.locator('#item-count')).toHaveText('2');
  await expect(page.locator('#item-count')).toHaveText('3');
  await partnerContext.close();
});

test('old saved and shared scales migrate without losing furniture dimensions or positions', async ({ page }) => {
  const legacy = {
    ...payload.layout, unitsPerMetre: 100,
    items: [...payload.layout.items, {
      id: 'existing-bed', name: 'Existing bed', kind: 'bed',
      x: 420, y: 900, angle: 90, width: 150, depth: 200, metres: { width: 1.5, depth: 2 },
    }],
  };
  const encrypted = await encrypt(legacy, key);
  await page.addInitScript((value) => localStorage.setItem('our-space-layout-v1', value), JSON.stringify(encrypted));
  await unlock(page);
  await page.locator('[data-select-id="existing-bed"]').click();
  await expect(page.locator('#edit-width')).toHaveValue('1.50');
  await expect(page.locator('#edit-depth')).toHaveValue('2.00');
  await expect(page.locator('[data-id="existing-bed"]')).toHaveAttribute('transform', /^translate\(420 900\) rotate\(90 /);
  await drawTape(page);
  await expect(page.locator('#measure-output')).toHaveText('0.762 m');
  const { encodeShare } = await import('../../src/core.js');
  await page.evaluate((hash) => { location.hash = hash; }, `layout=${encodeShare(encrypted)}`);
  await page.getByRole('button', { name: 'Open shared arrangement' }).click();
  await page.locator('[data-select-id="existing-bed"]').click();
  await expect(page.locator('#edit-width')).toHaveValue('1.50');
  await page.getByRole('button', { name: 'Reset to the original layout' }).click();
  await page.getByRole('button', { name: 'Reset this layout', exact: true }).click();
  await drawTape(page);
  await expect(page.locator('#measure-output')).toHaveText('0.762 m');
  await expect(page.locator('#item-count')).toHaveText('2');
});

test('shared snapshots require confirmation before replacing saved work, including same-page links', async ({ page }) => {
  await unlock(page);
  await page.locator('[data-select-id="sofa"]').click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  const link = `/#layout=${(await import('../../src/core.js')).encodeShare(await encrypt(payload.layout, key))}`;
  await page.goto('about:blank');
  await page.goto(link);
  await page.getByLabel('Planner password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /Unlock the planner/ }).click();
  await expect(page.locator('#import-dialog')).toBeVisible();
  await expect(page.locator('#item-count')).toHaveText('1');
  await page.getByRole('button', { name: 'Keep my current layout' }).click();
  await expect(page.locator('#item-count')).toHaveText('1');
  await page.evaluate((hash) => { location.hash = hash; }, link.slice(1));
  await expect(page.locator('#import-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Open shared arrangement' }).click();
  await expect(page.locator('#item-count')).toHaveText('2');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('#item-count')).toHaveText('1');
});

test('locking clears the decrypted plan even when browser storage fails', async ({ page }) => {
  await unlock(page);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  });
  await page.getByRole('button', { name: 'Lock planner' }).click();
  await expect(page.locator('#lock-screen')).toBeVisible();
  await expect(page.locator('#app')).toBeHidden();
  await expect(page.locator('#background')).toBeEmpty();
  await expect(page.locator('#furniture-layer')).toBeEmpty();
  await expect(page.locator('#unlock-error')).toContainText('Planner locked');
});

test('toolbar controls remain accessible on a 320px phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await unlock(page);
  const withinPanel = await page.evaluate(() => {
    const panel = document.querySelector('.canvas-panel').getBoundingClientRect();
    return [...document.querySelectorAll('.tools button')].every((button) => {
      const box = button.getBoundingClientRect();
      return box.left >= panel.left && box.right <= panel.right;
    });
  });
  expect(withinPanel).toBe(true);
});

test('phone supports two-tap measurement and page does not overflow horizontally', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Touch-specific interaction');
  await unlock(page);
  await page.getByRole('button', { name: 'Tape measure', exact: true }).tap();
  const a = await coordinate(page, 200, 900), b = await coordinate(page, 500, 900);
  await page.touchscreen.tap(a.x, a.y);
  await page.touchscreen.tap(b.x, b.y);
  await expect(page.locator('#measure-output')).toHaveText('3.27 m');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  expect(overflow).toBe(false);
});
