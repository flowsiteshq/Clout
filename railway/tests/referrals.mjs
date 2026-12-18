// npm run build && node tests/referrals.mjs
// Three independent browser sessions, an in-memory database, and a local mock venue.
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';

const executablePath =
  process.env.CHROMIUM_PATH ||
  (existsSync('/usr/lib/chromium/chromium') && existsSync('/usr/bin/chromium')
    ? '/usr/bin/chromium'
    : undefined);
const talentName = 'Alex Parker',
  talentEmail = 'talent@example.test';
const guestEmail = 'invited@example.test';
const requestID = 'NY-REF12345';

function makeDesk() {
  let booking, receipt;
  return async (payload) => {
    if (payload.action === 'create') {
      assert.ok(!booking, 'Duplicate table request');
      const { date, time, guests, table, email, consent } = payload;
      assert.equal(consent, true);
      assert.match(payload.notes, /^CLOUT referral [A-Z2-9]{12}\nValet requested. Local referral test$/);
      assert.equal(email, guestEmail);
      receipt = payload.receipt;
      booking = { id: requestID, kind: 'table', status: 'pending', date, time, guests, table, tier: '' };
    } else {
      assert.equal(payload.receipt, receipt);
      if (payload.action === 'update') booking.status = payload.status;
      else assert.equal(payload.action, 'check');
    }
    return { ...booking };
  };
}

// The mock issuer uses a new secret for each disposable instance. Follow no external redirect.
async function signInHost(ctx, key) {
  const start = await ctx.request.get('/auth/host', { maxRedirects: 0 });
  assert.equal(start.status(), 302);
  const state = new URL(start.headers().location).searchParams.get('state');
  assert.ok(state);
  const ts = Date.now();
  const sig = createHmac('sha256', key)
    .update('clout-host:' + state + ':' + ts)
    .digest('hex');
  const end = await ctx.request.get('/auth/host/return', { params: { state, ts, sig }, maxRedirects: 0 });
  assert.equal(end.status(), 302);
  assert.equal((await night(ctx)).host, true);
}

async function night(ctx) {
  const r = await ctx.request.get('/api/night', { maxRedirects: 0 });
  assert.equal(r.status(), 200);
  return r.json();
}
async function post(ctx, data, path = '/api/night') {
  const r = await ctx.request.post(path, { data, headers: { 'X-Clout': 'night' }, maxRedirects: 0 });
  assert.equal(r.status(), 200, await r.text());
  return r.json();
}

async function flow(browser, mobile) {
  const name = mobile ? 'touch mobile' : 'desktop';
  const key = randomUUID();
  const app = createApp({
    filename: ':memory:',
    secure: false,
    bridge: makeDesk(),
    env: { CLOUT_BRIDGE_KEY: key },
  });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const sessions = [],
    errors = [];
  async function participant() {
    const ctx = await browser.newContext({
      baseURL: origin,
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: 'reduce',
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 950 },
      timezoneId: 'America/Chicago',
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    sessions.push(ctx);
    await ctx.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([new URL(r.url()).pathname, r.status()]);
    });
    return { page, ctx, panel: page.getByRole('dialog') };
  }
  const button = (scope, label) => scope.getByRole('button', { name: label, exact: true });
  const click = (scope, label) => (mobile ? button(scope, label).tap() : button(scope, label).click());
  const visible = (scope, value) => scope.getByText(value, { exact: true }).waitFor({ state: 'visible' });
  const line = (panel) => panel.locator('.record').filter({ hasText: requestID });
  async function fits(panel) {
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), name + ' dialog overflow');
  }

  try {
    const host = await participant(),
      talent = await participant(),
      guest = await participant();
    await signInHost(host.ctx, key);
    await post(
      talent.ctx,
      { action: 'register', name: talentName, email: talentEmail, password: randomUUID() },
      '/api/auth',
    );
    const application = await post(talent.ctx, {
      action: 'create',
      id: randomUUID(),
      subject: 'Talent',
      kind: 'Application',
      guest: talentName,
      email: talentEmail,
      size: 1,
      day: '',
      time: '',
      adult: true,
      notes: 'Local test for an event host',
    });
    await post(host.ctx, { action: 'update', id: application.id, state: 'Accepted' });
    const invite = (await night(talent.ctx)).referral;
    assert.ok(invite?.code, 'Approved talent has no invite code');
    assert.equal(invite.visits, 0);
    // Record only the test link inside this page. Leave the operating system clipboard untouched.
    await talent.page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            window.copiedLink = value;
          },
        },
      });
    });
    await talent.page.goto('/#night');
    await click(talent.panel, 'Invitations');
    await click(talent.panel, 'Copy link');
    await talent.page.waitForFunction(() => !!window.copiedLink);
    const link = new URL(await talent.page.evaluate(() => window.copiedLink));
    assert.equal(link.searchParams.get('ref'), invite.code);
    assert.equal(link.hash, '#ny-social');
    await fits(talent.panel);

    // Use only the route from the copied invitation. All requests stay on loopback.
    await guest.page.goto('/' + link.search + link.hash);
    await click(guest.panel, 'Request a table');
    const input = (value) => guest.panel.locator('[name="' + value + '"]');
    assert.equal(await input('referral').inputValue(), invite.code, 'Copied link must prefill referral code');
    await input('guest').fill('Invited Guest');
    await input('email').fill(guestEmail);
    await input('notes').fill('Local referral test');
    await input('valet').check();
    await input('adult').check();
    await input('consent').check();
    await click(guest.panel, 'Submit request');
    await visible(guest.panel, 'Request sent');
    await click(guest.panel, 'View My Night');
    const guestRow = line(guest.panel),
      hostRow = line(host.panel);
    await visible(guestRow, 'Pending');
    const reservation = (await night(guest.ctx)).requests.find((r) => r.nyId === requestID);
    assert.ok(reservation);
    await post(host.ctx, { action: 'update', id: reservation.id, state: 'Accepted' });
    assert.equal((await night(talent.ctx)).referral.visits, 0, 'An approval is not a visit');
    await host.page.goto('/#ops');
    await button(hostRow, 'Check in').waitFor({ state: 'visible' });
    await fits(host.panel);
    await click(hostRow, 'Check in');
    await visible(hostRow, 'Checked in');
    assert.equal(await button(hostRow, 'Check in').count(), 0);
    await click(guest.panel, 'Refresh');
    await visible(guestRow, 'Checked in');
    await fits(guest.panel);
    await host.page.reload();
    await visible(hostRow, 'Checked in');
    assert.equal(await button(hostRow, 'Check in').count(), 0, 'Check-in should stick after reload');
    const result = await night(talent.ctx);
    assert.equal(result.referral.code, invite.code);
    assert.equal(result.referral.visits, 1, 'Count each visit exactly once');
    assert.equal(JSON.stringify(result).includes(guestEmail), false, 'Inviter must not see guest email');
    assert.deepEqual(errors, []);
    console.log(
      name +
        ': talent approval, invitation, guest request, host acceptance, check-in and one attributed visit passed',
    );
  } catch (err) {
    for (const ctx of sessions)
      for (const page of ctx.pages())
        console.error(name, await page.locator('dialog[open]').allTextContents());
    throw err;
  } finally {
    await Promise.all(sessions.map((ctx) => ctx.close()));
    await app.close();
  }
}
const browser = await chromium.launch({ executablePath, args: ['--disable-background-networking'] });
try {
  await flow(browser, false);
  await flow(browser, true);
} finally {
  await browser.close();
}
