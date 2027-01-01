import { randomUUID, createHash } from 'node:crypto';
import Stripe from 'stripe';
import { createTablePayments } from './table-payments.mjs';

const tiers = new Map([
  ['Clout', 9999],
  ['Mega', 29900],
  ['Ultra', 49900],
  ['Boss', 100000],
]);
const returnUrl = 'https://clout-production-933e.up.railway.app/#night';
const handled = new Set([
  'checkout.session.completed',
  'checkout.session.expired',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
]);
const terminal = new Set(['canceled', 'incomplete_expired']);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const objectId = (obj) => (typeof obj === 'string' ? obj : obj?.id);
class BillingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function unavailable() {
  throw new BillingError(503, 'Membership billing is temporarily unavailable.');
}
function urlFor(session, origin) {
  if (new URL(session.url).origin !== origin) unavailable();
  return { url: session.url };
}

// Accept copy/paste from a single .env line without interpreting other variables.
function setting(env, name) {
  let value = (env[name] ?? '').trim();
  if (value.startsWith(name + '=')) value = value.slice(name.length + 1).trim();
  return value.replace(/^(["'])(.*)\1$/, '$2').trim();
}

// Never log Stripe errors, request bodies, or configuration values.
function accountFailure(error) {
  if (error?.statusCode === 401) return 'key rejected';
  if (error?.statusCode === 403) {
    const message = String(error.raw?.message ?? error.message ?? '');
    if (/IP address|access policy/i.test(message)) return 'network access restricted';
    // Keep only Stripe's permission identifiers, which can be looked up in Edit key.
    const permission = message.match(
      /\b(?:rak_[a-z_]{2,60}|[a-z]{3,24}(?:_[a-z]{2,24}){0,3}_(?:read|write))\b/,
    );
    if (permission && !/^(?:acct|live|test|whsec|sk|rk|pk)_/.test(permission[0]))
      return 'permission required ' + permission[0];
    return 'account access denied';
  }
  if (error?.statusCode === 429) return 'rate limited';
  if (error?.statusCode >= 500 || error?.type === 'StripeConnectionError') return 'provider unavailable';
  return 'account lookup failed';
}

export function createBilling(db, { env = process.env, client, warn = console.warn } = {}) {
  const account = setting(env, 'CLOUT_STRIPE_ACCOUNT_ID');
  const key = setting(env, 'CLOUT_STRIPE_SECRET_KEY');
  const secret = setting(env, 'CLOUT_STRIPE_WEBHOOK_SECRET');
  const mode = /^[rs]k_(test|live)_[A-Za-z0-9_-]+$/.exec(key)?.[1];
  const test = mode === 'test',
    scope = account + ':' + mode;
  function configError() {
    if (!key) return 'missing server key';
    if (key.startsWith('pk_')) return 'publishable key supplied';
    if (!mode) return 'invalid server key format';
    if (test && env.NODE_ENV === 'production') return 'test key in production';
    if (!/^acct_[A-Za-z0-9]+$/.test(account)) return 'invalid merchant configuration';
    if (!/^whsec_\S+$/.test(secret)) return 'invalid webhook configuration';
  }
  const issue = configError();
  const configured = !issue;
  const stripe = client ?? (configured && new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 }));
  let enabled = false;
  let retryAt = 0,
    delay = 60000,
    lastProblem;
  const tablesOnly = setting(env, 'CLOUT_TABLES_ONLY') === '1';
  db.exec(`
    CREATE TABLE IF NOT EXISTS clout_memberships (
      scope TEXT NOT NULL, owner TEXT NOT NULL, customer TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'Social', status TEXT NOT NULL DEFAULT 'none',
      attempt TEXT, tier TEXT, checkout TEXT,
      PRIMARY KEY(scope,owner), UNIQUE(scope,customer)
    );
    CREATE TABLE IF NOT EXISTS clout_billing_events (
      scope TEXT NOT NULL, event TEXT NOT NULL, received INTEGER NOT NULL, PRIMARY KEY(scope,event)
    );
    CREATE INDEX IF NOT EXISTS clout_billing_event_time ON clout_billing_events(received);
  `);
  const member = (id) =>
    db.prepare('SELECT * FROM clout_memberships WHERE scope=? AND owner=?').get(scope, id);
  const tables = createTablePayments(db, {
    stripe,
    scope,
    test,
    exclusive,
    BillingError,
    enabled: () => enabled && (tablesOnly || env.CLOUT_TABLE_PAYMENTS === '1'),
  });

  async function verify() {
    enabled = false;
    retryAt = 0;
    const disabled = (reason, retry = false) => {
      if (reason !== lastProblem) warn('Clout Stripe verification failed: ' + reason);
      lastProblem = reason;
      if (retry) {
        retryAt = Date.now() + delay;
        delay = Math.min(delay * 2, 15 * 60000);
      }
      return false;
    };
    if (issue) return disabled(issue);
    try {
      // GET /v1/account verifies the key's owner, without targeting a connected account.
      const merchant = await stripe.accounts.retrieve();
      if (merchant.id !== account) return disabled('merchant mismatch');
      if (merchant.charges_enabled !== true) return disabled('charges disabled', true);
      enabled = true;
      delay = 60000;
      lastProblem = undefined;
    } catch (error) {
      const status = error?.statusCode;
      return disabled(
        accountFailure(error),
        status === 403 || status === 429 || status >= 500 || error?.type === 'StripeConnectionError',
      );
    }
    return enabled;
  }

  // Use the existing maintenance tick. A changed key permission can recover
  // without redeploying. Never retry bad credentials or a different merchant.
  async function retryVerification() {
    if (!retryAt || Date.now() < retryAt) return false;
    return verify();
  }

  function info(user) {
    const subscriptions = enabled && !tablesOnly;
    const row = subscriptions && user?.registered && member(user.id);
    return { enabled: subscriptions, test, plan: row?.plan ?? 'Social', status: row?.status ?? 'none' };
  }

  // Serialize checkout and webhook reconciliation for a member on the SQLite service.
  const pending = new Map();
  async function exclusive(owner, work, onError = unavailable) {
    const next = (pending.get(owner) ?? Promise.resolve()).then(work, work);
    pending.set(owner, next);
    try {
      return await next;
    } catch (err) {
      if (err instanceof BillingError) throw err;
      onError(); // Never surface provider errors, credentials or customer details.
    } finally {
      if (pending.get(owner) === next) pending.delete(owner);
    }
  }

  function registered(user) {
    if (!user?.registered || !user.id) throw new BillingError(401, 'Sign in to manage membership.');
    if (!enabled || tablesOnly) unavailable();
  }

  async function ensureCustomer(user) {
    const existing = member(user.id);
    if (existing) return existing;
    const customer = await stripe.customers.create(
      {
        email: user.email,
        metadata: { clout_id: user.id },
      },
      { idempotencyKey: 'clout-customer-' + hash(scope + ':' + user.id) },
    );
    db.prepare(
      'INSERT INTO clout_memberships(scope,owner,customer) VALUES(?,?,?) ON CONFLICT(scope,owner) DO NOTHING',
    ).run(scope, user.id, customer.id);
    return member(user.id);
  }

  // Always read Stripe's current state. Events can arrive out of order and an old
  // cancellation must never revoke a newer subscription.
  async function reconcile(row, expected) {
    const list = await stripe.subscriptions.list({ customer: row.customer, status: 'all', limit: 100 });
    const subscriptions = list.data.filter((s) => objectId(s.customer) === row.customer);
    // Leave the event retryable if Stripe's list endpoint hasn't caught up.
    if (expected && !subscriptions.some((s) => s.id === expected)) unavailable();
    const current = subscriptions.find((s) => !terminal.has(s.status));
    if (!current && list.has_more) unavailable();
    const status = current?.status ?? subscriptions[0]?.status ?? 'none';
    let plan = 'Social';
    if (current && ['active', 'trialing'].includes(status)) {
      const tier = current.metadata?.clout_tier;
      const items = current.items?.data ?? [],
        item = items[0],
        price = item?.price;
      if (
        current.metadata?.clout_id === row.owner &&
        tiers.has(tier) &&
        items.length === 1 &&
        !current.items.has_more &&
        item.quantity === 1 &&
        price?.currency === 'usd' &&
        price.unit_amount === tiers.get(tier) &&
        price.recurring?.interval === 'month' &&
        price.recurring.interval_count === 1
      )
        plan = tier;
    }
    db.prepare('UPDATE clout_memberships SET plan=?,status=? WHERE scope=? AND owner=?').run(
      plan,
      status,
      scope,
      row.owner,
    );
    return { current, subscriptions };
  }

  function reset(row) {
    db.prepare(
      'UPDATE clout_memberships SET attempt=NULL,tier=NULL,checkout=NULL WHERE scope=? AND owner=? AND attempt=?',
    ).run(scope, row.owner, row.attempt);
  }

  async function start(row) {
    // Persist the idempotency key and tier before making the network call. Retrying
    // after a lost response uses the exact same payload, even across restarts.
    const metadata = { clout_id: row.owner, clout_tier: row.tier };
    const suffix = Array.from(hash(row.attempt).slice(0, 8), (c) =>
      String.fromCharCode(97 + parseInt(c, 16)),
    ).join('');
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'subscription',
        customer: row.customer,
        client_reference_id: row.owner,
        success_url: returnUrl,
        cancel_url: returnUrl,
        integration_identifier: 'clout_' + suffix,
        metadata,
        subscription_data: { metadata },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'usd',
              unit_amount: tiers.get(row.tier),
              recurring: { interval: 'month' },
              product_data: { name: 'CLOUT · ' + row.tier + ' membership' },
            },
          },
        ],
      },
      { idempotencyKey: 'clout-checkout-' + row.attempt },
    );
    if (objectId(session.customer) !== row.customer) unavailable();
    db.prepare('UPDATE clout_memberships SET checkout=? WHERE scope=? AND owner=? AND attempt=?').run(
      session.id,
      scope,
      row.owner,
      row.attempt,
    );
    return session;
  }

  async function checkout(user, tier) {
    registered(user);
    if (!tiers.has(tier)) throw new BillingError(400, 'Choose a paid membership plan.');
    return exclusive(user.id, async () => {
      let row = await ensureCustomer(user);
      const { current, subscriptions } = await reconcile(row);
      if (current) throw new BillingError(409, 'Manage your existing membership in the billing portal.');
      if (row.attempt) {
        const previous = row.checkout
          ? await stripe.checkout.sessions.retrieve(row.checkout)
          : await start(row);
        if (objectId(previous.customer) !== row.customer) unavailable();
        if (previous.status === 'open') {
          if (row.tier === tier) return urlFor(previous, 'https://checkout.stripe.com');
          // Changing tier invalidates the previous payment link first.
          const closed = await stripe.checkout.sessions.expire(previous.id);
          if (closed.status !== 'expired') unavailable();
        } else if (
          previous.status !== 'expired' &&
          !subscriptions.some((s) => s.id === objectId(previous.subscription) && terminal.has(s.status))
        ) {
          throw new BillingError(409, 'We are checking your subscription. Please try again shortly.');
        }
        reset(row);
      }
      row = db
        .prepare(
          `UPDATE clout_memberships SET attempt=?,tier=?
        WHERE scope=? AND owner=? AND attempt IS NULL RETURNING *`,
        )
        .get(randomUUID(), tier, scope, user.id);
      if (!row) throw new BillingError(409, 'Checkout is already in progress.');
      return urlFor(await start(row), 'https://checkout.stripe.com');
    });
  }

  async function portal(user) {
    registered(user);
    return exclusive(user.id, async () => {
      const row = member(user.id);
      if (!row) throw new BillingError(404, 'No billing profile for this account.');
      const session = await stripe.billingPortal.sessions.create({
        customer: row.customer,
        return_url: returnUrl,
      });
      return urlFor(session, 'https://billing.stripe.com');
    });
  }

  async function webhook(rawBody, signature) {
    if (!enabled) unavailable();
    let event;
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch {
      throw new BillingError(400, 'Invalid Stripe signature.');
    }
    if (event.livemode !== !test || (event.account && event.account !== account))
      throw new BillingError(400, 'Incorrect Stripe account or mode.');
    const receipt = { received: true };
    if (await tables.webhook(event)) return receipt;
    if (!handled.has(event.type)) return receipt;
    const obj = event.data.object,
      customer = objectId(obj.customer);
    if (!customer) return receipt;
    const row = db
      .prepare('SELECT owner FROM clout_memberships WHERE scope=? AND customer=?')
      .get(scope, customer);
    if (!row) return receipt;
    return exclusive(row.owner, async () => {
      if (db.prepare('SELECT 1 FROM clout_billing_events WHERE scope=? AND event=?').get(scope, event.id))
        return receipt;
      const current = member(row.owner);
      if (event.type !== 'checkout.session.expired') {
        const subId = event.type === 'checkout.session.completed' ? objectId(obj.subscription) : obj.id;
        await reconcile(current, subId);
      }
      if (event.type.startsWith('checkout.session.') && current.checkout === obj.id) reset(current);
      db.prepare('INSERT OR IGNORE INTO clout_billing_events VALUES(?,?,?)').run(scope, event.id, Date.now());
      db.prepare('DELETE FROM clout_billing_events WHERE received<?').run(Date.now() - 31 * 86400000);
      return receipt;
    });
  }

  return { info, checkout, portal, webhook, verify, retryVerification, tables };
}
