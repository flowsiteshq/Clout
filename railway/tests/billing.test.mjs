import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import Stripe from 'stripe';
import { createBilling } from '../server/billing.mjs';

const user = { id: 'member1', registered: true, email: 'one@example.invalid' };
const other = { id: 'member2', registered: true, email: 'two@example.invalid' };
const guest = { id: 'guest', registered: false };
const returnUrl = 'https://clout-production-933e.up.railway.app/#night';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const env = {
    CLOUT_STRIPE_ACCOUNT_ID: 'acct_CloutFixture',
    CLOUT_STRIPE_SECRET_KEY: ['rk', 'test', randomUUID()].join('_'),
    CLOUT_STRIPE_WEBHOOK_SECRET: 'whsec_' + randomUUID(),
  };
  const sessions = [],
    customers = [],
    subs = [],
    portals = [],
    attempts = [];
  let reads = 0;
  const client = {
    accounts: {
      retrieve: async (...args) => {
        assert.deepEqual(args, []);
        return { id: env.CLOUT_STRIPE_ACCOUNT_ID, charges_enabled: true };
      },
    },
    customers: {
      create: async (params, options) => {
        const c = { id: 'cus_' + customers.length, params, options };
        customers.push(c);
        return c;
      },
    },
    checkout: {
      sessions: {
        create: async (params, options) => {
          attempts.push({ params, options });
          const existing = sessions.find((s) => s.options.idempotencyKey === options.idempotencyKey);
          if (existing) {
            assert.deepEqual(params, existing.params);
            return existing;
          }
          const id = 'cs_' + sessions.length;
          const session = {
            id,
            params,
            options,
            status: 'open',
            customer: params.customer,
            url: 'https://checkout.stripe.com/c/pay/' + id,
          };
          sessions.push(session);
          return session;
        },
        retrieve: async (id) => sessions.find((s) => s.id === id),
        expire: async (id) =>
          Object.assign(
            sessions.find((s) => s.id === id),
            { status: 'expired' },
          ),
      },
    },
    subscriptions: {
      list: async ({ customer }) => {
        reads++;
        return { data: subs.filter((s) => s.customer === customer) };
      },
    },
    billingPortal: {
      sessions: {
        create: async (params) => {
          portals.push(params);
          return { url: 'https://billing.stripe.com/p/session/' + params.customer };
        },
      },
    },
    webhooks: Stripe.webhooks,
  };
  const billing = createBilling(db, { client, env });
  function activate(s) {
    s.status = 'complete';
    const price = s.params.line_items[0].price_data;
    const sub = {
      id: 'sub_' + subs.length,
      customer: s.customer,
      status: 'active',
      metadata: s.params.subscription_data.metadata,
      items: {
        data: [{ quantity: 1, price: { ...price, recurring: { interval: 'month', interval_count: 1 } } }],
      },
    };
    s.subscription = sub.id;
    subs.unshift(sub);
    return sub;
  }
  function message(type, object, changes = {}) {
    const payload = JSON.stringify({ id: randomUUID(), type, data: { object }, livemode: false, ...changes });
    return [
      Buffer.from(payload),
      Stripe.webhooks.generateTestHeaderString({ payload, secret: env.CLOUT_STRIPE_WEBHOOK_SECRET }),
    ];
  }
  return {
    db,
    env,
    client,
    billing,
    customers,
    attempts,
    sessions,
    portals,
    activate,
    message,
    reads: () => reads,
  };
}

test('billing stays off without explicit credentials, matching merchant and enabled charges', async (t) => {
  const { db, client, env, billing } = fixture(t);
  assert.equal(billing.info(user).enabled, false);
  await assert.rejects(billing.checkout(user, 'Clout'), { status: 503 });
  const generic = {
    STRIPE_SECRET_KEY: env.CLOUT_STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: env.CLOUT_STRIPE_WEBHOOK_SECRET,
  };
  for (const config of [
    generic,
    { ...env, CLOUT_STRIPE_WEBHOOK_SECRET: '' },
    { ...env, CLOUT_STRIPE_ACCOUNT_ID: 'acct_Other' },
  ]) {
    const b = createBilling(db, { client, env: config });
    assert.equal(await b.verify(), false);
    await assert.rejects(b.portal(user), { status: 503 });
    await assert.rejects(b.webhook(Buffer.from(''), 'bad'), { status: 503 });
  }
  assert.equal(await billing.verify(), true);
  client.accounts.retrieve = async () => ({ id: env.CLOUT_STRIPE_ACCOUNT_ID, charges_enabled: false });
  assert.equal(await billing.verify(), false);
  client.accounts.retrieve = async () => {
    throw new Error('private');
  };
  assert.equal(await billing.verify(), false);
  assert.equal(billing.info(user).enabled, false);
});

