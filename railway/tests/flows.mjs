// Run after npm run build. The app, browser and venue desk are disposable.
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';

const output = process.env.FLOW_SCREENSHOTS || '../tmp';
const executablePath =
  process.env.CHROMIUM_PATH ||
  (existsSync('/usr/lib/chromium/chromium') && existsSync('/usr/bin/chromium')
    ? '/usr/bin/chromium'
    : undefined);
const guest = 'Alex Parker';
const email = 'alex@example.test';
const phone = '7135550162';
const password = 'Testing-' + randomUUID();
const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

function mockDesk() {
  const calls = [];
  let record, receipt;
  return {
    calls,
    async bridge(data) {
      calls.push(structuredClone(data));
      if (data.action === 'create') {
        assert.ok(!record, 'Duplicate venue reservation');
        const { date, time, guests, table } = data;
        receipt = data.receipt;
        assert.ok(receipt, 'Missing desk receipt');
        record = { id: 'NY-AB123456', kind: 'table', status: 'pending', date, time, guests, table, tier: '' };
      } else {
        assert.ok(record, 'Desk request before booking');
        assert.equal(data.receipt, receipt);
        assert.ok(['check', 'cancel', 'update'].includes(data.action));
        if (data.action === 'update') record.status = data.status;
        if (data.action === 'cancel') record.status = 'cancelled';
      }
      // Do not hand a mutable reference to the server. Confirmations must be fetched.
      return { ...record };
    },
    confirm() {
      assert.equal(record.status, 'pending');
      record.status = 'confirmed';
    },
    status() {
      return record?.status;
    },
  };
}

