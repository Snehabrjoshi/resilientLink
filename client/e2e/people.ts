import { expect, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';

export const SYNCED = 'Online · No changes waiting to sync';
export const status = (page: Page) => page.locator('.queue-bar').getByRole('status');

/** A separate context has its own storage, so it is a separate device. */
export async function openAs(
  browser: Browser,
  name: string,
  options?: BrowserContextOptions,
): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto('/');
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start logging' }).click();
  await page.getByRole('button', { name: 'Supplies' }).click();
  await expect(status(page)).toHaveText(SYNCED);
  return page;
}

export async function syncNow(page: Page) {
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeEnabled();
  await expect(status(page)).toHaveText(SYNCED);
}

export async function goOffline(page: Page) {
  await page.context().setOffline(true);
  await expect(status(page)).toContainText('Offline');
}

export async function goOnline(page: Page) {
  await page.context().setOffline(false);
  await expect(status(page)).toHaveText(SYNCED);
}

export async function createSupply(page: Page, name: string, quantity: number) {
  await page.getByRole('button', { name: 'Supplies' }).click();
  await page.getByRole('button', { name: 'New supply' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Unit').fill('cots');
  await page.getByLabel('Quantity left').fill(String(quantity));
  await page.getByRole('button', { name: 'Save' }).click();
}

export async function setQuantity(page: Page, name: string, quantity: number) {
  await page.getByRole('button', { name: `Edit ${name}` }).click();
  await page.getByLabel('Quantity left').fill(String(quantity));
  await page.getByRole('button', { name: 'Save' }).click();
}

export const card = (page: Page, text: string) =>
  page.getByRole('listitem').filter({ hasText: text });
