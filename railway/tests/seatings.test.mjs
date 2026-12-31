import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import jpeg from 'jpeg-js';
import { createNight, fail } from '../server/night.mjs';
import { createPass } from '../server/pass.mjs';
import { tableStart, tableEnd } from '../web/catalog.ts';

const owner = { id: 'guest', registered: true, name: 'Alex', email: 'alex@example.invalid' };
const other = { ...owner, id: 'another', email: 'other@example.invalid' };
const host = { id: 'host', host: true, registered: false };
const anon = { id: 'anon', registered: false };
const day = '2027-02-26';
const start = Date.parse('2027-02-27T03:00:00Z'); // 9 pm Houston
const minute = 60000;
const details = {
  name: 'Alex Guest',
  phone: '713-555-0111',
  birthDate: '1998-10-15',
  manual: true,
  preference: 'Private profile notes',
};
function reservation(props = {}) {
  return {
    action: 'create',
    id: randomUUID(),
    kind: 'Venue',
    subject: 'ny-social',
    source: 'ny-social',
    guest: details.name,
    phone: details.phone,
    email: owner.email,
    size: 3,
    day,
    time: '21:00',
    table: '09',
    notes: '',
    adult: true,
    terms: true,
    consent: true,
    ...props,
  };
}
const update = (id, state = 'Accepted') => ({ action: 'update', id, state });
const pay = (id) => ({ action: 'payTable', id });
const admit = (id) => ({ action: 'checkIn', id, idChecked: true });

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: start - 5 * 60 * minute });
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  t.after(() => db.close());
  const pass = createPass(db, randomBytes(32).toString('hex'));
  const records = new Map(),
    calls = [],
    money = new Map();
  const gateway = { enabled: true, test: false, offline: false };
  const info = (id) => ({
    enabled: gateway.enabled,
    test: gateway.test,
    status: 'unpaid',
    expiresAt: 0,
    ...money.get(id),
  });
  const tables = {
    info,
    async checkout(user, row) {
      if (!gateway.enabled) fail(503, 'Disabled');
      assert.equal(row.owner, user.id);
      assert.equal(row.state, 'Accepted');
      assert.equal(row.time >= '21:00', true);
      assert.equal(row.amount, undefined);
      calls.push({ action: 'checkout', id: row.id });
      money.set(row.id, { status: 'open', expiresAt: Date.now() + 31 * minute });
      return { url: 'https://checkout.stripe.com/c/pay/fixture' };
    },
    async refresh(id) {
      if (gateway.offline) fail(503, 'Gateway offline');
      const p = info(id);
      if (p.status === 'open' && p.expiresAt <= Date.now()) money.set(id, { status: 'expired' });
      return info(id);
    },
    async cancel(id) {
      calls.push({ action: 'expire', id });
      if (gateway.offline) fail(503, 'Gateway offline');
      if (['paid', 'processing', 'review'].includes(info(id).status)) fail(409, 'Contact host');
      if (info(id).status === 'open') money.set(id, { status: 'expired' });
    },
  };
  async function bridge(body) {
    calls.push(body);
    const { action, receipt, date, time, guests, table, status } = body;
    if (action === 'create' && !records.has(receipt)) {
      records.set(receipt, {
        id: 'NY-' + randomUUID(),
        kind: 'table',
        status: 'pending',
        date,
        time,
        guests,
        table,
      });
    }
    const row = records.get(receipt);
    if (!row) fail(404, 'Unknown receipt');
    // The NY host desk checks occupancy inside its single approval statement.
    if (action === 'update' && status === 'confirmed' && row.table) {
      for (const held of records.values()) {
        if (held === row || held.status !== 'confirmed' || held.table !== row.table) continue;
        if (Math.abs(tableStart(held.date, held.time) - tableStart(row.date, row.time)) < 120 * minute)
          fail(409, 'Venue already accepted another guest');
      }
    }
    if (action === 'update') row.status = status;
    if (action === 'cancel') row.status = 'cancelled';
    return { ...row };
  }
  const open = () => createNight(db, bridge, { info: () => ({ enabled: false }), tables }, pass);
  const night = open();
  async function approved(props = {}) {
    const { id } = await night.change(owner, reservation(props));
    assert.equal((await night.change(host, update(id))).state, 'Accepted');
    return id;
  }
  return { ...night, open, pass, records, calls, money, gateway, approved };
}

