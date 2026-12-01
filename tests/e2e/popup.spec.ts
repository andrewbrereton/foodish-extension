/** The popup page (issue #22), opened directly as an extension page. */
import { expect, test } from './fixtures';

declare const chrome: typeof browser;

test('the popup saves a watch-list preset and a threshold to storage.local', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Foodish settings');
  await expect(page.getByText('Your watch-list is empty.')).toBeVisible();

  await page.getByRole('button', { name: 'Add Benzoates' }).click();
  await expect(
    page.getByRole('list', { name: 'Your watch-list' }).getByRole('listitem'),
  ).toHaveCount(4);

  await page.getByLabel('Amber from').selectOption('1');
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const got = await chrome.storage.local.get('foodish:score:settings');
        return got['foodish:score:settings'];
      }),
    )
    .toMatchObject({ amberLevel: 1, watchlist: ['210', '211', '212', '213'] });
  expect(await page.evaluate(async () => Object.keys(await chrome.storage.sync.get(null)))).toEqual(
    [],
  );

  await expect(page.getByRole('button', { name: 'Sync now' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Methodology' })).toHaveAttribute(
    'href',
    'https://foodish.fyi/methodology',
  );
});

test('a long watch-list scrolls in its own box, so the settings below stay in reach (#61)', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 400, height: 600 });
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  for (const name of ['Synthetic dyes', 'Sulphites', 'Intense sweeteners', 'Emulsifiers']) {
    await page.getByRole('button', { name: `Add ${name}` }).click();
  }
  const list = page.getByRole('list', { name: 'Your watch-list' });
  expect(await list.getByRole('listitem').count()).toBeGreaterThan(30);
  const { scrollHeight, clientHeight } = await list.evaluate((l) => ({
    scrollHeight: l.scrollHeight,
    clientHeight: l.clientHeight,
  }));
  expect(scrollHeight).toBeGreaterThan(clientHeight);
  expect(clientHeight).toBeLessThanOrEqual(14 * 16);
  // The last row is still reachable by keyboard: focusing it scrolls it into view.
  const last = list.getByRole('button', { name: /^Remove/ }).last();
  await last.focus();
  await expect(last).toBeInViewport();
});
