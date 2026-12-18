import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { createNight } from '../server/night.mjs';
import { createReferrals } from '../server/referrals.mjs';

const guest = { id: 'guest', registered: false, host: false };
const talent = { id: 'artist', registered: true, host: false };
const peer = { ...talent, id: 'other artist' };
const host = { id: 'host', host: true, registered: false };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  createNight(db, async () => assert.fail('No network expected'), { info: () => ({}) });
  const refs = createReferrals(db);
  const insert = db.prepare('INSERT INTO requests(id,owner,kind,subject,state) VALUES (?,?,?,?,?)');
  const book = (
    owner = guest,
    state = 'Accepted',
    subject = 'ny-social',
    kind = 'Venue',
    id = randomUUID(),
  ) => {
    insert.run(id, owner.id, kind, subject, state);
    return id;
  };
  const approve = (user = talent) => book(user, 'Accepted', 'Talent', 'Application');
  const state = (id, s) => db.prepare('UPDATE requests SET state=? WHERE id=?').run(s, id);
  return { db, book, approve, state, ...refs };
}

test('only registered, approved talent receive a stable and unique code', (t) => {
  const { db, book, approve, info } = fixture(t);
  assert.equal(info(talent), null);
  book(talent, 'Accepted', 'Venue', 'Application');
  book(talent, 'Accepted', 'Talent', 'Talent');
  book(talent, 'Pending', 'Talent', 'Application');
  book(talent, 'Declined', 'Talent', 'Application');
  approve(guest);
  assert.equal(info(guest), null);
  assert.equal(info(talent), null);
  approve();
  approve(peer);
  const first = info(talent);
  assert.match(first.code, /^[A-HJ-NP-Z2-9]{12}$/);
  assert.deepEqual(first, { code: first.code, requests: 0, visits: 0, confirmed: 0 });
  assert.notEqual(info(peer).code, first.code);
  assert.deepEqual(createReferrals(db).info(talent), first);
  assert.equal(info({ ...talent, registered: false }), null);
});

test('invite resolution trims and normalizes, rejects invalid codes, self-referral and revoked approval', (t) => {
  const { approve, info, resolve, state } = fixture(t);
  const accepted = approve(),
    { code } = info(talent);
  for (const empty of ['', null, undefined, '   ']) assert.equal(resolve(guest, empty), '');
  assert.equal(resolve(guest, '  ' + code.toLowerCase() + ' '), code);
  assert.equal(resolve(peer, code), code);
  for (const bad of [
    42,
    {},
    false,
    [code],
    code + 'X',
    'invite',
    'A'.repeat(12) === code ? 'B'.repeat(12) : 'A'.repeat(12),
  ])
    assert.throws(() => resolve(guest, bad), { status: 400 });
  assert.throws(() => resolve(talent, code.toLowerCase()), { status: 400 });
  state(accepted, 'Cancelled');
  assert.equal(info(talent), null);
  assert.throws(() => resolve(guest, code), { status: 400 });
  approve();
  assert.equal(info(talent).code, code);
});

test('attribution is recorded once, only for existing NY Social bookings, including no referral', (t) => {
  const { book, approve, info, lookup, attach } = fixture(t);
  approve();
  approve(peer);
  const { code } = info(talent),
    other = info(peer).code;
  for (const id of [
    randomUUID(),
    book(guest, 'Accepted', 'blue'),
    book(guest, 'Accepted', 'ny-social', 'Talent'),
    book(talent),
  ]) {
    attach(id, code);
    assert.equal(lookup(id), '');
  }
  const id = book();
  attach(id, code);
  attach(id, other);
  attach(id, '');
  assert.equal(lookup(id), code);
  const blank = book();
  attach(blank, '');
  attach(blank, code);
  assert.equal(lookup(blank), '');
  assert.equal(info(talent).requests, 1);
  assert.equal(info(peer).requests, 0);
});

test('receipt retries preserve attribution and an initial rejected request leaves no dangling referral', (t) => {
  const { db, book, approve, info, lookup, attach, state } = fixture(t);
  approve();
  const { code } = info(talent);
  const id = book(guest, 'Sending');
  attach(id, code);
  assert.equal(info(talent).requests, 0);
  assert.equal(lookup(id), code);
  state(id, 'Pending');
  assert.equal(info(talent).requests, 1);
  const rejected = book(guest, 'Sending');
  attach(rejected, code);
  db.prepare("DELETE FROM requests WHERE id=? AND state='Sending'").run(rejected);
  book(guest, 'Pending', 'ny-social', 'Venue', rejected);
  assert.equal(lookup(rejected), '');
  assert.equal(info(talent).requests, 1);
});

test('aggregates track sent requests, confirmations and arrivals while excluding self-referrals after login', (t) => {
  const { db, book, approve, info, attach, checkIn, state, lookup } = fixture(t);
  approve();
  const { code } = info(talent);
  const merged = book(),
    pending = book(peer, 'Pending'),
    cancelled = book(peer, 'Cancelled');
  for (const id of [merged, pending, cancelled]) attach(id, code);
  checkIn(host, merged);
  assert.deepEqual(info(talent), { code, requests: 3, confirmed: 1, visits: 1 });
  state(pending, 'Accepted');
  checkIn(host, pending);
  assert.deepEqual(info(talent), { code, requests: 3, confirmed: 2, visits: 2 });
  db.prepare('UPDATE requests SET owner=? WHERE owner=?').run(talent.id, guest.id);
  assert.equal(lookup(merged), code);
  assert.deepEqual(info(talent), { code, requests: 2, confirmed: 1, visits: 1 });
});

test('only a verified host may check in an accepted NY booking, including one without attribution', (t) => {
  const { db, book, checkIn, arrival } = fixture(t);
  const id = book();
  assert.equal(arrival(id), 0);
  for (const user of [guest, talent, { ...guest, host: 'true' }, null])
    assert.throws(() => checkIn(user, id), { status: 403 });
  for (const bad of [
    randomUUID(),
    book(guest, 'Accepted', 'blue'),
    book(guest, 'Accepted', 'ny-social', 'Event'),
    ...['Pending', 'Sending', 'Contacted', 'Cancelled', 'Declined'].map((s) => book(guest, s)),
  ]) {
    assert.throws(() => checkIn(host, bad), { status: 409 });
    assert.equal(arrival(bad), 0);
  }
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const at = checkIn(host, id);
  assert.equal(at, Date.now());
  t.mock.timers.tick(60_000);
  assert.equal(createReferrals(db).checkIn({ ...host, id: 'second host' }, id), at);
  assert.equal(arrival(id), at);
  assert.deepEqual(
    db
      .prepare('SELECT * FROM arrivals')
      .all()
      .map((r) => ({ ...r })),
    [{ id, owner: guest.id, actor: host.id, arrived: at }],
  );
  assert.throws(() => db.exec('UPDATE arrivals SET arrived=1'), /Arrival already recorded/);
  assert.throws(() => db.exec('DELETE FROM arrivals'), /Arrival already recorded/);
});
