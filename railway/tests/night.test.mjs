import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createNight, connect } from '../server/night.mjs';
import {
  choices,
  venues,
  events,
  talent,
  plans,
  roles,
  tables,
  nowInHouston,
  eventDate,
} from '../web/catalog.ts';

const guest = { id: 'guest', name: 'Alex', email: 'alex@example.test', registered: true, host: false };
const other = { ...guest, id: 'other', name: '', email: '', registered: false };
const host = { ...other, id: 'host', host: true };
const create = (overrides = {}) => ({
  action: 'create',
  id: randomUUID(),
  kind: 'Venue',
  subject: 'ny-social',
  guest: 'Alex Guest',
  email: 'Alex@EXAMPLE.test',
  notes: 'By the stage',
  size: 3,
  day: '2027-02-26',
  time: '20:00',
  table: '09',
  phone: '713-555-0111',
  consent: true,
  adult: true,
  ...overrides,
});
const update = (id, state) => ({ action: 'update', id, state });
const reject = (status) => {
  throw Object.assign(new Error('Simulated NY failure'), { status });
};

function fixture(t) {
  // Thursday at 8 pm in Houston, Friday in UTC.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-02-26T02:00:00Z') });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const calls = [],
    records = new Map();
  const desk = {
    submit({ action, receipt, date, time, guests, table, status }) {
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
      if (!row) reject(404);
      if (action === 'cancel') row.status = 'cancelled';
      if (action === 'update') row.status = status;
      return { ...row };
    },
  };
  const bridge = async (body) => {
    calls.push(structuredClone(body));
    return desk.submit(body);
  };
  const open = () => createNight(db, bridge, { info: () => ({}) });
  return { ...open(), open, calls, records, desk };
}

test('saved listings and profile changes are private, durable and limited to the catalog', async (t) => {
  const { change, read, open, calls } = fixture(t);
  const save = (item, active = true) => change(guest, { action: 'save', item, active });
  assert.deepEqual(await read(guest), {
    name: 'Alex',
    email: guest.email,
    mood: 'All venues',
    host: false,
    registered: true,
    billing: {},
    referral: null,
    saved: [],
    requests: [],
    inbox: [],
  });
  await change(guest, { action: 'profile', name: ' Alex G ', mood: 'Dining', host: true });
  for (const x of choices) await save(x.id);
  await save('ny-social');
  const night = await open().read(guest);
  assert.deepEqual(night.saved.sort(), choices.map((x) => x.id).sort());
  assert.equal(night.name, 'Alex G');
  assert.equal(night.mood, 'Dining');
  assert.equal(night.host, false);
  await save('ny-social', false);
  assert.equal((await read(guest)).saved.includes('ny-social'), false);
  assert.deepEqual((await read(other)).saved, []);
  assert.equal((await read(other)).mood, 'All venues');
  await assert.rejects(save('unknown'), { status: 400 });
  await assert.rejects(change(guest, { action: 'profile', name: 'Name', mood: 'unlisted' }), { status: 400 });
  assert.equal(calls.length, 0);
});

test('venue hours, talent, event dates, memberships and applications use their own catalog rules', async (t) => {
  const { change, read, calls } = fixture(t);
  assert.deepEqual(nowInHouston(), { date: '2027-02-25', time: '20:00' });
  const listings = [
    ...venues
      .filter((v) => v.id !== 'ny-social')
      .map((v) => ({ kind: 'Venue', subject: v.id, time: v.hours[0] })),
    ...talent.map((v) => ({ kind: 'Talent', subject: v.id, time: '17:00' })),
    ...events.map((v) => ({ kind: 'Event', subject: v.id, day: eventDate(v), time: v.time })),
    ...plans.map((v) => ({ kind: 'Membership', subject: v.id })),
    ...roles.map((subject) => ({ kind: 'Application', subject })),
  ];
  for (const listing of listings) {
    const data = create({ ...listing, consent: false });
    assert.equal((await change(guest, data)).state, 'Pending');
  }
  const { requests } = await read(guest);
  assert.equal(requests.length, listings.length);
  for (const row of requests) {
    assert.equal(row.table + row.phone + row.nyId, '');
    if (['Membership', 'Application'].includes(row.kind)) {
      assert.deepEqual([row.day, row.time, row.size], ['', '', 1]);
    }
  }
  for (const bad of [
    { subject: 'unknown' },
    { kind: 'Talent', subject: 'malik', time: '17:30' },
    { kind: 'Event', subject: 'velvet', day: '2027-02-27' },
    { kind: 'Event', subject: 'velvet', time: '21:00' },
    { kind: 'Application', subject: 'Venue', notes: ' ' },
    { kind: 'Membership', subject: 'ny-social' },
  ])
    await assert.rejects(change(guest, create(bad)), { status: 400 });
  assert.equal(calls.length, 0);
});

