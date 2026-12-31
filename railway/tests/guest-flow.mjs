// Browser regression with synthetic camera, isolated database and in-memory venue.
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { addDate, nowInHouston } from '../web/catalog.ts';
const calls = [];
let record;
const app = createApp({
  env: { CLOUT_PROFILE_KEY: randomBytes(32).toString('hex') },
  async bridge(body) {
    calls.push(body);
    if (body.action === 'create') {
      const { date, guests, time, table } = body;
      record = { date, guests, time, table, id: 'NY-SAMPLE01', kind: 'table', status: 'pending' };
    }
    if (body.action === 'cancel') record.status = 'cancelled';
    return { ...record };
  },
});
app.server.listen(0, '127.0.0.1');
await once(app.server, 'listening');
const origin = 'http://127.0.0.1:' + app.server.address().port;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const page = await browser.newPage({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
});
const errors = [];
page.setDefaultTimeout(15000);
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname);
});
await page.route('**/*', (route) =>
  new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
);
const dialog = page.locator('dialog[open]');
const field = (n) => dialog.locator('[name="' + n + '"]');
const button = (n) => dialog.getByRole('button', { name: n, exact: true });
const click = async (n) => {
  console.log(n);
  await button(n).click();
};
const fit = async () => assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
const snap = async (name) => {
  if (process.env.FLOW_SCREENSHOTS)
    await page.screenshot({ path: process.env.FLOW_SCREENSHOTS + '/' + name + '.png' });
};
try {
  const day = addDate(nowInHouston().date, 4);
  await page.goto(
    origin + '/tables?source=ny-social&venue=ny-social&table=09&time=22:00&party=4&date=' + day,
  );
  await button('Create account').waitFor();
  assert.equal(await field('table').inputValue(), '09');
  await dialog.getByText('4 guests', { exact: true }).waitFor();
  await fit();
  await snap('handoff');
  await click('Create account');
  await field('name').fill('Test Customer');
  await field('email').fill('table@example.invalid');
  await field('password').fill('Example-' + randomUUID());
  await click('Create account');
  await click('Complete profile');
  await field('phone').fill('7135550199');
  await field('birthDate').fill('1990-04-04');
  await field('consent').check();
  await fit();
  await snap('profile');
  await click('Open camera');
  await click('Take photo');
  await click('Save and continue');
  await field('terms').waitFor();
  assert.equal(await dialog.locator('[type=date]').inputValue(), day);
  assert.equal(await field('table').inputValue(), '09');
  await dialog.getByText('4 guests', { exact: true }).waitFor();
  assert.match(await dialog.locator('.tableQuote').innerText(), /10:00 PM.*12:00 AM/);
  await field('adult').check();
  await field('consent').check();
  await field('terms').check();
  await snap('terms');
  await click('Submit request');
  await click('View My Night');
  await dialog.getByText('Pending', { exact: true }).waitFor();
  const create = calls.filter((c) => c.action === 'create');
  assert.equal(create.length, 1);
  assert.equal(create[0].tableOffer, 'clout-99');
  assert.equal(create[0].table, '09');
  assert.equal(create[0].guests, 4);
  assert.equal(create[0].time, '22:00');
  assert.equal(create[0].photo, undefined);
  assert.equal(create[0].birthDate, undefined);
  record.status = 'confirmed';
  await click('Refresh');
  await dialog.getByText('Awaiting checkout', { exact: true }).waitFor();
  assert.equal(await button('Pay Clout · $99').count(), 0);
  await snap('pending');
  await click('Profile');
  await dialog.locator('.gp-ticket strong').waitFor();
  await dialog.locator('.gp-preview img').evaluate((im) => im.decode());
  await fit();
  await snap('pass');
  await click('Remove photo');
  await click('Save guest pass');
  await page.waitForFunction(
    () =>
      document.querySelector('.guest-pass [role=status]')?.innerText?.includes('saved') ||
      document.querySelector('.guest-pass')?.textContent?.includes('pass saved'),
  );
  const account = await (await page.request.get(origin + '/api/night')).json();
  assert.equal(account.pass.manual, true);
  assert.equal(account.pass.photoUpdated, 0);
  assert.equal(account.requests[0].offer.source, 'ny-social');
  await click('Requests');
  await click('Cancel request');
  await click('Yes, cancel');
  await dialog.getByText('Cancelled', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'Mobile partner booking, live camera, host approval, disabled payments, QR, deletion and cancellation passed',
  );
} catch (err) {
  console.error(errors, await dialog.allTextContents());
  await snap('failed');
  throw err;
} finally {
  await browser.close();
  await app.close();
}