async function run(browser, mobile) {
  const device = mobile ? 'mobile' : 'desktop';
  const desk = mockDesk(),
    testKey = randomUUID();
  const app = createApp({
    filename: ':memory:',
    secure: false,
    bridge: desk.bridge,
    env: { CLOUT_BRIDGE_KEY: testKey },
  });
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 950 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: 'reduce',
    timezoneId: 'America/Chicago',
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const failures = [];
  page.on('pageerror', (err) => failures.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400) failures.push(res.status() + ' ' + new URL(res.url()).pathname);
  });
  const shot = (suffix) =>
    page.screenshot({ path: join(output, 'clout-' + device + suffix + '.png'), animations: 'disabled' });
  const dialog = page.getByRole('dialog');
  const button = (name, container = page) => container.getByRole('button', { name, exact: true });
  const press = (locator) => (mobile ? locator.tap() : locator.click());
  const click = (name, container) => press(button(name, container));
  const see = (locator) => locator.waitFor({ state: 'visible' });
  const text = (value, container = dialog) => see(container.getByText(value, { exact: true }));
  const field = (name) => dialog.locator('[name="' + name + '"]');
  const close = async () => {
    await click('Close', dialog);
    await dialog.waitFor({ state: 'hidden' });
  };
  const mine = async (section = 'Requests') => {
    await click('My Night', page.locator('header'));
    await click(section, dialog);
  };
  const go = async (name) => {
    if (mobile) await click('Open menu');
    await click(name, page.locator('header nav'));
    await page.waitForURL('**/#' + name.toLowerCase());
    await checkFit();
  };
  async function checkFit() {
    const overflow = await page.evaluate(() => {
      const boxes = [document.documentElement, ...document.querySelectorAll('dialog[open]')];
      return boxes
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.tagName, el.scrollWidth, el.clientWidth]);
    });
    assert.deepEqual(overflow, [], device + ' horizontal overflow at ' + page.url());
  }
  async function submit(kind, submitLabel) {
    await field('guest').fill(guest);
    await field('email').fill(email);
    if (await field('phone').isVisible()) await field('phone').fill(phone);
    await field('notes').fill('Local test ' + kind);
    await field('adult').check();
    if (await field('consent').isVisible()) await field('consent').check();
    await checkFit();
    await click(submitLabel, dialog);
    await text(kind === 'NY Social' ? 'Request sent' : 'Request saved');
    await see(button('View My Night', dialog));
    await checkFit();
  }
  const record = (label) => dialog.locator('.record').filter({ hasText: label });
  async function review(label, state = 'Pending') {
    await click('View My Night', dialog);
    await text(state, record(label));
    assert.equal(await record(label).count(), 1);
    await close();
  }
  async function account(joining) {
    await mine('Profile');
    const label = joining ? 'Create account' : 'Sign in';
    await click(label, dialog);
    if (joining) await field('name').fill(guest);
    await field('email').fill(email);
    await field('password').fill(password);
    await click(label, dialog);
    await click('Profile', dialog);
    await see(button('Sign out', dialog));
    await close();
  }
  try {
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    await ctx.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (
        process.env.FLOW_VIEWS_DIR &&
        url.origin === 'https://nysocial-houston-production.up.railway.app' &&
        /^\/views\/seat-(\d\d|T[1-3])\.webp$/.test(url.pathname)
      ) {
        return route.fulfill({ path: join(process.env.FLOW_VIEWS_DIR, url.pathname.split('/').at(-1)) });
      }
      return route.abort('blockedbyclient');
    });
    await page.goto(origin);
    await see(button('Explore venues'));
    await page.evaluate(() => document.fonts.ready);
    await checkFit();
    assert.deepEqual(
      await page.evaluate(() =>
        Array.from(document.images)
          .filter((im) => im.complete && !im.naturalWidth)
          .map((im) => im.src),
      ),
      [],
    );
    await shot('');
    await click(mobile ? 'Show Dinner & drinks' : 'Next spotlight');
    await see(button('Explore dining'));
    await click(mobile ? 'Show Houston after dark' : 'Previous spotlight');
    await click('Explore venues');
    await page.getByLabel('Neighborhood').selectOption({ label: 'Downtown' });
    await click('Live music');
    await see(button('View The Blue Note Room'));
    assert.equal(await page.locator('.directory article').count(), 1);
    await page.getByLabel('Search venues').fill('no-such-venue');
    await click('Clear all filters');
    await see(button('View NY Social'));
    await click('Search CLOUT');
    await dialog.getByLabel('Search all').fill('Violet Room');
    await press(dialog.locator('.result').filter({ hasText: 'The Violet Room' }));
    await click('Save The Violet Room', dialog);
    await see(button('Remove The Violet Room', dialog));
    await close();
    await page.reload();
    await mine('Saved');
    await see(button('Remove The Violet Room', dialog));
    await click('Profile', dialog);
    await field('name').fill(guest);
    await field('mood').selectOption({ label: 'Dining' });
    await click('Save profile', dialog);
    await text('Profile saved');
    await close();

    await account(true);
    await mine('Profile');
    assert.equal(await field('mood').inputValue(), 'Dining');
    await click('Sign out', dialog);
    await button('Sign out', dialog).waitFor({ state: 'hidden' });
    await page.reload();
    await mine('Saved');
    await text('Save a favorite');
    await close();
    await account(false);
    await mine('Saved');
    await click('Remove The Violet Room', dialog);
    await text('Save a favorite');
    await close();

    await click('Work with us', page.locator('footer'));
    await submit('Application', 'Submit application');
    await review('Hospitality staff');
    await go('Events');
    await click('View Velvet Sessions');
    await click('Request guest list', dialog);
    await submit('Event', 'Submit request');
    await review('Velvet Sessions');
    await go('Talent');
    await click('View Malik Jones');
    await click('Request talent', dialog);
    await dialog.locator('input[type=date]').fill(date);
    await submit('Talent', 'Submit request');
    await review('Malik Jones');
    await go('Membership');
    await click('Mega');
    await click('Register interest');
    await submit('Membership', 'Register interest');
    await review('Mega');
    assert.equal(desk.calls.length, 0, 'Only NY Social bookings belong at the venue desk');

    await go('Venues');
    await click('View NY Social');
    const tour = dialog.getByRole('link', { name: /3D lounge/i });
    assert.match(
      await tour.getAttribute('href'),
      /^https:\/\/nysocial-houston-production\.up\.railway\.app\/lounge/,
    );
    await click('Request a table', dialog);
    await dialog.locator('input[type=date]').fill(date);
    await click('Add guest', dialog);
    assert.equal(await field('table').locator('option:not([value=""])').count(), 21);
    await field('table').selectOption('09');
    const seatLink = dialog.getByRole('link', { name: 'View table 09 in 3D' });
    const lounge = new URL(await seatLink.getAttribute('href'));
    assert.equal(lounge.searchParams.get('table'), '09');
    assert.equal(lounge.searchParams.get('go'), 'clout');
    if (process.env.FLOW_VIEWS_DIR)
      await dialog.getByAltText('View from table 09').evaluate((img) => img.decode());
    await field('phone').fill(phone);
    assert.equal(await field('consent').isChecked(), false);
    assert.ok(await field('consent').evaluate((el) => el.required));
    await checkFit();
    await dialog.evaluate((el) => el.scrollTo(0, 0));
    await shot('-form');
    await submit('NY Social', 'Submit request');
    const creates = desk.calls.filter((x) => x.action === 'create');
    assert.equal(creates.length, 1);
    assert.equal(creates[0].email, email);
    assert.equal(creates[0].name, guest);
    assert.equal(creates[0].phone, phone);
    assert.equal(creates[0].notes, 'Local test NY Social');
    assert.equal(creates[0].date, date);
    assert.equal(creates[0].table, '09');
    assert.equal(creates[0].guests, 3);
    assert.equal(creates[0].consent, true);
    await text(/NY-AB123456/);
    await click('View My Night', dialog);
    const ny = record('NY Social');
    await text('Pending', ny);
    await text(/NY-AB123456/, ny);
    // Exercise the owner UI on a second device using a local signed callback.
    const staff = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 950 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    try {
      const start = await staff.request.get(origin + '/auth/host', { maxRedirects: 0 });
      assert.equal(start.status(), 302);
      const state = new URL(start.headers().location).searchParams.get('state');
      const ts = Date.now();
      const sig = createHmac('sha256', testKey)
        .update('clout-host:' + state + ':' + ts)
        .digest('hex');
      const host = await staff.newPage();
      await host.route('**/*', (r) =>
        new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
      );
      host.setDefaultTimeout(5000);
      await host.goto(origin + '/auth/host/return?state=' + state + '&ts=' + ts + '&sig=' + sig);
      const inbox = host.getByRole('dialog');
      const item = (name) => inbox.locator('.record').filter({ hasText: name });
      await text('Pending', item('NY Social'));
      assert.equal(await inbox.locator('.record').count(), 5);
      await click('Decline', item('Malik Jones'));
      await text('Declined', item('Malik Jones'));
      await click('Accept', item('NY Social'));
      await text('Accepted', item('NY Social'));
      assert.equal(desk.status(), 'confirmed');
      assert.equal(await inbox.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
      await host.screenshot({ path: join(output, 'clout-' + device + '-host.png') });
    } finally {
      await staff.close();
    }
    const before = desk.calls.length;
    await click('Refresh', dialog);
    await text(/^(Confirmed|Accepted)$/, ny);
    await text('Declined', record('Malik Jones'));
    assert.ok(desk.calls.slice(before).some((x) => x.action === 'check'));
    await click('Cancel request', ny);
    await click('Keep request', ny);
    assert.equal(desk.status(), 'confirmed');
    await click('Cancel request', ny);
    await click('Yes, cancel', ny);
    await text('Cancelled', ny);
    assert.equal(desk.status(), 'cancelled');
    assert.equal(desk.calls.filter((x) => x.action === 'cancel').length, 1);
    await close();
    await page.reload();
    await mine();
    await text('Cancelled', ny);
    assert.equal(await dialog.locator('.record').count(), 5);
    await checkFit();
    await close();
    await page.goto(origin + '/?table=01#ny-social');
    assert.equal(await field('table').inputValue(), '01');
    await see(dialog.getByRole('link', { name: 'View table 01 in 3D' }));
    assert.equal(desk.calls.filter((x) => x.action === 'create').length, 1);
    await checkFit();
    assert.deepEqual(failures, []);
    console.log(
      device +
        ': discovery, account, saved, applications, events, talent, membership and NY Social booking passed',
    );
  } catch (error) {
    console.error(device, failures, await page.locator('dialog[open]').allTextContents());
    throw error;
  } finally {
    await ctx.close();
    await app.close();
  }
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath, args: ['--disable-background-networking'] });
try {
  await run(browser, false);
  await run(browser, true);
} finally {
  await browser.close();
}
