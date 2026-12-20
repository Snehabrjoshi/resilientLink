import { expect, test } from '@playwright/test';
import { preview, type PreviewServer } from 'vite';
import { APP_PORT } from '../playwright.config';

declare global {
  interface Window {
    releaseQueue?: boolean;
  }
}

let app: PreviewServer;
test.beforeAll(async () => {
  app = await preview({ preview: { port: APP_PORT } });
});
test.afterAll(() => app.close());

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Maya');
  await page.getByRole('button', { name: 'Start logging' }).click();
  await page.getByRole('button', { name: 'Supplies' }).click();
  await page.getByRole('button', { name: 'New supply' }).click();
  await page.getByLabel('Name').fill('Cots');
  await page.getByLabel('Unit').fill('cots');
  await page.getByLabel('Quantity left').fill('40');
});

test('a form stays open until its change is stored', async ({ page }) => {
  // A real transaction that stays open, so the form's own write has to wait for it.
  await page.evaluate(async () => {
    const opening = indexedDB.open('resilientlink');
    await new Promise((resolve) => (opening.onsuccess = resolve));
    const queue = opening.result.transaction('ops', 'readwrite').objectStore('ops');
    const hold = () => {
      if (!window.releaseQueue) queue.count().onsuccess = hold;
    };
    hold();
  });

  const form = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
  await expect(form.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  // Twice, because browsers let a second Escape through even if the page prevents the first.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await expect(form).toBeVisible();
  await expect(page.getByText('No supplies yet.')).toBeVisible();

  await page.evaluate(() => (window.releaseQueue = true));
  await expect(form).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: '40 cots left' })).toBeVisible();
});

test('a failed save shows an error, and keeps the form and what was typed', async ({ page }) => {
  // The write is accepted and then its transaction fails, as happens when storage is full.
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      const request = add.apply(this, args);
      request.addEventListener('success', () => this.transaction.abort());
      IDBObjectStore.prototype.add = add; // Only the first attempt fails.
      return request;
    };
  });

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('could not be saved on this device');
  await expect(page.getByLabel('Quantity left')).toHaveValue('40');
  await expect(page.getByText('No supplies yet.')).toBeVisible();

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: '40 cots left' })).toBeVisible();
});