test('overlapping approvals from the two platforms leave a single eligible checkout', async (t) => {
  const { pass, change, read, calls } = fixture(t);
  pass.save(owner, details);
  pass.save(other, details);
  const a = await change(owner, reservation());
  const b = await change(other, reservation({ source: 'clout', email: other.email, time: '22:00' }));
  const attempts = await Promise.allSettled([change(host, update(a.id)), change(host, update(b.id))]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(attempts.find((x) => x.status === 'rejected').reason.status, 409);
  const queue = (await read(host)).inbox;
  assert.deepEqual(queue.map((row) => row.state).sort(), ['Accepted', 'Pending']);
  for (const row of queue) {
    const checkout = change(row.id === a.id ? owner : other, pay(row.id));
    if (row.state === 'Accepted') await checkout;
    else await assert.rejects(checkout, { status: 409 });
  }
  assert.equal(calls.filter((c) => c.action === 'checkout').length, 1);
});

test('late bookings require an authenticated, complete Clout profile and consent before sharing', async (t) => {
  const { pass, change, calls, read } = fixture(t);
  await assert.rejects(change(anon, reservation()), { status: 401 });
  await assert.rejects(change(owner, reservation()), { status: 400 });
  pass.save(owner, details);
  for (const bad of [
    { guest: 'Another Guest' },
    { phone: '713-555-0182' },
    { email: other.email },
    { terms: false },
    { consent: false },
    { table: '' },
    { source: 'unknown' },
  ])
    await assert.rejects(change(owner, reservation(bad)), { status: 400 });
  assert.equal(calls.length, 0);
  assert.equal((await read(owner)).requests.length, 0);
  await change(owner, reservation({ state: 'Accepted', paid: true, amount: 1 }));
  assert.equal(calls[0].tableOffer, 'clout-99');
  for (const field of [
    'birthDate',
    'memberId',
    'preference',
    'portrait',
    'photo',
    'amount',
    'paid',
    'owner',
  ])
    assert.equal(field in calls[0], false);
  const me = await read(owner),
    staff = await read(host);
  assert.equal(me.requests[0].state, 'Pending');
  assert.equal(me.requests[0].offer.status, 'unpaid');
  assert.equal(me.requests[0].offer.source, 'ny-social');
  assert.equal(me.pass.complete, true);
  assert.equal(staff.inbox[0].offer.memberId, undefined);
  assert.doesNotMatch(JSON.stringify(staff), /1998-10-15|Private profile notes/);
  assert.deepEqual((await read(other)).requests, []);
});

test('both 9 and 10 pm last exactly two hours across midnight and daylight saving changes', async (t) => {
  const { pass, approved, read, open } = fixture(t);
  pass.save(owner, details);
  const a = await approved(),
    b = await approved({ time: '22:00', table: 'T2', source: 'clout' });
  const offers = Object.fromEntries((await open().read(owner)).requests.map((r) => [r.id, r.offer]));
  assert.equal(offers[a].start, start);
  assert.equal(offers[b].start, start + 60 * minute);
  assert.equal(offers[b].source, 'clout');
  assert.equal(offers[a].end - start, 120 * minute);
  assert.equal(offers[b].end, Date.parse('2027-02-27T06:00:00Z'));
  assert.equal(tableEnd('22:00'), '12:00 AM');
  assert.equal(tableStart('2027-03-14', '21:00'), Date.parse('2027-03-15T02:00:00Z'));
  assert.equal(tableStart('2027-11-07', '21:00'), Date.parse('2027-11-08T03:00:00Z'));
  assert.equal((await read(host)).inbox.length, 2);
});

test('early approvals block overlapping late tables only, including previously pending requests', async (t) => {
  const { pass, change, approved, unavailable, read, calls } = fixture(t);
  pass.save(owner, details);
  const pending = await change(owner, reservation());
  const early = await approved({ time: '20:00', terms: false });
  assert.equal(calls.find((c) => c.action === 'create' && c.time === '20:00').tableOffer, undefined);
  assert.equal((await read(owner)).requests.find((r) => r.id === early).offer, undefined);
  await assert.rejects(change(owner, pay(early)), { status: 403 });
  assert.deepEqual(unavailable(day, '21:00'), ['09']);
  assert.deepEqual(unavailable(day, '22:00'), []);
  await assert.rejects(change(host, update(pending.id)), { status: 409 });
  await assert.rejects(change(owner, reservation()), { status: 409 });
  await approved({ time: '22:00' });
  assert.deepEqual(unavailable(day, '21:00'), ['09']);
  assert.deepEqual(unavailable(day, '22:00'), ['09']);
  assert.deepEqual(unavailable('2027-02-27', '21:00'), []);
  await approved({ table: 'T2' });
  assert.deepEqual(unavailable(day, '22:00').sort(), ['09', 'T2']);
});

test('only the owner can pay after fresh host approval, and disabled checkout cannot grant entry', async (t) => {
  const { pass, gateway, change, read, records, calls } = fixture(t);
  pass.save(owner, details);
  const { id } = await change(owner, reservation());
  await assert.rejects(change(owner, pay(id)), { status: 409 });
  await assert.rejects(change(owner, update(id)), { status: 403 });
  await change(host, update(id));
  for (const actor of [host, other, anon]) await assert.rejects(change(actor, pay(id)), { status: 403 });
  gateway.enabled = false;
  assert.equal((await read(owner)).tablePayments, false);
  await assert.rejects(change(owner, pay(id)), { status: 503 });
  gateway.enabled = true;
  assert.equal((await read(owner)).tablePayments, true);
  const record = records.get(calls[0].receipt);
  record.status = 'cancelled';
  await assert.rejects(change(owner, pay(id)), { status: 409 });
  assert.equal(
    calls.some((c) => c.action === 'checkout'),
    false,
  );
  assert.equal((await read(owner)).requests[0].state, 'Cancelled');
  await assert.rejects(change(host, admit(id)), { status: 409 });
});

test('cancellation closes payment first, retains a hold on failures and never self-cancels a paid table', async (t) => {
  const { pass, approved, change, unavailable, calls, gateway, money } = fixture(t);
  pass.save(owner, details);
  const id = await approved();
  const result = await change(owner, { ...pay(id), amount: 1 });
  assert.match(result.url, /^https:\/\/checkout\.stripe\.com\//);
  gateway.offline = true;
  await assert.rejects(change(owner, update(id, 'Cancelled')), { status: 503 });
  assert.deepEqual(unavailable(day, '22:00'), ['09']);
  gateway.offline = false;
  await change(owner, update(id, 'Cancelled'));
  assert.deepEqual(
    calls.slice(-2).map((c) => c.action),
    ['expire', 'cancel'],
  );
  assert.deepEqual(unavailable(day, '22:00'), []);
  const second = await approved();
  money.set(second, { status: 'paid' });
  await assert.rejects(change(owner, update(second, 'Cancelled')), { status: 409 });
  assert.deepEqual(unavailable(day, '21:00'), ['09']);
});

test('payment cutoff, expired sessions and background cleanup release only after gateway confirmation', async (t) => {
  const { pass, approved, change, maintain, unavailable, read, gateway } = fixture(t);
  pass.save(owner, details);
  const a = await approved(),
    b = await approved({ table: 'T1' });
  const pending = await change(owner, reservation({ table: 'T2' }));
  await change(owner, pay(a));
  t.mock.timers.tick(31 * minute);
  gateway.offline = true;
  await maintain();
  assert.deepEqual(unavailable(day, '21:00').sort(), ['09', 'T1']);
  gateway.offline = false;
  await maintain();
  assert.deepEqual(unavailable(day, '21:00'), ['T1']);
  t.mock.timers.setTime(start - 31 * minute);
  await assert.rejects(change(owner, reservation()), { status: 409 });
  await assert.rejects(change(host, update(pending.id)), { status: 409 });
  await maintain();
  assert.deepEqual(unavailable(day, '21:00'), []);
  const records = (await read(owner)).requests;
  assert.equal(records.find((r) => r.id === a).offer.status, 'expired');
  assert.equal(records.find((r) => r.id === b).state, 'Cancelled');
});

test('only a live paid guest in the arrival window may show a photo to the host and check in once', async (t) => {
  const { pass, approved, change, photo, money, read, gateway } = fixture(t);
  const image = jpeg.encode({ width: 400, height: 400, data: Buffer.alloc(400 * 400 * 4, 120) }).data;
  pass.save(owner, {
    ...details,
    manual: false,
    consent: true,
    photo: 'data:image/jpeg;base64,' + image.toString('base64'),
  });
  const id = await approved();
  money.set(id, { status: 'paid' });
  await assert.rejects(photo(host, id), { status: 403 });
  await assert.rejects(change(host, admit(id)), { status: 409 });
  t.mock.timers.setTime(start - 60 * minute);
  for (const status of ['open', 'processing', 'review', 'refunded']) {
    money.set(id, { status, expiresAt: start });
    await assert.rejects(change(host, admit(id)), { status: 409 });
    await assert.rejects(photo(host, id), { status: 403 });
  }
  money.set(id, { status: 'paid' });
  gateway.test = true;
  assert.equal((await read(owner)).tablePayments, false);
  await assert.rejects(change(host, admit(id)), { status: 409 });
  await assert.rejects(photo(host, id), { status: 403 });
  gateway.test = false;
  assert.equal((await read(owner)).requests[0].offer.memberId, undefined);
  const staff = (await read(host)).inbox[0].offer;
  assert.equal(staff.showPhoto, true);
  assert.equal(staff.memberId, pass.read(owner).memberId);
  for (const actor of [other, anon, owner]) {
    await assert.rejects(photo(actor, id), { status: 403 });
    await assert.rejects(change(actor, admit(id)), { status: 403 });
  }
  assert.deepEqual(await photo(host, id), await photo(owner));
  await assert.rejects(change(host, { action: 'checkIn', id }), { status: 400 });
  const accepted = await change(host, admit(id));
  assert.equal(accepted.checkedIn, Date.now());
  await assert.rejects(photo(host, id), { status: 403 });
  t.mock.timers.tick(minute);
  assert.deepEqual(await change(host, admit(id)), accepted);
});

test('door ID option remains available without a photo and check-in ends at the two-hour boundary', async (t) => {
  const { pass, approved, change, money, photo, read } = fixture(t);
  pass.save(owner, details);
  const a = await approved(),
    b = await approved({ table: '10' });
  money.set(a, { status: 'paid' });
  money.set(b, { status: 'paid' });
  t.mock.timers.setTime(start);
  assert.equal((await read(host)).inbox[0].offer.showPhoto, false);
  await assert.rejects(photo(host, a), { status: 404 });
  assert.equal((await change(host, admit(a))).checkedIn, start);
  t.mock.timers.setTime(start + 120 * minute);
  await assert.rejects(change(host, admit(b)), { status: 409 });
});
