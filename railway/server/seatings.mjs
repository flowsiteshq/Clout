import { lateTable, nyeDate, tableStart, venues } from '../web/catalog.ts';

const hour = 3600000;
const cutoff = 31 * 60000;
const stop = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const changed = () => stop(409, 'This table is no longer available. Choose another table or time.');

export function createSeatings(db, billing, pass) {
  db.exec(`CREATE TABLE IF NOT EXISTS table_offers (
    request TEXT PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
    source TEXT NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS request_seats ON requests(subject,day,"table",state);`);
  const find = db.prepare('SELECT * FROM table_offers WHERE request=?');
  const lookup = (id) => find.get(id);
  const overlapping = db.prepare(`SELECT DISTINCT r."table" AS seat FROM requests r
    LEFT JOIN table_offers t ON t.request=r.id
    WHERE r.kind='Venue' AND r.subject='ny-social' AND r.day=? AND r.id<>?
    AND r.state='Accepted' AND r."table"<>''
    AND ((t.starts IS NOT NULL AND t.starts<? AND t.ends>?)
    OR (t.starts IS NULL AND ABS((julianday('2000-01-01 '||r.time)-julianday('2000-01-01 '||?))*1440)<119.99))`);
  function unavailable(day, time, except = '') {
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !venues[0].hours.includes(time)) return [];
    const start = tableStart(day, time);
    if (!Number.isFinite(start)) return [];
    return overlapping.all(day, except, start + 2 * hour, start, time).map((x) => x.seat);
  }
  function checkSeat(row) {
    if (
      row.subject === 'ny-social' &&
      row.table &&
      unavailable(row.day, row.time, row.id).includes(row.table)
    )
      changed();
  }
  function attach(user, row) {
    if (row.day === nyeDate) stop(409, 'Use NY Social’s New Year’s Eve section page for December 31.');
    checkSeat(row);
    if (!lateTable(row.subject, row.day, row.time)) return;
    if (!user.registered) stop(401, 'Sign in to Clout to request an evening table.');
    const p = pass?.read(user);
    if (!p?.complete) stop(400, 'Complete your Clout profile before requesting a table.');
    const name = db.prepare('SELECT name FROM profiles WHERE owner=?').get(user.id)?.name;
    if (row.guest !== name || row.email !== user.email || row.phone !== p.phone)
      stop(400, 'Use the contact details on your Clout profile.');
    if (!row.table || !row.terms) stop(400, 'Select a table and acknowledge the $99 price for two hours.');
    const start = tableStart(row.day, row.time);
    if (!(start > Date.now() + cutoff))
      stop(409, 'Choose a later seating. Online checkout needs 31 minutes before arrival.');
    db.prepare('INSERT INTO table_offers VALUES(?,?,?,?)').run(row.id, row.source, start, start + 2 * hour);
  }
  function info(row, host = false) {
    const offer = lookup(row.id);
    if (!offer) return;
    const payment = billing.tables.info(row.id);
    const paid = payment.enabled && !payment.test && payment.status === 'paid';
    const canCheckIn =
      paid && row.state === 'Accepted' && Date.now() >= offer.starts - hour && Date.now() < offer.ends;
    return {
      ...payment,
      source: offer.source,
      start: offer.starts,
      end: offer.ends,
      paid,
      canCheckIn,
      ...(host && canCheckIn ? pass.door(row.owner) : {}),
    };
  }
  async function observe(row, sync) {
    const offer = info(row);
    if (!offer) return;
    if (['Cancelled', 'Declined'].includes(row.state)) {
      if (offer.status === 'open') await billing.tables.cancel(row.id);
      return;
    }
    if (!row.nyId || row.state === 'Sending') return;
    const payment =
      offer.status === 'open' || offer.status === 'processing' ? await billing.tables.refresh(row.id) : offer;
    if (payment.status === 'expired' || (payment.status === 'unpaid' && Date.now() >= offer.start - cutoff)) {
      await billing.tables.cancel(row.id);
      await sync(row, 'cancel');
    }
  }
  const collectable = db.prepare(`SELECT r.* FROM requests r JOIN table_offers t ON t.request=r.id
    WHERE r.state IN ('Pending','Accepted','Contacted') AND t.ends>? ORDER BY t.starts`);
  function expiring() {
    return collectable.all(Date.now() - 86400000).filter((row) => {
      const p = info(row);
      return (
        p.status === 'expired' ||
        (p.status === 'open' && p.expiresAt <= Date.now()) ||
        (p.status === 'unpaid' && p.start <= Date.now() + cutoff)
      );
    });
  }
  return { lookup, attach, info, checkSeat, unavailable, observe, expiring };
}
