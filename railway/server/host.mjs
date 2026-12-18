import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const issuer = 'https://nysocial-houston.mellowbuddy65536.chatgpt.site/clout-host';
const challengeTTL = 600_000,
  proofTTL = 120_000;
const digest = (value) => createHash('sha256').update(value).digest();
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const deny = () => fail(403, 'Host verification failed or expired. Start host sign-in again.');

export function createHost(accounts, { secure = true, secret } = {}) {
  const pending = new Map();
  const sessionKey = secure ? '__Host-clout' : 'clout-dev';
  const nonceKey = secure ? '__Host-clout-host' : 'clout-host-dev';

  return function host(req, res, url, user) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method !== 'GET') fail(405, 'Open the host sign-in link in your browser.');
    if (!secret || !secret.length) fail(503, 'Host sign-in is temporarily unavailable.');
    const redirect = (path) => {
      res.statusCode = 302;
      res.setHeader('Location', path);
      res.end();
    };
    // identify() may already have issued a new session on this request.
    const outgoing = [res.getHeader('Set-Cookie') || []].flat();
    const values = [
      ...outgoing.map((v) => v.split(';')[0]),
      ...(req.headers.cookie || '').split(';').map((v) => v.trim()),
    ];
    const read = (key) => values.find((v) => v.startsWith(key + '='))?.slice(key.length + 1);
    const nonceCookie = (value) => {
      const prior = [res.getHeader('Set-Cookie') || []].flat().filter((v) => !v.startsWith(nonceKey + '='));
      const flags = '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (value ? challengeTTL / 1000 : 0);
      res.setHeader('Set-Cookie', [...prior, nonceKey + '=' + value + flags + (secure ? '; Secure' : '')]);
    };
    const session = read(sessionKey);
    if (!session || !user?.id) deny();
    const now = Date.now();
    for (const [key, item] of pending) {
      if (item.expires > now) break;
      pending.delete(key);
    }
    if (url.pathname === '/auth/host') {
      if (pending.size >= 4096) fail(429, 'Please retry host sign-in in a few minutes.');
      const state = randomUUID(),
        nonce = randomBytes(32).toString('hex');
      pending.set(state, {
        owner: user.id,
        session: digest(session),
        nonce: digest(nonce),
        expires: now + challengeTTL,
      });
      nonceCookie(nonce);
      return redirect(issuer + '?state=' + state);
    }
    if (url.pathname !== '/auth/host/return') fail(404, 'Unknown host sign-in path.');
    const params = url.searchParams;
    const state = params.get('state'),
      ts = params.get('ts'),
      sig = params.get('sig');
    const item = pending.get(state),
      nonce = read(nonceKey);
    if (
      params.size !== 3 ||
      !item ||
      item.expires <= now ||
      item.owner !== user.id ||
      !nonce ||
      !timingSafeEqual(item.nonce, digest(nonce)) ||
      !timingSafeEqual(item.session, digest(session)) ||
      !/^\d{13}$/.test(ts) ||
      now - Number(ts) >= proofTTL ||
      Number(ts) > now + 10_000 ||
      !/^[a-f0-9]{64}$/.test(sig)
    )
      deny();
    const expected = createHmac('sha256', secret)
      .update('clout-host:' + state + ':' + ts)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) deny();
    pending.delete(state);
    accounts.promote(user, req, res);
    nonceCookie('');
    return redirect('/#ops');
  };
}