test('live table startup accepts a pasted setting and fails closed with safe diagnostics', async (t) => {
  const { db, env, client } = fixture(t);
  const warnings = [];
  const live = {
    ...env,
    NODE_ENV: 'production',
    CLOUT_TABLES_ONLY: '1',
    CLOUT_STRIPE_SECRET_KEY:
      ' CLOUT_STRIPE_SECRET_KEY="' + env.CLOUT_STRIPE_SECRET_KEY.replace('_test_', '_live_') + '"\r\n',
  };
  const start = (patch = {}) =>
    createBilling(db, { env: { ...live, ...patch }, client, warn: (msg) => warnings.push(msg) });
  const tables = start();
  assert.equal(await tables.verify(), true);
  assert.equal(tables.tables.info().enabled, true);
  assert.equal(tables.tables.info().test, false);
  assert.equal(tables.info(user).enabled, false);
  assert.deepEqual(warnings, []);
  for (const [key, reason] of [
    [env.CLOUT_STRIPE_SECRET_KEY, 'test key in production'],
    ['pk_' + randomUUID(), 'publishable key supplied'],
    [live.CLOUT_STRIPE_SECRET_KEY + ' extra', 'invalid server key format'],
  ]) {
    assert.equal(await start({ CLOUT_STRIPE_SECRET_KEY: key }).verify(), false);
    assert.equal(warnings.pop(), 'Clout Stripe verification failed: ' + reason);
  }
  assert.equal(await start({ CLOUT_STRIPE_ACCOUNT_ID: 'acct_Another' }).verify(), false);
  assert.equal(warnings.pop(), 'Clout Stripe verification failed: merchant mismatch');
  for (const [statusCode, reason] of [
    [401, 'key rejected'],
    [403, 'permission required rak_account_read'],
    [503, 'provider unavailable'],
  ]) {
    client.accounts.retrieve = async () => {
      throw Object.assign(new Error('rak_account_read ' + live.CLOUT_STRIPE_SECRET_KEY), { statusCode });
    };
    assert.equal(await tables.verify(), false);
    assert.equal(tables.tables.info().enabled, false);
    assert.deepEqual(warnings.splice(0), ['Clout Stripe verification failed: ' + reason]);
  }
});

test('temporary Stripe denials recover only after rechecking the merchant, with backoff', async (t) => {
  const { db, env, client } = fixture(t);
  const original = client.accounts.retrieve;
  const warnings = [];
  let now = 123456789,
    calls = 0;
  t.mock.method(Date, 'now', () => now);
  client.accounts.retrieve = async () => {
    calls++;
    throw Object.assign(new Error('restricted key'), {
      statusCode: 403,
      raw: { message: 'Missing rak_merchant_read for ' + env.CLOUT_STRIPE_SECRET_KEY },
    });
  };
  const b = createBilling(db, { env, client, warn: (msg) => warnings.push(msg) });
  assert.equal(await b.verify(), false);
  assert.equal(await b.retryVerification(), false);
  assert.equal(calls, 1);
  now += 60000;
  assert.equal(await b.retryVerification(), false);
  assert.equal(calls, 2);
  assert.deepEqual(warnings, ['Clout Stripe verification failed: permission required rak_merchant_read']);
  client.accounts.retrieve = original;
  now += 60000;
  assert.equal(await b.retryVerification(), false);
  assert.equal(b.info(user).enabled, false);
  now += 60000;
  assert.equal(await b.retryVerification(), true);
  assert.equal(b.info(user).enabled, true);
  now += 20 * 60000;
  assert.equal(await b.retryVerification(), false);
  client.accounts.retrieve = async () => ({ id: 'acct_Other', charges_enabled: true });
  assert.equal(await b.verify(), false);
  client.accounts.retrieve = original;
  now += 20 * 60000;
  assert.equal(await b.retryVerification(), false);
  assert.equal(b.info(user).enabled, false);
});

