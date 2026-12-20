import { chromium, expect, test, type Page } from '@playwright/test';
import { preview } from 'vite';
import { APP_PORT } from '../playwright.config';

const phone = {
  viewport: { width: 375, height: 740 },
  baseURL: `http://127.0.0.1:${APP_PORT}`,
};

async function expectPendingRecords(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Offline · 4 changes waiting to sync');
  await page.getByRole('button', { name: 'Requests' }).click();
  const request = page.getByRole('listitem').filter({ hasText: 'medical for 3' });
  await expect(request).toContainText('Waiting to sync');
  await expect(request).toContainText('Coordinates: 33.42, -111.93');
  await expect(request).toContainText('Assigned to: Team Alpha');

  await page.getByRole('button', { name: 'Supplies' }).click();
  const supply = page.getByRole('listitem').filter({ hasText: 'Cots' });
  await expect(supply).toContainText('Waiting to sync');
  await expect(supply).toContainText('20 cots left');
}

// eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured argument here
test('offline records survive a reload and a browser restart', async ({}, testInfo) => {
  const profile = testInfo.outputPath('profile');
  const server = await preview({ preview: { port: APP_PORT } });
  let browser = await chromium.launchPersistentContext(profile, phone);
  let page = await browser.newPage();

  // One online visit installs the app. After that the server is gone for good.
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await server.close();
  await browser.setOffline(true);
  await page.reload();

  await page.getByLabel('Your name').fill('Maya');
  await page.getByRole('button', { name: 'Start logging' }).click();

  await page.getByRole('button', { name: 'New request' }).click();
  await page.getByRole('dialog').getByLabel('Need').selectOption('medical');
  await page.getByLabel('Number of people').fill('3');
  await page.getByLabel('Latitude').fill('33.42');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('both latitude and longitude');
  await page.getByLabel('Longitude').fill('-111.93');
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('button', { name: 'Edit medical for 3' }).click();
  await page.getByLabel('Assigned to').fill('Team Alpha');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit medical for 3' })).toBeFocused();

  await page.getByRole('button', { name: 'Supplies' }).click();
  await page.getByRole('button', { name: 'New supply' }).click();
  await page.getByLabel('Name').fill('Cots');
  await page.getByLabel('Unit').fill('cots');
  await page.getByLabel('Quantity left').fill('40');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Edit Cots' }).click();
  await page.getByLabel('Quantity left').fill('20');
  await page.getByRole('button', { name: 'Save' }).click();

  await expectPendingRecords(page);
  await page.reload();
  await expectPendingRecords(page);
  await browser.close();

  browser = await chromium.launchPersistentContext(profile, phone);
  await browser.setOffline(true);
  page = await browser.newPage();
  await page.goto('/');
  await expectPendingRecords(page);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('supplies.png') });
  await page.getByRole('button', { name: 'Edit Cots' }).click();
  await page.screenshot({ path: testInfo.outputPath('form.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Delete Cots' }).click();
  await expect(page.getByText('No supplies yet.')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Offline · 5 changes waiting to sync');
  await browser.close();
});
