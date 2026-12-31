import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import Stripe from 'stripe';
import { createBilling } from '../server/billing.mjs';
import { addDate, nowInHouston, nyeDate, tableStart } from '../web/catalog.ts';

const guest = { id: 'registered', registered: true };
const booking = () => ({
  id: randomUUID(),
  owner: guest.id,
  kind: 'Venue',
  subject: 'ny-social',
  table: '01',
  day: addDate(nowInHouston().date, addDate(nowInHouston().date, 1) === nyeDate ? 2 : 1),
  time: '21:00',
  state: 'Accepted',
});

async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const env = {
    CLOUT_STRIPE_ACCOUNT_ID: 'acct_Tables',
    CLOUT_TABLES_ONLY: '1',
    CLOUT_STRIPE_SECRET_KEY: ['rk', 'test', randomUUID()].join('_'),
    CLOUT_STRIPE_WEBHOOK_SECRET: 'whsec_' + randomUUID(),
  };
  const sessions = [],
    calls = [],
    reads = [];
  const api = {
    async create(data, options) {
      calls.push({ data, options });
      const prior = sessions.find((s) => s.key === options.idempotencyKey);
      if (prior) return prior;
      const id = 'cs_test_' + sessions.length;
      const session = {
        ...data,
        id,
        key: options.idempotencyKey,
        livemode: false,
        url: 'https://checkout.stripe.com/c/pay/' + id,
        payment_status: 'unpaid',
        status: 'open',
        amount_total: 9900,
        currency: 'usd',
      };
      sessions.push(session);
      return session;
    },
    async retrieve(id, params) {
      assert.deepEqual(params.expand, ['payment_intent.latest_charge']);
      reads.push(id);
      return sessions.find((s) => s.id === id);
    },
    async expire(id) {
      const s = sessions.find((s) => s.id === id);
      s.status = 'expired';
      return s;
    },
  };
  const client = {
    checkout: { sessions: api },
    accounts: { retrieve: async () => ({ id: env.CLOUT_STRIPE_ACCOUNT_ID, charges_enabled: true }) },
    webhooks: Stripe.webhooks,
  };
  function pay(s) {
    s.status = 'complete';
    s.payment_status = 'paid';
    s.payment_intent = {
      id: 'pi_' + s.id,
      amount_received: 9900,
      currency: 'usd',
      metadata: s.metadata,
      status: 'succeeded',
      latest_charge: {
        payment_intent: 'pi_' + s.id,
        amount_captured: 9900,
        amount_refunded: 0,
        currency: 'usd',
        paid: true,
        captured: true,
        disputed: false,
        refunded: false,
      },
    };
    return s.payment_intent.latest_charge;
  }
  function event(type, object, props = {}) {
    const payload = JSON.stringify({ id: randomUUID(), type, data: { object }, livemode: false, ...props });
    return [
      Buffer.from(payload),
      Stripe.webhooks.generateTestHeaderString({ payload, secret: env.CLOUT_STRIPE_WEBHOOK_SECRET }),
    ];
  }
  async function boot(changes = {}) {
    const b = createBilling(db, { env: { ...env, ...changes }, client });
    await b.verify();
    return b;
  }
  const billing = await boot();
  return { env, api, billing, tables: billing.tables, event, sessions, calls, reads, boot, pay };
}

test('table checkout only for enabled merchant, signed-in owner, approved late table and eligible time', async (t) => {
  const { billing, tables, calls, boot } = await fixture(t);
  const r = booking();
  assert.equal(billing.info(guest).enabled, false);
  await assert.rejects(billing.checkout(guest, 'Clout'), { status: 503 });
  assert.equal(tables.info().enabled, true);
  for (const change of [
    { CLOUT_TABLES_ONLY: '' },
    { CLOUT_STRIPE_ACCOUNT_ID: 'acct_other' },
    { CLOUT_STRIPE_SECRET_KEY: '' },
    { CLOUT_STRIPE_WEBHOOK_SECRET: '' },
  ]) {
    const b = await boot(change);
    assert.equal(b.tables.info().enabled, false);
    await assert.rejects(b.tables.checkout(guest, r), { status: 503 });
  }
  await assert.rejects(tables.checkout({}, r), { status: 401 });
  await assert.rejects(tables.checkout(guest, { ...r, owner: 'another' }), { status: 403 });
  for (const invalid of [
    { kind: 'Event' },
    { subject: 'violet' },
    { time: '20:30' },
    { state: 'Pending' },
    { table: '' },
    { table: 'XX' },
    { day: addDate(r.day, -3) },
    { day: nyeDate },
  ])
    await assert.rejects(tables.checkout(guest, { ...r, ...invalid }), { status: 409 });
  assert.equal(calls.length, 0);
  assert.equal(tables.info(r.id).status, 'unpaid');
});

