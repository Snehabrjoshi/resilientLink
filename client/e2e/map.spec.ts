import { expect, test } from '@playwright/test';
import { preview } from 'vite';
import { APP_PORT } from '../playwright.config';

const TILES = 'https://tile.openstreetmap.org/**';

// A service worker would fetch the tiles itself, out of reach of page.route.
test.use({ serviceWorkers: 'block' });

test('the map picks coordinates and shows both kinds of pin, without its pictures', async ({
  page,
}, testInfo) => {
  const app = await preview({ preview: { port: APP_PORT } });
  try {
    await page.route(TILES, (route) => route.abort()); // As when offline.
    await page.goto('/');
    await page.getByLabel('Your name').fill('Maya');
    await page.getByRole('button', { name: 'Start logging' }).click();

    await page.getByRole('button', { name: 'New request' }).click();
    await page.getByRole('button', { name: 'Choose on a map' }).click();
    const picker = page.getByRole('region', { name: 'Tap to set the coordinates' });
    await expect(page.getByText('The map pictures cannot be loaded.')).toBeVisible();
    await picker.click(); // The middle, which is 20, 0 before anything is chosen.
    await expect(page.getByLabel('Longitude')).not.toHaveValue('');
    const lat = Number(await page.getByLabel('Latitude').inputValue());
    const lng = Number(await page.getByLabel('Longitude').inputValue());
    expect(Math.abs(lat - 20)).toBeLessThan(1);
    expect(Math.abs(lng)).toBeLessThan(1);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(`Coordinates: ${lat}, ${lng}`)).toBeVisible();

    // The same place, typed. The name would run as a script if the popup used HTML.
    await page.getByRole('button', { name: 'Supplies' }).click();
    for (const [name, quantity] of [['<img src=x onerror=alert(1)>', '40'], ['Beds', '3']]) {
      await page.getByRole('button', { name: 'New supply' }).click();
      await page.getByLabel('Name').fill(name!);
      await page.getByLabel('Unit').fill('items');
      await page.getByLabel('Quantity left').fill(quantity!);
      await page.getByLabel('Latitude').fill(String(lat));
      await page.getByLabel('Longitude').fill(String(lng));
      await page.getByRole('button', { name: 'Save' }).click();
    }
    await page.getByRole('button', { name: 'New supply' }).click();
    await page.getByLabel('Name').fill('Somewhere');
    await page.getByLabel('Unit').fill('items');
    await page.getByLabel('Quantity left').fill('1');
    await page.getByRole('button', { name: 'Save' }).click();

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    const map = page.getByRole('region', { name: 'Map of requests and supplies' });
    await expect(map.locator('.pin')).toHaveText(['R', 'S']);
    await expect(page.getByText('1 record is not shown')).toBeVisible();
    await expect(map.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible();
    await map.locator('.pin-supply').click();
    const popup = map.locator('.leaflet-popup');
    await expect(popup).toContainText('<img src=x onerror=alert(1)>: 40 items');
    await expect(popup).toContainText('Beds: 3 items');
    await expect(popup.locator('img')).toHaveCount(0);
    await popup.getByRole('button', { name: 'Close popup' }).press('Enter');
    await expect(popup).toHaveCount(0);
    await map.locator('.pin-request').focus();
    await page.keyboard.press('Enter');
    await expect(popup).toContainText('water for 1: medium, open');
    await page.screenshot({ path: testInfo.outputPath('map.png') });
  } finally {
    await app.close();
  }
});
