import { expect, test, type Page } from '@playwright/test';
import { preview } from 'vite';
import { APP_PORT } from '../playwright.config';
import { openConflicts, startApi, stopApi } from './api';
import { card, createSupply, goOffline, goOnline, openAs, setQuantity, SYNCED, status, syncNow } from './people';
import { Recorder, RECORDING } from './recorder';

async function assign(page: Page, team: string) {
  await page.getByRole('button', { name: 'Requests' }).click();
  await page.getByRole('button', { name: 'Edit water for 4' }).click();
  await page.getByLabel('Assigned to').fill(team);
  await page.getByRole('button', { name: 'Save' }).click();
}

/** The demo script in section 11 of SPEC.md. The README recording is made from this run. */
test('two people disagree offline, and settle it without losing anything', async ({ browser }) => {
  test.setTimeout(RECORDING ? 180_000 : 30_000);
  const recorder = new Recorder();
  const api = await startApi({ reset: true });
  const app = await preview({ preview: { port: APP_PORT } });
  const size = { viewport: { width: 480, height: 700 } };
  try {
    const maya = await openAs(browser, 'Maya', size);
    const sam = await openAs(browser, 'Sam', size);
    await createSupply(maya, 'Cots', 40);
    await maya.getByRole('button', { name: 'Requests' }).click();
    await maya.getByRole('button', { name: 'New request' }).click();
    await maya.getByLabel('Number of people').fill('4');
    await maya.getByRole('button', { name: 'Save' }).click();
    await expect(status(maya)).toHaveText(SYNCED);

    await syncNow(sam);
    for (const page of [maya, sam]) {
      await page.getByRole('button', { name: 'Requests' }).click();
      await expect(card(page, 'water for 4')).toBeVisible();
      await page.getByRole('button', { name: 'Supplies' }).click();
      await expect(card(page, '40 cots left')).toBeVisible();
    }
    await recorder.start({ Maya: maya, Sam: sam });
    await recorder.caption('1. Both are online and see the same 40 cots');

    await recorder.caption('2. Both go offline');
    await goOffline(maya);
    await goOffline(sam);

    await recorder.caption('3. Offline, Maya counts 20 cots and assigns Team Alpha');
    await setQuantity(maya, 'Cots', 20);
    await recorder.hold(1000);
    await assign(maya, 'Team Alpha');
    await expect(status(maya)).toHaveText('Offline · 2 changes waiting to sync');

    await recorder.caption('4. Offline, Sam counts 5 cots and assigns Team Bravo');
    await setQuantity(sam, 'Cots', 5);
    await recorder.hold(1000);
    await assign(sam, 'Team Bravo');
    await expect(status(sam)).toHaveText('Offline · 2 changes waiting to sync');

    await recorder.caption("5. Maya reconnects first, and her changes land");
    await goOnline(maya);
    await expect(card(maya, 'Assigned to: Team Alpha')).toBeVisible();
    await expect(maya.getByRole('link', { name: 'Conflict' })).toHaveCount(0);

    await recorder.caption('5. Sam reconnects: two conflicts, and nothing is overwritten');
    await goOnline(sam);
    await expect(sam.getByRole('link', { name: '2 open conflicts' })).toBeVisible();
    await expect(card(sam, 'Assigned to: Team Alpha')).toContainText('Conflict on assigned to');
    await recorder.hold(1200);
    await sam.getByRole('button', { name: 'Supplies' }).click();
    await expect(card(sam, '20 cots left')).toContainText('Conflict on quantity left');
    expect(await openConflicts()).toHaveLength(2);

    await recorder.caption('6. Sam sees the starting value, both values and both authors');
    await sam.getByRole('link', { name: 'Conflict on quantity left' }).click();
    const version = (title: string) => sam.locator('.versions .card').filter({ hasText: title });
    await expect(version('Starting value')).toContainText(/40.*Written by Maya/);
    await expect(version("Sam's value, not applied")).toContainText(/5.*Written by Sam/);
    await expect(version('On the server now')).toContainText(/20.*Written by Maya/);
    await recorder.hold(2500);
    await sam.getByLabel('Another value for quantity left').fill('12');
    await recorder.hold(800);
    await sam.getByRole('button', { name: 'Save another value' }).click();
    await expect(sam.getByText('This conflict is closed.')).toBeVisible();

    await recorder.caption("6. For the request, Sam keeps Maya's team");
    await sam.getByRole('link', { name: 'All open conflicts' }).click();
    await sam.getByRole('link', { name: 'Review assigned to' }).click();
    await expect(sam.getByRole('button', { name: "Keep Sam's value (Team Bravo)" })).toBeEnabled();
    await recorder.hold(1500);
    await sam.getByRole('button', { name: "Keep Maya's value (Team Alpha)" }).click();
    await expect(sam.getByText('This conflict is closed.')).toBeVisible();
    expect(await openConflicts()).toEqual([]);

    await recorder.caption('7. The history shows every step, on both devices');
    await syncNow(maya);
    for (const page of [maya, sam]) {
      await page.getByRole('button', { name: 'Supplies' }).click();
      await expect(card(page, '12 cots left')).toBeVisible();
      await page.getByRole('link', { name: 'History of Cots' }).click();
      const entries = page.locator('ol.cards > li');
      await expect(entries).toHaveCount(4);
      await expect(entries.nth(0)).toContainText(/Maya created it.*quantity left: 40/);
      await expect(entries.nth(1)).toContainText(/Maya edited it.*quantity left: 40 → 20/);
      await expect(entries.nth(2)).toContainText(/Sam edited it.*quantity left: 5 was not applied/);
      await expect(entries.nth(3)).toContainText(
        /Sam resolved a conflict.*another value: 12.*quantity left: 20 → 12/,
      );
    }
    await recorder.hold(1200);
    for (const page of [maya, sam]) {
      await page.locator('ol.cards > li').nth(3).scrollIntoViewIfNeeded();
    }
    await recorder.hold(3500);
    await recorder.save();
  } finally {
    await app.close();
    await stopApi(api);
  }
});