test('one server-priced $99 card session for two hours, persisted idempotency and mode isolation', async (t) => {
  const { tables, api, boot, calls, sessions, billing, event, pay } = await fixture(t);
  const r = { ...booking(), size: 8, amount: 100, time: '22:00' };
  const create = api.create;
  api.create = async (...args) => {
    await create(...args);
    throw Error('Do not leak provider details');
  };
  await assert.rejects(tables.checkout(guest, r), { status: 503, message: /Clout could not verify/ });
  api.create = create;
  const second = await boot();
  const [a, b] = await Promise.all([second.tables.checkout(guest, r), second.tables.checkout(guest, r)]);
  assert.equal(sessions.length, 1);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(a, b);
  assert.equal(a.url, sessions[0].url);
  const { data } = calls[0],
    item = data.line_items[0];
  assert.equal(data.mode, 'payment');
  assert.match(data.integration_identifier, /^clout_table_[a-z]{8}$/);
  assert.deepEqual(data.allowed_payment_method_types, ['card']);
  assert.equal(data.adaptive_pricing.enabled, false);
  assert.equal(data.client_reference_id, r.id);
  assert.equal(data.success_url, 'https://clout.events/#night');
  assert.equal(data.cancel_url, data.success_url);
  assert.equal(data.expires_at * 1000, tables.info(r.id).expiresAt);
  assert.ok(data.expires_at * 1000 - Date.now() > 30 * 60 * 1000);
  assert.equal(item.quantity, 1);
  assert.equal(item.price_data.currency, 'usd');
  assert.equal(item.price_data.unit_amount, 9900);
  assert.equal(item.price_data.recurring, undefined);
  assert.match(item.price_data.product_data.name, /two hours/);
  assert.equal(tables.info(r.id).status, 'open');
  pay(sessions[0]);
  await billing.webhook(...event('checkout.session.completed', sessions[0]));
  const live = await boot({ CLOUT_STRIPE_SECRET_KEY: ['rk', 'live', randomUUID()].join('_') });
  assert.equal(live.tables.info(r.id).status, 'unpaid');
  assert.equal(tables.info(r.id).status, 'paid');
});

test('signed events reconcile current charge, deduplicate, and catch partial and full refunds on replay', async (t) => {
  const { tables, billing, sessions, pay, event, reads } = await fixture(t);
  const r = booking();
  await tables.checkout(guest, r);
  const s = sessions[0],
    charge = pay(s);
  const completed = event('checkout.session.completed', s);
  for (const invalid of [
    [completed[0], 'bad signature'],
    event('checkout.session.completed', s, { livemode: true }),
    event('checkout.session.completed', s, { account: 'acct_other' }),
  ])
    await assert.rejects(billing.webhook(...invalid), { status: 400 });
  assert.equal(tables.info(r.id).status, 'open');
  const before = reads.length;
  await Promise.all([billing.webhook(...completed), billing.webhook(...completed)]);
  assert.equal(reads.length, before + 1);
  assert.equal(tables.info(r.id).status, 'paid');
  await assert.rejects(tables.checkout(guest, r), { status: 409 });
  await assert.rejects(tables.cancel(r.id), { status: 409 });
  charge.amount_refunded = 100;
  await billing.webhook(...event('charge.refunded', charge));
  assert.equal(tables.info(r.id).status, 'review');
  await assert.rejects(tables.cancel(r.id), { status: 409 });
  charge.amount_refunded = 9900;
  charge.refunded = true;
  await billing.webhook(...event('charge.refunded', charge));
  await billing.webhook(...event('checkout.session.completed', s));
  assert.equal(tables.info(r.id).status, 'refunded');
  await tables.cancel(r.id);
  await assert.rejects(tables.checkout(guest, r), { status: 409 });
  assert.equal(sessions.length, 1);
});

