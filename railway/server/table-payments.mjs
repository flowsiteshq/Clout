import { randomUUID } from 'node:crypto';
import { clock, lateTable, tables, tableStart, venues } from '../web/catalog.ts';

const price = 9900;
const duration = 31 * 60 * 1000; // Stripe requires 30 minutes remaining on session creation.
const back = 'https://clout.events/#night';
const related = new Set([
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
  'refund.updated',
  'refund.failed',
  'payment_intent.payment_failed',
]);

// Independent of recurring memberships. Only the Night service calls checkout,
// after rechecking the host's decision, guest profile and table availability.
export function createTablePayments(db, { stripe, scope, test, enabled, exclusive, BillingError }) {
  db.exec(`CREATE TABLE IF NOT EXISTS clout_table_payments (
    scope TEXT NOT NULL, request TEXT NOT NULL, owner TEXT NOT NULL,
    attempt TEXT NOT NULL UNIQUE, label TEXT NOT NULL, expires INTEGER NOT NULL,
    session TEXT, intent TEXT, status TEXT NOT NULL,
    PRIMARY KEY(scope,request), UNIQUE(scope,session), UNIQUE(scope,intent)
  );
  CREATE INDEX IF NOT EXISTS clout_payments_request ON clout_table_payments(request);`);
  const byId = db.prepare('SELECT * FROM clout_table_payments WHERE scope=? AND request=?');
  // An unavailable or replaced live merchant must never turn a paid table
  // back into an unpaid one, or release a still-payable Checkout Session.
  const differentMerchant = db.prepare(`SELECT 1 FROM clout_table_payments
    WHERE request=? AND scope<>? AND scope LIKE '%:live' AND status NOT IN ('expired','refunded')`);
  const find = (id) => byId.get(scope, id);
  const reject = (status, message) => {
    throw new BillingError(status, message);
  };
  const unavailable = () =>
    reject(503, 'Clout could not verify this table payment. Please check My Night.');
  const run = (id, work) => exclusive('table:' + id, work, unavailable);
  const closed = () =>
    reject(409, 'This checkout is no longer open. Check My Night for your table status.');

  function info(id) {
    if (id && differentMerchant.get(id, scope))
      return { enabled: false, test, status: 'review', expiresAt: 0 };
    const row = id && find(id);
    return { enabled: enabled(), test, status: row?.status ?? 'unpaid', expiresAt: row?.expires ?? 0 };
  }

  // Generate immutable inputs before talking to Stripe. The same request must
  // return the same session, even if the first response was lost on restart.
  function begin(row) {
    const deadline = Date.now() + duration;
    const expires = Math.floor(deadline / 1000) * 1000;
    if (!(tableStart(row.day, row.time) >= deadline))
      reject(409, 'Online checkout closes 31 minutes before arrival.');
    const label = `Table ${row.table} · ${row.day} at ${clock(row.time)} Houston time`;
    db.prepare(
      `INSERT OR IGNORE INTO clout_table_payments
      (scope,request,owner,attempt,label,expires,status) VALUES (?,?,?,?,?,?,'open')`,
    ).run(scope, row.id, row.owner, randomUUID(), label, expires);
    return find(row.id);
  }

  async function start(row) {
    const metadata = { clout_table: row.request, clout_attempt: row.attempt };
    const suffix = Array.from(row.attempt.slice(0, 8), (hex) =>
      String.fromCharCode(97 + parseInt(hex, 16)),
    ).join('');
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        integration_identifier: 'clout_table_' + suffix,
        allowed_payment_method_types: ['card'],
        adaptive_pricing: { enabled: false },
        client_reference_id: row.request,
        metadata,
        payment_intent_data: { metadata },
        expires_at: row.expires / 1000,
        success_url: back,
        cancel_url: back,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'usd',
              unit_amount: price,
              product_data: { name: 'Clout · NY Social table for two hours', description: row.label },
            },
          },
        ],
      },
      { idempotencyKey: 'clout-table-' + row.attempt },
    );
    if (!session?.id) unavailable();
    db.prepare('UPDATE clout_table_payments SET session=? WHERE attempt=? AND session IS NULL').run(
      session.id,
      row.attempt,
    );
    return session.id;
  }

  function statusFor(session) {
    if (session.status === 'expired' && session.payment_status === 'unpaid') return 'expired';
    if (session.status === 'open' && session.payment_status === 'unpaid') return 'open';
    if (session.status !== 'complete') return 'review';
    const pi = session.payment_intent;
    if (session.payment_status === 'unpaid') {
      if (['canceled', 'requires_payment_method'].includes(pi?.status)) return 'expired';
      return 'processing';
    }
    const charge = pi?.latest_charge;
    if (
      session.payment_status !== 'paid' ||
      pi?.status !== 'succeeded' ||
      pi.amount_received !== price ||
      pi.currency !== 'usd' ||
      pi.metadata?.clout_attempt !== session.metadata.clout_attempt ||
      pi.metadata?.clout_table !== session.client_reference_id ||
      charge?.payment_intent !== pi.id ||
      !charge.paid ||
      !charge.captured ||
      charge.amount_captured !== price ||
      charge.currency !== 'usd' ||
      charge.disputed
    )
      return 'review';
    if (charge.refunded && charge.amount_refunded === price) return 'refunded';
    return charge.amount_refunded === 0 ? 'paid' : 'review';
  }

  // Read Stripe itself, including the latest charge, even on replay. A redirect
  // or a stale "completed" event cannot grant access after a refund.
  async function reconcile(row, { expire = false, eventSession } = {}) {
    const api = stripe.checkout.sessions;
    const id = row.session ?? eventSession ?? (await start(row));
    const read = () => api.retrieve(id, { expand: ['payment_intent.latest_charge'] });
    let session = await read();
    function valid() {
      return (
        session?.id === id &&
        session.mode === 'payment' &&
        session.livemode === !test &&
        session.client_reference_id === row.request &&
        session.metadata?.clout_table === row.request &&
        session.metadata?.clout_attempt === row.attempt &&
        session.currency === 'usd' &&
        session.amount_total === price &&
        session.expires_at === row.expires / 1000
      );
    }
    if (!valid()) unavailable();
    if (session.status === 'open' && (expire || row.expires <= Date.now())) {
      // A payment can win this race. Never release the table until confirmed.
      try {
        await api.expire(id);
      } catch {
        /* verify the outcome below */
      }
      session = await read();
      if (!valid() || session.status === 'open') unavailable();
    }
    const intent = session.payment_intent?.id ?? null;
    if (row.intent && intent !== row.intent && row.status !== 'open') unavailable();
    const status = statusFor(session);
    db.prepare(
      `UPDATE clout_table_payments SET session=?,intent=?,status=?
      WHERE scope=? AND request=? AND attempt=?`,
    ).run(id, intent, status, scope, row.request, row.attempt);
    return { status, url: session.url };
  }

  async function checkout(user, request) {
    if (!user?.registered || !user.id) reject(401, 'Sign in to reserve your table.');
    if (!request?.id || request.owner !== user.id)
      reject(403, 'This reservation belongs to another account.');
    if (!enabled()) unavailable();
    if (
      request.kind !== 'Venue' ||
      request.subject !== 'ny-social' ||
      request.state !== 'Accepted' ||
      !tables.includes(request.table) ||
      !lateTable(request.subject, request.day, request.time) ||
      !venues.find((v) => v.id === request.subject)?.hours.includes(request.time)
    )
      closed();
    return run(request.id, async () => {
      if (differentMerchant.get(request.id, scope)) unavailable();
      const row = find(request.id) ?? begin(request);
      if (row.owner !== user.id || row.status !== 'open') closed();
      const { status, url } = await reconcile(row);
      if (status !== 'open') closed();
      if (new URL(url).origin !== 'https://checkout.stripe.com') unavailable();
      return { url };
    });
  }

  function refresh(id) {
    return run(id, async () => {
      const row = find(id);
      if (row && !['expired', 'refunded'].includes(row.status)) {
        if (!enabled()) unavailable();
        await reconcile(row);
      }
      return info(id);
    });
  }

  function cancel(request) {
    const id = typeof request === 'string' ? request : request.id;
    return run(id, async () => {
      if (differentMerchant.get(id, scope)) unavailable();
      const row = find(id);
      if (!row || ['expired', 'refunded'].includes(row.status)) return;
      if (!enabled()) unavailable();
      const { status } = await reconcile(row, { expire: true });
      if (!['expired', 'refunded'].includes(status))
        reject(409, 'Contact the host about this payment before cancelling.');
    });
  }

  // Called only after official signature, merchant and mode verification.
  async function webhook(event) {
    const obj = event.data.object;
    const session = event.type.startsWith('checkout.session.') && obj.mode === 'payment';
    if (!session && !related.has(event.type)) return false;
    const intent = event.type.startsWith('payment_intent.') ? obj.id : obj.payment_intent;
    const request =
      obj.metadata?.clout_table ??
      (intent &&
        db.prepare('SELECT request FROM clout_table_payments WHERE scope=? AND intent=?').get(scope, intent)
          ?.request);
    if (!request) return true;
    return run(request, async () => {
      const row = find(request);
      if (
        !row ||
        (session && row.session && obj.id !== row.session) ||
        (obj.metadata?.clout_attempt && obj.metadata.clout_attempt !== row.attempt)
      )
        return true;
      if (db.prepare('SELECT 1 FROM clout_billing_events WHERE scope=? AND event=?').get(scope, event.id))
        return true;
      if (!row.session && !session) return true; // Completion will reconcile any earlier charge events.
      await reconcile(row, { eventSession: session ? obj.id : undefined });
      db.prepare('INSERT OR IGNORE INTO clout_billing_events VALUES (?,?,?)').run(
        scope,
        event.id,
        Date.now(),
      );
      db.prepare('DELETE FROM clout_billing_events WHERE received<?').run(Date.now() - 31 * 86400000);
      return true;
    });
  }
  return { info, checkout, refresh, cancel, webhook };
}
