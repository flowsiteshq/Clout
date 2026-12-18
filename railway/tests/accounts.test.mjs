import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAccounts } from '../server/accounts.mjs';

const signup = {
  action: 'register',
  name: 'Guest Example',
  email: 'Test@Example.invalid',
  password: 'a long sample passphrase',
};
const login = { ...signup, action: 'login', email: 'test@example.invalid' };
function fixture(t, secure = true) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE saved(owner TEXT,item TEXT,PRIMARY KEY(owner,item));
    CREATE TABLE profiles(owner TEXT PRIMARY KEY,name TEXT,mood TEXT);
    CREATE TABLE requests(owner TEXT,id TEXT PRIMARY KEY);`);
  const api = createAccounts(db, { secure });
  const open = (cookie = '') => {
    const req = { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } };
    const res = {
      getHeader() {
        return this.value;
      },
      setHeader(k, v) {
        assert.equal(k, 'Set-Cookie');
        this.value = v;
      },
    };
    const user = api.identify(req, res);
    return {
      user,
      req,
      res,
      auth: (data) => api.auth(user, data, req, res),
      promote: () => api.promote(user, req, res),
      get cookie() {
        return res.value?.split(';')[0] || cookie;
      },
    };
  };
  return { db, api, open };
}

test('private session survives a browser return, expires and never stores its raw bearer value', (t) => {
  const { db, open } = fixture(t);
  const first = open(),
    token = first.cookie.split('=')[1];
  assert.match(first.cookie, /^__Host-clout=[0-9a-f]{64}$/);
  assert.match(first.res.value, /Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  assert.notEqual(db.prepare('SELECT token FROM clout_sessions').get().token, token);
  assert.deepEqual(open('other=x; ' + first.cookie + '; foo=bar').user, first.user);
  assert.notEqual(open('__Host-clout=invalid').user.id, first.user.id);
  db.prepare('UPDATE clout_sessions SET expires=0 WHERE owner=?').run(first.user.id);
  assert.notEqual(open(first.cookie).user.id, first.user.id);
});

test('guest upgrade retains data, rotates credentials and prevents host impersonation', async (t) => {
  const { db, open } = fixture(t, false);
  const guest = open(),
    old = guest.cookie;
  assert.match(old, /^clout-dev=/);
  assert.doesNotMatch(guest.res.value, /Secure/);
  db.prepare("INSERT INTO requests VALUES (?,'one')").run(guest.user.id);
  const user = await guest.auth({ ...signup, host: true, role: 'host' });
  assert.equal(user.id, guest.user.id);
  assert.equal(user.registered, true);
  assert.equal(user.host, false);
  assert.equal(user.email, login.email);
  assert.notEqual(guest.cookie, old);
  assert.equal(open(old).user.registered, false);
  const next = open(guest.cookie);
  assert.deepEqual(next.user, user);
  assert.equal(db.prepare('SELECT owner FROM requests').get().owner, user.id);
  await assert.rejects(next.auth({ action: 'promote' }), { status: 400 });
  await assert.rejects(next.auth(login), { status: 409 });
  const session = next.cookie;
  const loggedOut = await next.auth({ action: 'logout' });
  assert.equal(loggedOut.registered, false);
  assert.notEqual(loggedOut.id, user.id);
  assert.notEqual(open(session).user.id, user.id);
});

test('sign-in merges favorites and requests, preserves account preferences and invalidates old guest sessions', async (t) => {
  const { db, open } = fixture(t);
  const a = await open().auth(signup),
    b = open(),
    old = b.cookie;
  const racing = open(old);
  for (const [id, name] of [
    [a.id, 'member'],
    [b.user.id, 'guest'],
  ]) {
    db.prepare("INSERT INTO saved VALUES (?,'ny-social')").run(id);
    db.prepare('INSERT INTO requests VALUES (?,?)').run(id, name);
    db.prepare('INSERT INTO profiles VALUES (?,?,?)').run(id, name, 'Dining');
  }
  db.prepare("INSERT INTO saved VALUES (?,'noir')").run(b.user.id);
  const signed = await b.auth(login);
  assert.equal(signed.id, a.id);
  assert.equal(signed.host, false);
  assert.notEqual(b.cookie, old);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM requests WHERE owner=?').get(signed.id).n, 2);
  assert.deepEqual(
    db
      .prepare('SELECT item FROM saved WHERE owner=? ORDER BY item')
      .all(signed.id)
      .map((v) => v.item),
    ['noir', 'ny-social'],
  );
  assert.equal(db.prepare('SELECT name FROM profiles WHERE owner=?').get(signed.id).name, 'member');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM profiles WHERE owner=?').get(b.user.id).n, 0);
  assert.throws(() => racing.promote(), { status: 409 });
  assert.equal(open(old).user.registered, false);
  const c = open();
  db.prepare('DELETE FROM profiles').run();
  db.prepare("INSERT INTO profiles VALUES (?,'new guest','Lounge')").run(c.user.id);
  await c.auth(login);
  assert.equal(db.prepare('SELECT name FROM profiles WHERE owner=?').get(a.id).name, 'new guest');
});

test('incorrect and unknown credentials report the same error; failures preserve the guest and throttle by account', async (t) => {
  const { open } = fixture(t);
  await open().auth(signup);
  const guest = open(),
    before = guest.cookie;
  await assert.rejects(guest.auth(signup), { status: 400 });
  await assert.rejects(guest.auth({ ...signup, password: 'short' }), { status: 400 });
  const wrong = { ...login, password: 'wrong long sample password' };
  const bad = await guest.auth(wrong).catch((e) => e);
  const unknown = await guest.auth({ ...wrong, email: 'unavailable@example.invalid' }).catch((e) => e);
  assert.equal(bad.status, 401);
  assert.equal(unknown.status, bad.status);
  assert.equal(unknown.message, bad.message);
  assert.equal(guest.cookie, before);
  for (let n = 0; n < 8; n++) await assert.rejects(open().auth(wrong), { status: 401 });
  await assert.rejects(open().auth(wrong), { status: 429 });
});

test('only the promoted session has a short lived host role; login never restores it', async (t) => {
  const { db, open } = fixture(t);
  const alice = open();
  await alice.auth(signup);
  const first = open(alice.cookie),
    before = first.cookie;
  assert.equal(first.promote().host, true);
  assert.notEqual(first.cookie, before);
  assert.equal(open(before).user.host, false);
  assert.equal(open(first.cookie).user.host, true);
  const other = open();
  assert.equal((await other.auth(login)).host, false);
  db.exec('UPDATE clout_sessions SET host_until=0');
  assert.equal(open(first.cookie).user.host, false);
  const anon = open();
  anon.promote();
  assert.equal((await open(anon.cookie).auth(login)).host, false);
});

test('racing registrations can create exactly one account for a guest session', async (t) => {
  const { open, db } = fixture(t);
  const a = open(),
    b = open(a.cookie);
  const results = await Promise.allSettled([
    a.auth(signup),
    b.auth({ ...signup, email: 'different@example.invalid' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clout_accounts').get().n, 1);
});
