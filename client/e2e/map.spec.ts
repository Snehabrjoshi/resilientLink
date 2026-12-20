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

test('a pin can be opened, read and closed with only a keyboard', async ({ page }) => {
  const app = await preview({ preview: { port: APP_PORT } });
  try {
    await page.route(TILES, (route) => route.abort());
    await page.goto('/');
    await page.getByLabel('Your name').fill('Maya');
    await page.getByRole('button', { name: 'Start logging' }).click();
    await page.getByRole('button', { name: 'Supplies' }).click();
    for (const [name, latitude] of [['Beds', '33.5'], ['Cots', '33.4']]) {
      await page.getByRole('button', { name: 'New supply' }).click();
      await page.getByLabel('Name').fill(name!);
      await page.getByLabel('Unit').fill('items');
      await page.getByLabel('Quantity left').fill('40');
      await page.getByLabel('Latitude').fill(latitude!);
      await page.getByLabel('Longitude').fill('-112');
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
    }
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    const map = page.getByRole('region', { name: 'Map of requests and supplies' });
    const beds = map.getByRole('button', { name: /^Supply: Beds/ });
    const cots = map.getByRole('button', { name: /^Supply: Cots/ });
    const popup = map.getByRole('dialog');
    await expect(map.locator('.pin')).toHaveCount(2);

    // From here on, only keys. Everything is reached with Tab, as a person would.
    for (let presses = 0; presses < 20; presses++) {
      if (await map.evaluate((element) => element === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(map).toBeFocused();
    await page.keyboard.press('Tab');
    const first = (await beds.evaluate((pin) => pin === document.activeElement)) ? beds : cots;
    const second = first === beds ? cots : beds;
    await expect(first).toBeFocused();
    await expect(first).toHaveCSS('outline-width', '3px'); // It shows that it has focus.

    for (const open of ['Enter', 'Space']) {
      await page.keyboard.press(open);
      await expect(popup).toBeFocused();
      await expect(popup).toContainText('40 items');
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      await expect(first).toBeFocused();
    }

    // The next Tab goes on from that pin, and the popup's own button works too.
    await page.keyboard.press('Tab');
    await expect(second).toBeFocused();
    for (const close of ['Enter', 'Space']) {
      await page.keyboard.press('Enter');
      await expect(popup).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(popup.getByRole('button', { name: 'Close popup' })).toBeFocused();
      await page.keyboard.press(close);
      await expect(popup).toHaveCount(0);
      await expect(second).toBeFocused();
    }

    // The records can change while someone is reading. The other tab shares this storage.
    const other = await page.context().newPage();
    await other.goto('/');
    await other.getByRole('button', { name: 'Supplies' }).click();
    await page.keyboard.press('Enter');
    await expect(popup).toBeFocused();
    for (const name of ['Beds', 'Cots']) {
      await other.getByRole('button', { name: `Edit ${name}` }).click();
      await other.getByLabel('Quantity left').fill('35');
      await other.getByRole('button', { name: 'Save' }).click();
    }
    await expect(popup).toContainText('35 items');
    await expect(popup).toBeFocused();

    // If the pin goes away, the map has focus, not the top of the page.
    for (const name of ['Beds', 'Cots']) {
      await other.getByRole('button', { name: `Edit ${name}` }).click();
      await other.getByLabel('Latitude').fill('');
      await other.getByLabel('Longitude').fill('');
      await other.getByRole('button', { name: 'Save' }).click();
    }
    await expect(popup).toHaveCount(0);
    await expect(map).toBeFocused();
  } finally {
    await app.close();
  }
});
