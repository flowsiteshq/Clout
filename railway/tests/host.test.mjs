import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createAccounts } from '../server/accounts.mjs';
import { createHost } from '../server/host.mjs';

const origin = 'https://clout-production-933e.up.railway.app';
function fixture(t, secure = true) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE saved(owner TEXT,item TEXT,PRIMARY KEY(owner,item));
    CREATE TABLE profiles(owner TEXT PRIMARY KEY,name TEXT,mood TEXT);
    CREATE TABLE requests(owner TEXT,id TEXT PRIMARY KEY);`);
  const accounts = createAccounts(db, { secure });
  const secret = randomBytes(32).toString('hex');
  const host = createHost(accounts, { secure, secret });
  const open = (cookie = '', method = 'GET') => {
    const req = { method, headers: { cookie } },
      headers = {};
    const res = {
      getHeader: (key) => headers[key],
      setHeader: (key, value) => {
        headers[key] = value;
      },
      end() {
        res.ended = true;
      },
    };
    const user = accounts.identify(req, res);
    return {
      req,
      res,
      user,
      headers,
      get cookies() {
        return [headers['Set-Cookie'] || []].flat().map((s) => s.split(';')[0]);
      },
      run: (path) => host(req, res, new URL(path, origin), user),
    };
  };
  const start = (cookie) => {
    const browser = open(cookie);
    browser.run('/auth/host');
    const url = new URL(browser.headers.Location);
    const state = url.searchParams.get('state');
    const proof = (ts = Date.now()) => {
      const sig = createHmac('sha256', secret)
        .update('clout-host:' + state + ':' + ts)
        .digest('hex');
      return '/auth/host/return?state=' + state + '&ts=' + ts + '&sig=' + sig;
    };
    return { browser, url, state, proof, cookie: [cookie, ...browser.cookies].filter(Boolean).join('; ') };
  };
  return { accounts, open, start, host };
}

test('new browser, signed host return, secure cookies, no session fixation or replay', (t) => {
  const { open, start } = fixture(t);
  const { browser, url, state, proof, cookie } = start();
  assert.equal(
    url.origin + url.pathname,
    'https://nysocial-houston.mellowbuddy65536.chatgpt.site/clout-host',
  );
  assert.match(state, /^[0-9a-f-]{36}$/);
  assert.equal(url.searchParams.size, 1);
  assert.equal(browser.res.statusCode, 302);
  assert.equal(browser.headers['Referrer-Policy'], 'no-referrer');
  assert.match(
    browser.headers['Set-Cookie'][1],
    /^__Host-clout-host=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/,
  );
  const callback = proof(),
    second = open(cookie);
  second.run(callback);
  assert.equal(second.headers.Location, '/#ops');
  assert.equal(second.res.statusCode, 302);
  assert.equal(second.res.ended, true);
  assert.match(second.headers['Set-Cookie'][1], /Max-Age=0/);
  assert.notEqual(second.cookies[0], browser.cookies[0]);
  const signed = open(second.cookies[0]);
  assert.equal(signed.user.host, true);
  assert.equal(signed.user.id, browser.user.id);
  assert.equal(open(cookie).user.host, false);
  assert.throws(() => open(cookie).run(callback), { status: 403 });
  assert.throws(() => signed.run(callback), { status: 403 });
});

test('invalid proof, invalid times, duplicate values and different nonces fail closed', (t) => {
  const { open, start } = fixture(t);
  const { browser, proof, cookie } = start();
  for (const uri of [
    proof().slice(0, -1) + 'x',
    proof().replace(/sig=.*/, 'sig=' + '0'.repeat(64)),
    proof(Date.now() - 120_001),
    proof(Date.now() + 120_000),
    proof() + '&ts=1',
    proof() + '&next=https://example.invalid/',
  ]) {
    assert.throws(() => open(cookie).run(uri), { status: 403 });
  }
  assert.throws(() => open(cookie, 'POST').run(proof()), { status: 405 });
  assert.throws(() => open(browser.cookies[0]).run(proof()), { status: 403 });
  assert.throws(() => open(browser.cookies[1]).run(proof()), { status: 403 });
  assert.throws(() => open(browser.cookies[0] + '; ' + start().browser.cookies[1]).run(proof()), {
    status: 403,
  });
  assert.equal(open(cookie).user.host, false);
});

test('same user with another session cannot reuse the original host proof', async (t) => {
  const { accounts, open, start } = fixture(t, false);
  const login = { email: 'guest@example.invalid', name: 'A guest', password: 'a valid password here' };
  const a = open();
  await accounts.auth(a.user, { ...login, action: 'register' }, a.req, a.res);
  const b = open();
  await accounts.auth(b.user, { ...login, action: 'login' }, b.req, b.res);
  const { browser, proof, cookie } = start(a.cookies[0]);
  const wrong = open(b.cookies[0] + '; ' + browser.cookies[0]);
  assert.equal(wrong.user.id, browser.user.id);
  assert.throws(() => wrong.run(proof()), { status: 403 });
  open(cookie).run(proof());
  assert.equal(open(b.cookies[0]).user.host, false);
});

test('expired challenge and unconfigured secret cannot promote a session', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { accounts, open, start } = fixture(t);
  const { cookie, proof } = start();
  t.mock.timers.tick(600_001);
  assert.throws(() => open(cookie).run(proof()), { status: 403 });
  const { user, req, res } = open();
  assert.throws(() => createHost(accounts, { secret: '' })(req, res, new URL('/auth/host', origin), user), {
    status: 503,
  });
});
