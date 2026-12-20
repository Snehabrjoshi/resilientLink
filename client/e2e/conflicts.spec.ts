import { expect, test, type Browser, type Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { preview, type PreviewServer } from 'vite';
import { APP_PORT } from '../playwright.config';
import { openConflicts, startApi, stopApi } from './api';
import {
  card,
  createSupply,
  goOffline,
  goOnline,
  openAs,
  setQuantity,
  status,
  syncNow,
} from './people';

let api: ChildProcess;
let app: PreviewServer;
test.beforeEach(async () => {
  api = await startApi({ reset: true });
  app = await preview({ preview: { port: APP_PORT } });
});
test.afterEach(async ({ browser }) => {
  for (const context of browser.contexts()) await context.close();
  await app.close();
  await stopApi(api);
});

/** 40 cots. Maya's 20 landed, and Sam's 5 is in conflict. Both see that. */
async function conflictOnCots(browser: Browser): Promise<{ maya: Page; sam: Page }> {
  const maya = await openAs(browser, 'Maya');
  const sam = await openAs(browser, 'Sam');
  await createSupply(maya, 'Cots', 40);
  await expect(status(maya)).toContainText('No changes');
  await syncNow(sam);
  await goOffline(sam);
  await setQuantity(maya, 'Cots', 20);
  await expect(status(maya)).toContainText('No changes');
  await setQuantity(sam, 'Cots', 5);
  await goOnline(sam);
  await syncNow(maya);
  return { maya, sam };
}

const badge = (page: Page) => page.getByRole('link', { name: 'Conflict on quantity left' });
const keepSams = (page: Page, value: number) =>
  page.getByRole('button', { name: `Keep Sam's value (${value})` });

test('choices use only what was on screen, and need an empty queue', async ({ browser }) => {
  const { maya, sam } = await conflictOnCots(browser);
  await expect(card(maya, '20 cots left').getByRole('link', { name: /Conflict/ })).toBeVisible();
  await badge(maya).click();
  await expect(keepSams(maya, 5)).toBeEnabled();
  await expect(maya.getByRole('button', { name: "Keep Maya's value (20)" })).toBeEnabled();

  // Sam was working from the 40 again, so the same conflict now offers 3 in place of 5.
  // Maya's screen has not heard of it yet, so the server has to refuse.
  const opId = crypto.randomUUID();
  const [conflict] = await openConflicts();
  const sent = await sam.request.post('/sync', {
    data: {
      device_id: conflict!.incoming_device_id,
      since: 0,
      ops: [
        {
          op_id: opId,
          device_id: conflict!.incoming_device_id,
          actor: 'Sam',
          entity: 'supply',
          entity_id: conflict!.entity_id,
          type: 'update',
          payload: { quantity_available: 3 },
          base_version: 1,
          created_at: new Date().toISOString(),
        },
      ],
    },
  });
  expect((await sent.json()).results).toMatchObject([{ op_id: opId, outcome: 'conflicted' }]);
  await keepSams(maya, 5).click();
  await expect(maya.getByRole('alert')).toContainText('incoming value has changed');

  // The sync that follows brings the 3, but the screen does not swap values by itself.
  await expect(maya.getByText('This conflict has changed since you opened it.')).toBeVisible();
  await expect(keepSams(maya, 5)).toBeDisabled();
  expect(await openConflicts()).toMatchObject([{ incoming_value: 3 }]);
  await maya.getByRole('button', { name: 'Show the latest values' }).click();
  await expect(keepSams(maya, 3)).toBeEnabled();

  // Without a connection, and then with changes of her own waiting, nothing can be chosen.
  const url = maya.url();
  await goOffline(maya);
  await expect(maya.getByText('Resolving needs a connection to the server.')).toBeVisible();
  await expect(keepSams(maya, 3)).toBeDisabled();
  await createSupply(maya, 'Beds', 1);
  await maya.goto(url);
  await expect(maya.getByText('This device has changes waiting to sync.')).toBeVisible();
  await expect(maya.getByRole('button', { name: 'Save another value' })).toBeDisabled();

  await goOnline(maya);
  await maya.getByLabel('Another value for quantity left').fill('-1');
  await maya.getByRole('button', { name: 'Save another value' }).click();
  await expect(maya.getByRole('alert')).toContainText('whole number');
  await maya.getByLabel('Another value for quantity left').fill('12');
  await maya.getByRole('button', { name: 'Save another value' }).click();
  await expect(maya.getByText('This conflict is closed.')).toContainText(
    'Resolved by Maya, who entered another value',
  );
  expect(await openConflicts()).toEqual([]);
  await syncNow(sam);
  await expect(card(sam, '12 cots left')).toBeVisible();
  await expect(badge(sam)).toBeHidden();
});

test('a choice is applied once when its answer is lost', async ({ browser }) => {
  const { maya } = await conflictOnCots(browser);
  await badge(maya).click();
  const opIds: string[] = [];
  await maya.route('**/resolve', async (route) => {
    opIds.push((route.request().postDataJSON() as { op_id: string }).op_id);
    if (opIds.length > 1) return route.continue();
    await route.fetch(); // The server saves it, and the answer never arrives.
    await route.abort();
  });
  // Nor does any news of it: each sync was answered just before the server saved the choice.
  await maya.route('**/sync', (route) => {
    const { since } = route.request().postDataJSON() as { since: number };
    return route.fulfill({ json: { results: [], changes: [], cursor: since, has_more: false } });
  });
  await keepSams(maya, 5).click();
  await expect(maya.getByRole('alert')).toContainText('It is safe to try again');
  expect(await openConflicts()).toEqual([]);

  await keepSams(maya, 5).click();
  await expect(maya.getByText('Saved. Getting the result.')).toBeVisible();
  expect(opIds).toEqual([opIds[0], opIds[0]]);

  await maya.unroute('**/sync');
  await maya.getByRole('button', { name: 'Sync now' }).click();
  await expect(maya.getByText('This conflict is closed.')).toContainText("who chose Sam's side");
  await maya.getByRole('link', { name: 'History of this record' }).click();
  await expect(maya.getByRole('heading', { name: 'Maya resolved a conflict' })).toHaveCount(1);
});

test('an edit to a deleted record can be restored', async ({ browser }) => {
  const maya = await openAs(browser, 'Maya');
  const sam = await openAs(browser, 'Sam');
  await createSupply(maya, 'Cots', 40);
  await expect(status(maya)).toContainText('No changes');
  await syncNow(sam);
  await goOffline(sam);
  maya.once('dialog', (dialog) => dialog.accept());
  await maya.getByRole('button', { name: 'Delete Cots' }).click();
  await expect(status(maya)).toContainText('No changes');
  await setQuantity(sam, 'Cots', 30);
  await goOnline(sam);

  // The record is gone from the list, so the conflict list is the only way to it.
  await expect(sam.getByText('No supplies yet.')).toBeVisible();
  await sam.getByRole('link', { name: '1 open conflict' }).click();
  await sam.getByRole('link', { name: 'Review deletion' }).click();
  await expect(sam.getByRole('button', { name: 'Keep it deleted' })).toBeEnabled();
  await expect(sam.getByRole('button', { name: 'Save another value' })).toHaveCount(0);
  await sam.getByRole('button', { name: "Restore it with Sam's changes" }).click();
  await expect(sam.getByText('This conflict is closed.')).toBeVisible();
  await sam.getByRole('button', { name: 'Supplies' }).click();
  await expect(card(sam, '30 cots left')).toBeVisible();
});

test('a stale delete shows what its author had not seen', async ({ browser }) => {
  const maya = await openAs(browser, 'Maya');
  const sam = await openAs(browser, 'Sam');
  await createSupply(maya, 'Cots', 40);
  await expect(status(maya)).toContainText('No changes');
  await syncNow(sam);
  await goOffline(sam);
  await setQuantity(maya, 'Cots', 20);
  await expect(status(maya)).toContainText('No changes');
  sam.once('dialog', (dialog) => dialog.accept());
  await sam.getByRole('button', { name: 'Delete Cots' }).click();
  await goOnline(sam);

  await sam.getByRole('link', { name: 'Conflict on deletion' }).click();
  await expect(sam.getByText('Maya changed quantity left: 40 → 20')).toBeVisible();
  await sam.getByRole('button', { name: 'Delete it, as Sam asked' }).click();
  await expect(sam.getByText('This conflict is closed.')).toBeVisible();
  await syncNow(maya);
  await expect(maya.getByText('No supplies yet.')).toBeVisible();
});

test('a rejected change keeps what was entered until it is dismissed', async ({ browser }) => {
  const maya = await openAs(browser, 'Maya');
  await createSupply(maya, 'Cots', 40);
  await expect(status(maya)).toContainText('No changes');
  await maya.getByRole('button', { name: 'Edit Cots' }).click();
  await maya.getByLabel('Quantity left').fill('31');
  // A null character can arrive by pasting. The server cannot store it.
  await maya.getByLabel('Notes').evaluate((input: HTMLTextAreaElement) => {
    input.value = 'from \0 the gym';
  });
  await maya.getByRole('button', { name: 'Save' }).click();

  await maya.getByRole('link', { name: '1 change was rejected' }).click();
  const change = card(maya, 'Edit of a supply');
  await expect(change).toContainText('contains a character that cannot be stored');
  await expect(change).toContainText('quantity left: 31');
  await maya.reload();
  await change.getByRole('button', { name: 'Dismiss' }).click();
  await expect(maya.getByText('No rejected changes.')).toBeVisible();
  await expect(maya.getByRole('link', { name: 'rejected' })).toBeHidden();

  await maya.getByRole('button', { name: 'Supplies' }).click();
  await expect(card(maya, '40 cots left')).toBeVisible();
  await maya.getByRole('link', { name: 'History of Cots' }).click();
  await expect(card(maya, 'Rejected')).toContainText('cannot be stored');

  await stopApi(api);
  await maya.reload();
  await expect(maya.getByRole('alert')).toContainText('It needs a connection');
});
