import { expect, test, type Browser, type Page } from '@playwright/test';
import { preview } from 'vite';
import { APP_PORT } from '../playwright.config';
import { openConflicts, startApi, stopApi } from './api';

/** A separate context has its own storage, so it is a separate device. */
async function openAs(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start logging' }).click();
  await page.getByRole('button', { name: 'Supplies' }).click();
  await expect(page.getByRole('status')).toHaveText('Online · No changes waiting to sync');
  return page;
}

async function setCots(page: Page, quantity: number) {
  await page.getByRole('button', { name: 'Edit Cots' }).click();
  await page.getByLabel('Quantity left').fill(String(quantity));
  await page.getByRole('button', { name: 'Save' }).click();
}

const cots = (page: Page) => page.getByRole('listitem').filter({ hasText: 'cots left' });
const status = (page: Page) => page.getByRole('status');

test('two devices sync, conflict on a quantity, and recover from a stopped server', async ({
  browser,
}, testInfo) => {
  let api = await startApi({ reset: true });
  const app = await preview({ preview: { port: APP_PORT } });
  try {
    const maya = await openAs(browser, 'Maya');
    const sam = await openAs(browser, 'Sam');

    await maya.getByRole('button', { name: 'New supply' }).click();
    await maya.getByLabel('Name').fill('Cots');
    await maya.getByLabel('Unit').fill('cots');
    await maya.getByLabel('Quantity left').fill('40');
    await maya.getByRole('button', { name: 'Save' }).click();
    await expect(status(maya)).toHaveText('Online · No changes waiting to sync');
    await sam.getByRole('button', { name: 'Sync now' }).click();
    await expect(cots(sam)).toContainText('40 cots left');

    await maya.context().setOffline(true);
    await sam.context().setOffline(true);
    await setCots(maya, 20);
    await setCots(sam, 5);
    await expect(status(maya)).toHaveText('Offline · 1 change waiting to sync');
    await expect(status(sam)).toHaveText('Offline · 1 change waiting to sync');
    await expect(cots(sam)).toContainText('5 cots left');

    await maya.context().setOffline(false);
    await expect(status(maya)).toHaveText('Online · No changes waiting to sync');
    await sam.context().setOffline(false);
    await expect(status(sam)).toHaveText('Online · No changes waiting to sync');

    // Sam's 5 did not overwrite Maya's 20, and it was not lost either.
    await expect(cots(sam)).toContainText('20 cots left');
    await expect(sam.getByText('1 open conflict')).toBeVisible();
    expect(await openConflicts()).toMatchObject([
      { field: 'quantity_available', base_value: 40, incoming_value: 5, incoming_actor: 'Sam' },
    ]);
    await maya.getByRole('button', { name: 'Sync now' }).click();
    await expect(maya.getByText('1 open conflict')).toBeVisible();
    await expect(cots(maya)).toContainText('20 cots left');
    await sam.screenshot({ path: testInfo.outputPath('conflict.png') });

    // The browser still has a network here. Only the server is gone.
    await stopApi(api);
    await setCots(maya, 18);
    await expect(status(maya)).toHaveText(
      'Cannot sync with the server · 1 change waiting to sync',
    );
    expect(await maya.evaluate(() => navigator.onLine)).toBe(true);
    await maya.screenshot({ path: testInfo.outputPath('server-stopped.png') });

    api = await startApi({ reset: false });
    await maya.getByRole('button', { name: 'Sync now' }).click();
    await expect(status(maya)).toHaveText('Online · No changes waiting to sync');
    await sam.getByRole('button', { name: 'Sync now' }).click();
    await expect(cots(sam)).toContainText('18 cots left');
  } finally {
    await app.close();
    await stopApi(api);
  }
});