test('NY requires consent and valid contact, table, age, date and party details before transmission', async (t) => {
  const { change, read, calls } = fixture(t);
  for (const bad of [
    { consent: false },
    { consent: undefined },
    { consent: 'true' },
    { adult: false },
    { adult: undefined },
    { size: 0 },
    { size: 13 },
    { size: 1.5 },
    { guest: 'x'.repeat(91) },
    { guest: 'A\nB' },
    { email: 'invalid' },
    { notes: 'x'.repeat(601) },
    { phone: '555' },
    { phone: '555-1234x' },
    { table: '06' },
    { id: 'test' },
    { day: '2027-02-29' },
    { day: '2027-02-24' },
    { day: '2027-02-25' },
    { day: '2027-05-27' },
    { time: '20:30' },
  ])
    await assert.rejects(change(guest, create(bad)), { status: 400 });
  assert.equal(calls.length, 0);
  assert.equal((await read(guest)).requests.length, 0);
  await assert.rejects(change(guest, create({ day: '2027-02-25', time: '21:00', phone: '', table: '' })), {
    status: 400,
  });
  await change(guest, create({ day: '2027-02-26', time: '18:00', phone: '', table: '' }));
  await change(guest, create({ day: '2027-05-26', size: 12, table: tables.at(-1) }));
  assert.equal(calls.length, 2);
});

test('simultaneous submissions use one private receipt and never forward caller-supplied authority', async (t) => {
  const { change, read, calls } = fixture(t);
  const body = create({ owner: other.id, host: true, receipt: 'forged', state: 'Accepted' });
  const [one, two] = await Promise.all([change(guest, body), change(guest, body)]);
  assert.deepEqual(one, two);
  assert.equal(one.state, 'Pending');
  assert.equal(calls.length, 1);
  const { receipt } = calls[0];
  assert.notEqual(receipt, body.id);
  assert.match(receipt, /^[a-f\d-]{36}$/);
  assert.deepEqual(calls[0], {
    action: 'create',
    receipt,
    date: body.day,
    time: body.time,
    guests: 3,
    table: '09',
    name: 'Alex Guest',
    email: 'alex@example.test',
    phone: body.phone,
    notes: body.notes,
    consent: true,
  });
  await assert.rejects(change(other, body), { status: 409 });
  await assert.rejects(change(guest, { ...body, size: 4 }), { status: 409 });
  const mine = await read(guest),
    ops = await read(host),
    stranger = await read(other);
  assert.deepEqual(stranger.requests, []);
  assert.deepEqual(stranger.inbox, []);
  assert.deepEqual(mine.inbox, []);
  assert.deepEqual(ops.inbox, mine.requests);
  assert.equal(mine.requests.length, 1);
  assert.equal(mine.requests[0].nyId, one.nyId);
  for (const key of ['receipt', 'owner', 'synced']) assert.equal(key in mine.requests[0], false);
  assert.deepEqual(calls.slice(1), [
    { action: 'check', receipt },
    { action: 'check', receipt },
  ]);
});

