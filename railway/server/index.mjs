import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAccounts } from './accounts.mjs';
import { createHost } from './host.mjs';
import { connect, createNight, fail } from './night.mjs';
import { createBilling } from './billing.mjs';

const assets = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = {
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};
const routes = new Map(
  [
    'night',
    'talent',
    'join',
    'ops',
    'login',
    'venues',
    'membership',
    'events',
    'partner',
    'ny-social',
    'register',
    'profile',
  ].map((k) => ['/' + k, '/#' + k]),
);
async function rawBody(req, max = 16000) {
  const parts = [];
  let n = 0;
  for await (const part of req) {
    n += part.length;
    if (n > max) fail(413, 'Request too large.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
export function createApp({
  filename = ':memory:',
  secure = false,
  env = {},
  bridge = connect(env.CLOUT_BRIDGE_KEY),
  probe = false,
} = {}) {
  const db = new DatabaseSync(filename);
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;',
  );
  const accounts = createAccounts(db, { secure }),
    host = createHost(accounts, { secure, secret: env.CLOUT_BRIDGE_KEY }),
    billing = createBilling(db, { env }),
    night = createNight(db, bridge, billing);
  const files = new Map();
  for (const file of readdirSync(assets, { recursive: true }))
    if (mime[extname(file)]) files.set('/' + file, readFileSync(join(assets, file)));
  let checks = { ok: false },
    timer,
    stopped = false;
  async function selfTest() {
    try {
      const result = await bridge({ action: 'test' });
      if (result.ok !== true || result.checked?.join(',') !== 'create,check,confirm,cancel,cleanup')
        throw Error();
      checks = { ok: true, checked: result.checked, at: new Date().toISOString() };
      console.log('NY Social integration verified', JSON.stringify(checks));
    } catch (e) {
      console.warn('NY Social self-check pending', e.status || 'network');
      if (!stopped) timer = setTimeout(selfTest, 60000).unref();
    }
  }
  if (probe) void selfTest();
  billing
    .verify()
    .then((ok) => console.log(ok ? 'Membership billing verified' : 'Paid memberships disabled'));
  const rates = new Map();
  function limit(req, cost) {
    const ip =
      req.headers['x-real-ip'] ||
      req.headers['x-forwarded-for']?.split(',').at(-1)?.trim() ||
      req.socket.remoteAddress;
    const now = Date.now();
    if (rates.size > 5000) for (const [k, v] of rates) if (v.until < now) rates.delete(k);
    if (!rates.has(ip) || rates.get(ip).until <= now) rates.set(ip, { until: now + 60000, n: 0 });
    const v = rates.get(ip);
    v.n += cost;
    if (v.n > 240) fail(429, 'Please wait a minute and try again.');
  }
  const server = createServer(async (req, res) => {
    const json = (value, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: https://nysocial-houston-production.up.railway.app; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://localhost'),
        path = url.pathname,
        read = req.method === 'GET' || req.method === 'HEAD';
      if (read) {
        if (path === '/health')
          return json({
            ok: db.prepare('SELECT 1 AS healthy').get().healthy === 1,
            app: 'CLOUT',
            version: 2,
          });
        if (path === '/health/integration') return json(checks, checks.ok ? 200 : 503);
        if (routes.has(path)) {
          res.writeHead(302, { location: routes.get(path) });
          return res.end();
        }
        const key = path === '/' ? '/index.html' : path;
        if (files.has(key)) {
          const ext = extname(key),
            file = files.get(key);
          if (ext !== '.html')
            res.setHeader(
              'Cache-Control',
              /\.(css|js)$/.test(key) ? 'public,max-age=31536000,immutable' : 'public,max-age=86400',
            );
          res.writeHead(200, { 'Content-Type': mime[ext], 'Content-Length': file.length });
          return res.end(file);
        }
        if (path === '/auth/host' || path === '/auth/host/return') {
          limit(req, 8);
          return host(req, res, url, accounts.identify(req, res));
        }
        if (path === '/api/night') {
          limit(req, 1);
          return json(await night.read(accounts.identify(req, res)));
        }
        fail(404, 'Page not found.');
      }
      if (req.method !== 'POST') fail(405, 'Method not allowed.');
      if (path === '/api/billing/webhook')
        return json(await billing.webhook(await rawBody(req, 524288), req.headers['stripe-signature']));
      if (!['/api/night', '/api/auth', '/api/billing/checkout', '/api/billing/portal'].includes(path))
        fail(404, 'Page not found.');
      const origin = req.headers.origin;
      if (
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') ||
        req.headers['x-clout'] !== 'night' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
        (origin && origin !== (secure ? 'https://' : 'http://') + req.headers.host)
      )
        fail(403, 'Open CLOUT to make changes.');
      const raw = await rawBody(req);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        fail(400, 'Check your details.');
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Check your details.');
      limit(req, body.action === 'create' ? 10 : 3);
      const user = accounts.identify(req, res);
      if (path === '/api/auth') {
        await accounts.auth(user, body, req, res);
        return json({ ok: true });
      }
      if (path === '/api/billing/checkout') return json(await billing.checkout(user, body.tier));
      if (path === '/api/billing/portal') return json(await billing.portal(user));
      return json(await night.change(user, body));
    } catch (e) {
      const known = Number.isInteger(e.status) && e.status >= 400 && e.status <= 599;
      if (!known) console.error('Request failed', e.name, e.code || '');
      if (!res.headersSent)
        json(
          { error: known ? e.message : 'Unable to verify the change. Please refresh My Night.' },
          known ? e.status : 503,
        );
      else res.end();
    }
  });
  return {
    server,
    close: async () => {
      stopped = true;
      clearTimeout(timer);
      await new Promise((done) => server.close(done));
      db.close();
    },
  };
}

if (import.meta.main) {
  const secure = process.env.NODE_ENV === 'production',
    mount = process.env.RAILWAY_VOLUME_MOUNT_PATH || '/data';
  if (secure && !existsSync(mount)) throw Error('CLOUT requires its Railway volume.');
  const app = createApp({
    filename: secure ? join(mount, 'clout.sqlite') : 'clout-dev.sqlite',
    secure,
    env: process.env,
    probe: secure,
  });
  app.server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('CLOUT ready'));
  process.once('SIGTERM', () => app.close().then(() => process.exit(0)));
}