test('checkout requires registration and server pricing, reuses open links and expires replaced ones', async (t) => {
  const { billing: b, customers, sessions } = fixture(t);
  await b.verify();
  await assert.rejects(b.checkout(guest, 'Boss'), { status: 401 });
  await assert.rejects(b.portal(guest), { status: 401 });
  for (const tier of ['Social', 'boss', '__proto__', 9999, { tier: 'Boss', price: 1 }])
    await assert.rejects(b.checkout(user, tier), { status: 400 });
  assert.equal(customers.length, 0);
  for (const [tier, cents] of Object.entries({ Clout: 9999, Mega: 29900, Ultra: 49900, Boss: 100000 })) {
    const [a, second] = await Promise.all([b.checkout(user, tier), b.checkout(user, tier)]);
    assert.deepEqual(a, second);
    const { params, url } = sessions.at(-1);
    assert.deepEqual(a, { url });
    assert.equal(params.customer, customers[0].id);
    assert.equal(params.mode, 'subscription');
    assert.equal(params.success_url, returnUrl);
    assert.equal(params.cancel_url, returnUrl);
    assert.equal(params.subscription_data.metadata.clout_id, user.id);
    assert.equal(params.subscription_data.metadata.clout_tier, tier);
    const line = params.line_items[0];
    assert.equal(line.quantity, 1);
    assert.equal(line.price_data.unit_amount, cents);
    assert.equal(line.price_data.currency, 'usd');
    assert.equal(line.price_data.recurring.interval, 'month');
    assert.equal(sessions.filter((s) => s.status === 'open').length, 1);
  }
  assert.equal(customers.length, 1);
  assert.equal(sessions.length, 4);
  assert.equal(b.info(user).plan, 'Social');
});

test('lost checkout response retries the same idempotent request across service restart', async (t) => {
  const { db, client, env, billing, attempts, sessions } = fixture(t);
  await billing.verify();
  const api = client.checkout.sessions,
    create = api.create;
  api.create = async (...args) => {
    await create(...args);
    throw new Error('provider error with private data');
  };
  await assert.rejects(billing.checkout(user, 'Mega'), {
    status: 503,
    message: 'Membership billing is temporarily unavailable.',
  });
  api.create = create;
  const restarted = createBilling(db, { client, env });
  await restarted.verify();
  assert.deepEqual(await restarted.checkout(user, 'Mega'), { url: sessions[0].url });
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(sessions.length, 1);
});

test('official signature verification rejects tampering, stale timestamps, wrong mode and wrong account', async (t) => {
  const { billing: b, message, sessions, activate, env } = fixture(t);
  await b.verify();
  await b.checkout(user, 'Boss');
  const sub = activate(sessions[0]),
    type = 'customer.subscription.created';
  const [body, sig] = message(type, sub);
  const stale = Stripe.webhooks.generateTestHeaderString({
    payload: body.toString(),
    timestamp: 1,
    secret: env.CLOUT_STRIPE_WEBHOOK_SECRET,
  });
  for (const args of [
    [Buffer.concat([body, Buffer.from(' ')]), sig],
    [body, stale],
    [body, ''],
    message(type, sub, { livemode: true }),
    message(type, sub, { account: 'acct_Different' }),
  ])
    await assert.rejects(b.webhook(...args), { status: 400 });
  assert.equal(b.info(user).plan, 'Social');
  await b.webhook(body, sig);
  assert.deepEqual(b.info(user), { enabled: true, test: true, status: 'active', plan: 'Boss' });
});