test('only hosts can decide an NY request and only its owner can cancel it', async (t) => {
  const { change, read, records, calls } = fixture(t);
  const { id } = await change(guest, create());
  const { receipt } = calls[0];
  for (const state of ['Accepted', 'Declined']) {
    await assert.rejects(change(guest, update(id, state)), { status: 403 });
  }
  await assert.rejects(change(other, update(id, 'Cancelled')), { status: 409 });
  await assert.rejects(change(host, update(id, 'Cancelled')), { status: 409 });
  assert.equal(calls.length, 1);
  records.get(receipt).status = 'contacted';
  assert.equal((await read(guest)).requests[0].state, 'Contacted');
  assert.equal((await change(host, update(id, 'Accepted'))).state, 'Accepted');
  assert.deepEqual(calls.at(-1), { action: 'update', receipt, status: 'confirmed' });
  await assert.rejects(change(host, update(id, 'Declined')), { status: 409 });
  assert.equal((await change(guest, update(id, 'Cancelled'))).state, 'Cancelled');
  assert.deepEqual(calls.at(-1), { action: 'cancel', receipt });
  await assert.rejects(change(guest, update(id, 'Cancelled')), { status: 409 });
  const second = await change(guest, create());
  const secondReceipt = calls.at(-1).receipt;
  assert.equal((await change(host, update(second.id, 'Declined'))).state, 'Declined');
  assert.deepEqual(calls.at(-1), { action: 'update', receipt: secondReceipt, status: 'declined' });
  await assert.rejects(change(guest, update(second.id, 'Cancelled')), { status: 409 });
  const n = calls.length;
  assert.deepEqual((await read(guest)).requests.map((r) => r.state).sort(), ['Cancelled', 'Declined']);
  assert.equal(calls.length, n);
});

test('host decisions on a local request are serialized and never contact NY', async (t) => {
  const { change, read, calls } = fixture(t);
  const { id } = await change(guest, create({ subject: 'blue' }));
  assert.equal((await read(host)).inbox[0].id, id);
  await assert.rejects(change(other, update(id, 'Cancelled')), { status: 409 });
  await assert.rejects(change(guest, update(id, 'Accepted')), { status: 403 });
  const [accept, decline] = await Promise.allSettled([
    change(host, update(id, 'Accepted')),
    change(host, update(id, 'Declined')),
  ]);
  assert.equal(accept.value.state, 'Accepted');
  assert.equal(decline.reason.status, 409);
  assert.equal((await read(guest)).requests[0].state, 'Accepted');
  await change(guest, update(id, 'Cancelled'));
  assert.equal((await read(host)).inbox[0].state, 'Cancelled');
  assert.equal(calls.length, 0);
});

test('a lost response after NY accepted a booking is reconciled on refresh after a restart', async (t) => {
  const { desk, change, open, calls, records } = fixture(t);
  const data = create(),
    send = desk.submit;
  desk.submit = (body) => {
    send(body);
    reject(503);
  };
  await assert.rejects(change(guest, data), { status: 503 });
  const next = open();
  assert.equal((await next.read(host)).inbox.length, 0);
  const [pending] = (await next.read(guest)).requests;
  assert.equal(pending.state, 'Sending');
  assert.equal(pending.stale, true);
  desk.submit = send;
  records.get(calls[0].receipt).status = 'confirmed';
  const [synced] = (await next.read(guest)).requests;
  assert.equal(synced.state, 'Accepted');
  assert.equal(synced.stale, false);
  assert.equal((await next.change(guest, data)).nyId, synced.nyId);
  assert.equal(calls.filter((c) => c.action === 'create').length, 1);
  assert.equal(records.size, 1);
});

test('a network failure before delivery can be retried with the original NY receipt', async (t) => {
  const { desk, change, read, calls, records } = fixture(t);
  const data = create(),
    send = desk.submit;
  desk.submit = () => reject(503);
  await assert.rejects(change(guest, data), { status: 503 });
  desk.submit = send;
  assert.equal((await read(guest)).requests[0].stale, true);
  const retry = await change(guest, data);
  assert.equal(retry.state, 'Pending');
  assert.deepEqual(calls.at(-1), calls[0]);
  assert.equal(records.size, 1);
  assert.equal((await read(guest)).requests.length, 1);
});