test('expire unpaid link before release, forbid reopening, and stop cancellation if payment wins', async (t) => {
  const { tables, api, sessions, pay } = await fixture(t);
  const a = booking(),
    b = booking();
  await tables.checkout(guest, a);
  await tables.cancel(a);
  assert.equal(sessions[0].status, 'expired');
  assert.equal(tables.info(a.id).status, 'expired');
  await assert.rejects(tables.checkout(guest, a), { status: 409 });
  await tables.checkout(guest, b);
  api.expire = async () => {
    throw Error('provider unavailable');
  };
  await assert.rejects(tables.cancel(b.id), { status: 503 });
  assert.equal(tables.info(b.id).status, 'open');
  api.expire = async () => {
    pay(sessions[1]);
    throw Error('already paid');
  };
  await assert.rejects(tables.cancel(b.id), { status: 409 });
  assert.equal(tables.info(b.id).status, 'paid');
});

test('reject wrong session totals and identities, recover missed events, block check-in during disputes', async (t) => {
  const { billing, tables, sessions, event, pay } = await fixture(t);
  const r = booking();
  await tables.checkout(guest, r);
  const s = sessions[0],
    charge = pay(s);
  const completed = event('checkout.session.completed', s);
  for (const bad of [
    { amount_total: 1 },
    { currency: 'gbp' },
    { livemode: true },
    { mode: 'subscription' },
    { client_reference_id: randomUUID() },
    { metadata: {} },
  ]) {
    const initial = { ...s };
    Object.assign(s, bad);
    await assert.rejects(billing.webhook(...completed), { status: 503 });
    assert.equal(tables.info(r.id).status, 'open');
    Object.assign(s, initial);
  }
  s.payment_intent.amount_received = 1;
  assert.equal((await tables.refresh(r.id)).status, 'review');
  s.payment_intent.amount_received = 9900;
  assert.equal((await tables.refresh(r.id)).status, 'paid');
  charge.disputed = true;
  await billing.webhook(...event('charge.dispute.created', { payment_intent: charge.payment_intent }));
  assert.equal(tables.info(r.id).status, 'review');
});

test('Houston checkout cutoff and expiry never permit a new charge after the hold ends', async (t) => {
  const { tables, sessions } = await fixture(t),
    a = booking(),
    b = booking();
  let time = tableStart(a.day, a.time) - 31 * 60 * 1000;
  t.mock.method(Date, 'now', () => time);
  await tables.checkout(guest, a);
  const deadline = tables.info(a.id).expiresAt;
  assert.equal(deadline, tableStart(a.day, a.time));
  time += 100;
  await assert.rejects(tables.checkout(guest, b), { status: 409 });
  assert.equal(tables.info(b.id).status, 'unpaid');
  time = deadline;
  assert.equal((await tables.refresh(a.id)).status, 'expired');
  assert.equal(sessions[0].status, 'expired');
  await assert.rejects(tables.checkout(guest, a), { status: 409 });
  assert.equal(sessions.length, 1);
});

test('disabled or switched keys cannot release a live hold without checking the original merchant', async (t) => {
  const { boot, api, tables } = await fixture(t);
  const live = await boot({ CLOUT_STRIPE_SECRET_KEY: ['rk', 'live', randomUUID()].join('_') });
  const create = api.create,
    r = booking();
  api.create = async (...args) => Object.assign(await create(...args), { livemode: true });
  await live.tables.checkout(guest, r);
  assert.equal(tables.info(r.id).status, 'review');
  const disabled = await boot({ CLOUT_STRIPE_SECRET_KEY: '' });
  await assert.rejects(disabled.tables.cancel(r.id), { status: 503 });
  await assert.rejects(tables.checkout(guest, r), { status: 503 });
  await live.tables.cancel(r.id);
  assert.equal(live.tables.info(r.id).status, 'expired');
});

test('failed or processing payments do not validate a table', async (t) => {
  const { tables, billing, sessions, event, pay } = await fixture(t);
  const r = booking();
  await tables.checkout(guest, r);
  const session = sessions[0];
  session.status = 'complete';
  session.payment_intent = { id: 'pi_' + session.id, status: 'processing' };
  await billing.webhook(...event('checkout.session.completed', session));
  assert.equal(tables.info(r.id).status, 'processing');
  await assert.rejects(tables.cancel(r.id), { status: 409 });
  session.payment_intent.status = 'requires_payment_method';
  await billing.webhook(...event('checkout.session.async_payment_failed', session));
  assert.equal(tables.info(r.id).status, 'expired');
  const next = booking();
  await tables.checkout(guest, next);
  pay(sessions[1]);
  await billing.webhook(...event('checkout.session.async_payment_succeeded', sessions[1]));
  assert.equal(tables.info(next.id).status, 'paid');
});