test('webhooks deduplicate, reconcile stale events, revoke overdue access and allow resubscription', async (t) => {
  const { billing: b, message, sessions, activate, reads } = fixture(t);
  await b.verify();
  await b.checkout(user, 'Clout');
  const sub = activate(sessions[0]);
  const paid = message('checkout.session.completed', sessions[0]);
  const stale = message('customer.subscription.created', sub);
  const before = reads();
  await Promise.all([b.webhook(...paid), b.webhook(...paid)]);
  assert.equal(reads(), before + 1);
  assert.equal(b.info(user).plan, 'Clout');
  await assert.rejects(b.checkout(user, 'Ultra'), { status: 409 });
  sub.status = 'past_due';
  await b.webhook(...message('customer.subscription.updated', sub));
  assert.equal(b.info(user).plan, 'Social');
  await assert.rejects(b.checkout(user, 'Clout'), { status: 409 });
  sub.status = 'canceled';
  await b.webhook(...message('customer.subscription.deleted', sub));
  await b.webhook(...stale);
  assert.equal(b.info(user).status, 'canceled');
  await b.checkout(user, 'Ultra');
  assert.equal(sessions.length, 2);
});

test('customer and portal access are bound to the registered account and excluded from other modes', async (t) => {
  const { billing: b, message, sessions, activate, portals, db, client, env } = fixture(t);
  await b.verify();
  await b.checkout(user, 'Boss');
  await assert.rejects(b.portal(other), { status: 404 });
  await b.checkout(other, 'Ultra');
  const sub = activate(sessions[0]);
  const notify = () => b.webhook(...message('customer.subscription.updated', sub));
  sub.metadata.clout_id = other.id;
  await notify();
  assert.equal(b.info(other).plan, 'Social');
  assert.equal(b.info(user).plan, 'Social');
  sub.metadata.clout_id = user.id;
  sub.items.data[0].price.unit_amount = 1;
  await notify();
  assert.equal(b.info(user).plan, 'Social');
  sub.items.data[0].price.unit_amount = 100000;
  await notify();
  assert.equal(b.info(user).plan, 'Boss');
  await b.portal(other);
  assert.deepEqual(portals[0], { customer: sessions[1].customer, return_url: returnUrl });
  assert.notEqual(portals[0].customer, sessions[0].customer);
  const live = createBilling(db, {
    client,
    env: { ...env, CLOUT_STRIPE_SECRET_KEY: ['rk', 'live', randomUUID()].join('_') },
  });
  await live.verify();
  assert.equal(live.info(user).plan, 'Social');
  await assert.rejects(live.portal(user), { status: 404 });
});

test('failed webhook reconciliation is retryable, and stale expiration cannot clear the next session', async (t) => {
  const { billing: b, message, sessions, activate, client } = fixture(t);
  await b.verify();
  await b.checkout(user, 'Mega');
  const expired = message('checkout.session.expired', sessions[0]);
  await b.checkout(user, 'Clout');
  await b.webhook(...expired);
  await b.checkout(user, 'Clout');
  assert.equal(sessions.length, 2);
  const paid = message('customer.subscription.created', activate(sessions[1]));
  const list = client.subscriptions.list;
  client.subscriptions.list = async () => {
    throw new Error('private');
  };
  await assert.rejects(b.webhook(...paid), { status: 503 });
  client.subscriptions.list = list;
  await b.webhook(...paid);
  assert.equal(b.info(user).plan, 'Clout');
});

test('a missed checkout event does not block resubscription after confirmed cancellation', async (t) => {
  const { billing: b, message, sessions, activate, client } = fixture(t);
  await b.verify();
  await b.checkout(user, 'Mega');
  const sub = activate(sessions[0]);
  const list = client.subscriptions.list;
  client.subscriptions.list = async () => ({ data: [] });
  await assert.rejects(b.webhook(...message('checkout.session.completed', sessions[0])), { status: 503 });
  await assert.rejects(b.checkout(user, 'Boss'), { status: 409 });
  client.subscriptions.list = list;
  await assert.rejects(b.checkout(user, 'Boss'), { status: 409 });
  sub.status = 'canceled';
  await b.webhook(...message('customer.subscription.deleted', sub));
  await b.checkout(user, 'Boss');
  assert.equal(sessions.length, 2);
});