test('initial definitive rejections leave no reservation or pending row', async (t) => {
  const { desk, change, read } = fixture(t);
  for (const status of [400, 429]) {
    desk.submit = () => reject(status);
    await assert.rejects(change(guest, create()), { status });
    assert.deepEqual((await read(guest)).requests, []);
  }
});

test('a rejected retry preserves the receipt for an earlier delivery with a lost response', async (t) => {
  const { desk, change, read, calls, records } = fixture(t);
  const data = create(),
    send = desk.submit;
  desk.submit = (body) => {
    send(body);
    reject(503);
  };
  await assert.rejects(change(guest, data), { status: 503 });
  const { receipt } = calls[0];
  for (const status of [429, 400]) {
    desk.submit = () => reject(status);
    await assert.rejects(change(guest, data), { status });
    assert.equal(calls.at(-1).receipt, receipt);
    const { requests } = await read(guest);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].state, 'Sending');
    assert.equal(requests[0].stale, true);
  }
  desk.submit = send;
  const [recovered] = (await read(guest)).requests;
  assert.equal(recovered.nyId, records.get(receipt).id);
  assert.equal(recovered.state, 'Pending');
  assert.equal(recovered.stale, false);
  assert.equal(records.size, 1);
  assert.deepEqual(calls.at(-1), { action: 'check', receipt });
});

test('invalid NY snapshots cannot overwrite the last trustworthy confirmation', async (t) => {
  const { desk, change, read } = fixture(t);
  const { id, nyId } = await change(guest, create());
  const send = desk.submit;
  for (const wrong of [
    { status: 'not-a-status' },
    { kind: 'event' },
    { id: 'NY-OTHER' },
    { guests: 5 },
    { date: '2027-02-27' },
    { time: '18:00' },
    { table: '10' },
  ]) {
    desk.submit = (body) => ({ ...send(body), status: 'confirmed', ...wrong });
    const [r] = (await read(guest)).requests;
    assert.equal(r.state, 'Pending');
    assert.equal(r.stale, true);
    assert.equal(r.nyId, nyId);
  }
  desk.submit = () => reject(409);
  await assert.rejects(change(host, update(id, 'Accepted')), { status: 409 });
  desk.submit = send;
  const [r] = (await read(guest)).requests;
  assert.equal(r.state, 'Pending');
  assert.equal(r.stale, false);
});

test('rate limits apply per owner, allow replays and reset after the rolling hour', async (t) => {
  const { change, calls } = fixture(t);
  const local = () => create({ subject: 'blue' });
  const first = local();
  await change(guest, first);
  for (let i = 1; i < 30; i++) await change(guest, local());
  await assert.rejects(change(guest, local()), { status: 429 });
  await change(guest, first);
  await change(other, local());
  t.mock.timers.tick(3_600_001);
  await change(guest, local());
  assert.equal(calls.length, 0);
});

test('bridge translates venue errors and fails closed without a secret or usable response', async (t) => {
  const mocked = t.mock.method(globalThis, 'fetch', async () => reject(500));
  await assert.rejects(connect('')({}), { status: 503 });
  assert.equal(mocked.mock.callCount(), 0);
  const bridge = connect('test-secret');
  await assert.rejects(bridge({}), { status: 503 });
  for (const status of [400, 404, 409, 429, 500, 200]) {
    mocked.mock.mockImplementation(async () => new Response('not JSON', { status }));
    await assert.rejects(bridge({}), { status: status === 500 || status === 200 ? 503 : status });
  }
  mocked.mock.mockImplementation(async () => Response.json({ ok: true }));
  const data = { action: 'check', receipt: randomUUID() };
  assert.deepEqual(await bridge(data), { ok: true });
  const [url, options] = mocked.mock.calls.at(-1).arguments;
  assert.equal(url, 'https://nysocial-houston.mellowbuddy65536.chatgpt.site/api/clout');
  assert.equal(options.redirect, 'error');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['x-clout-bridge'], 'test-secret');
  assert.deepEqual(JSON.parse(options.body), data);
});
