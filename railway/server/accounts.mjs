import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { isIP } from 'node:net';

const derive = promisify(scrypt);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const minute = 60_000;
const day = 1440 * minute;
const invalid = 'Unable to sign in. Check your email and password.';
const wait = 'Too many attempts. Please try again later.';
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const retry = () => fail(409, 'Your session changed. Reload the page and try again.');

export function createAccounts(db, { secure = true } = {}) {
  const key = secure ? '__Host-clout' : 'clout-dev';
  const keys = new WeakMap();
  let active = 0,
    nextCleanup = 0;
  db.exec(`
    CREATE TABLE IF NOT EXISTS clout_accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
      salt BLOB NOT NULL, verifier BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clout_sessions (
      token TEXT PRIMARY KEY, owner TEXT NOT NULL,
      expires INTEGER NOT NULL, host_until INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS clout_session_expiry ON clout_sessions(expires);
    CREATE TABLE IF NOT EXISTS clout_attempts (
      bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL
    );
  `);

  const lookup = db.prepare(`SELECT s.owner AS id, s.host_until, a.name, a.email
    FROM clout_sessions s LEFT JOIN clout_accounts a ON a.id=s.owner
    WHERE s.token=? AND s.expires>?`);
  function identity(req, token) {
    const record = lookup.get(token, Date.now());
    if (!record) return null;
    keys.set(req, token);
    return {
      id: record.id,
      name: record.name ?? '',
      email: record.email ?? '',
      registered: !!record.email,
      host: record.host_until > Date.now(),
    };
  }

  // Never trust the caller's copy of registered/host, including after async scrypt.
  function current(req, user) {
    const state = identity(req, keys.get(req) || '');
    if (!state || state.id !== user?.id) retry();
    return state;
  }

  function issue(req, res, owner, registered, host = false) {
    const raw = randomBytes(32).toString('hex'),
      token = digest(raw);
    const lifetime = (registered ? 30 : 90) * day;
    db.prepare('INSERT INTO clout_sessions VALUES (?,?,?,?)').run(
      token,
      owner,
      Date.now() + lifetime,
      host ? Date.now() + 60 * minute : 0,
    );
    if (keys.has(req)) db.prepare('DELETE FROM clout_sessions WHERE token=?').run(keys.get(req));
    const cookie =
      key +
      '=' +
      raw +
      '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
      lifetime / 1000 +
      (secure ? '; Secure' : '');
    const prior = [res.getHeader?.('Set-Cookie') || []].flat().filter((v) => !v.startsWith(key + '='));
    res.setHeader('Set-Cookie', prior.length ? [...prior, cookie] : cookie);
    return identity(req, token);
  }

  function identify(req, res) {
    const now = Date.now();
    if (now >= nextCleanup) {
      db.prepare('DELETE FROM clout_sessions WHERE expires<=?').run(now);
      db.prepare('DELETE FROM clout_attempts WHERE until<=?').run(now);
      nextCleanup = now + 15 * minute;
    }
    const cookie = (req.headers.cookie || '')
      .split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(key + '='));
    const token = keys.get(req) || (cookie && digest(cookie.slice(key.length + 1)));
    return (token && identity(req, token)) || issue(req, res, randomUUID(), false);
  }

  function throttle(scope, limit) {
    const now = Date.now();
    const row = db
      .prepare(
        `INSERT INTO clout_attempts VALUES (?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET
        count=CASE WHEN until<=? THEN 1 ELSE count+1 END,
        until=CASE WHEN until<=? THEN excluded.until ELSE until END
      RETURNING count`,
      )
      .get(digest(scope), now + 15 * minute, now, now);
    if (row.count > limit) fail(429, wait);
  }

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function merge(from, to) {
    db.prepare('UPDATE requests SET owner=? WHERE owner=?').run(to, from);
    db.prepare('INSERT OR IGNORE INTO saved(owner,item) SELECT ?,item FROM saved WHERE owner=?').run(
      to,
      from,
    );
    db.prepare('DELETE FROM saved WHERE owner=?').run(from);
    // An existing account preference wins over a guest preference.
    db.prepare(
      'INSERT OR IGNORE INTO profiles(owner,name,mood) SELECT ?,name,mood FROM profiles WHERE owner=?',
    ).run(to, from);
    db.prepare('DELETE FROM profiles WHERE owner=?').run(from);
  }

  async function auth(user, data, req, res) {
    const state = current(req, user);
    const { action, password } = data || {};
    if (action === 'logout') return transaction(() => issue(req, res, randomUUID(), false));
    if (!['login', 'register'].includes(action)) fail(400, 'Unknown account action.');
    if (state.registered) fail(409, 'Sign out first to switch accounts.');
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    const joining = action === 'register';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      fail(400, 'Enter a valid email address.');
    if (joining && (!name || name.length > 96)) fail(400, 'Enter a name of up to 96 characters.');
    if (typeof password !== 'string' || password.length < 12 || password.length > 128 || !password.trim())
      fail(400, joining ? 'Use a password of 12–128 characters.' : invalid);

    // The account and guest limits work independently of the proxy's IP headers.
    const edge = req.headers['x-forwarded-for']?.split(',').at(-1)?.trim();
    throttle('ip:' + (isIP(edge || '') ? edge : req.socket?.remoteAddress || 'local'), 80);
    throttle('guest:' + state.id, 18);
    throttle('mail:' + email, 10);
    if (active >= 3) fail(429, wait);
    const account = db.prepare('SELECT id,salt,verifier FROM clout_accounts WHERE email=?').get(email);
    const salt = !joining && account ? account.salt : randomBytes(16);
    let hash;
    active++;
    try {
      // Spend the same hash work for unknown addresses and incorrect passwords.
      hash = await derive(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    } finally {
      active--;
    }

    return transaction(() => {
      if (current(req, user).registered) retry();
      let owner = state.id;
      if (joining) {
        const added = db
          .prepare('INSERT OR IGNORE INTO clout_accounts VALUES (?,?,?,?,?)')
          .run(owner, name, email, salt, hash);
        if (!added.changes) fail(400, 'Could not create an account. Check your details or sign in.');
      } else {
        if (!timingSafeEqual(hash, account?.verifier || Buffer.alloc(32)) || !account) fail(401, invalid);
        owner = account.id;
        merge(state.id, owner);
      }
      db.prepare('DELETE FROM clout_attempts WHERE bucket=?').run(digest('mail:' + email));
      return issue(req, res, owner, true);
    });
  }

  // Only the server's verified NY Social host callback may call this method.
  function promote(user, req, res) {
    const state = current(req, user);
    return transaction(() => issue(req, res, state.id, state.registered, true));
  }

  return { identify, auth, promote };
}
