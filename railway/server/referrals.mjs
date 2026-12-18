import { randomBytes } from 'node:crypto';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const invite = () => Array.from(randomBytes(12), (b) => alphabet[b & 31]).join('');
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const invalid = () => fail(400, 'Check your invite code or leave it blank.');

export function createReferrals(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS talent_invites (
      owner TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS booking_referrals (
      id TEXT PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
      code TEXT REFERENCES talent_invites(code)
    );
    CREATE INDEX IF NOT EXISTS referral_code ON booking_referrals(code);
    CREATE TABLE IF NOT EXISTS arrivals (
      id TEXT PRIMARY KEY REFERENCES requests(id),
      owner TEXT NOT NULL, actor TEXT NOT NULL, arrived INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS arrivals_no_update BEFORE UPDATE ON arrivals
      BEGIN SELECT RAISE(ABORT,'Arrival already recorded'); END;
    CREATE TRIGGER IF NOT EXISTS arrivals_no_delete BEFORE DELETE ON arrivals
      BEGIN SELECT RAISE(ABORT,'Arrival already recorded'); END;
  `);
  const approved = db.prepare(`SELECT 1 FROM requests
    WHERE owner=? AND kind='Application' AND subject='Talent' AND state='Accepted' LIMIT 1`);
  const ownerCode = db.prepare('SELECT code FROM talent_invites WHERE owner=?');
  const codeOwner = db.prepare('SELECT owner FROM talent_invites WHERE code=?');
  const issue = db.prepare('INSERT OR IGNORE INTO talent_invites(owner,code) VALUES (?,?)');

  // Compare current ownership on every read. A guest can merge into the referring account.
  const totals = db.prepare(`SELECT count(*) AS requests, count(a.id) AS visits,
      count(*) FILTER (WHERE r.state='Accepted') AS confirmed
    FROM booking_referrals f JOIN requests r ON r.id=f.id
    LEFT JOIN arrivals a ON a.id=r.id
    WHERE f.code=? AND r.owner<>? AND r.kind='Venue' AND r.subject='ny-social' AND r.state<>'Sending'`);
  function info(user) {
    if (!user?.registered || !user.id || !approved.get(user.id)) return null;
    let row = ownerCode.get(user.id);
    while (!row) {
      issue.run(user.id, invite());
      row = ownerCode.get(user.id);
    }
    return { code: row.code, ...totals.get(row.code, user.id) };
  }

  function resolve(user, input) {
    if (input == null) return '';
    if (typeof input !== 'string') invalid();
    const raw = input.trim();
    if (!raw) return '';
    if (!/^[A-HJ-NP-Za-hj-np-z2-9]{12}$/.test(raw)) invalid();
    const code = raw.toUpperCase(),
      owner = codeOwner.get(code)?.owner;
    if (!owner || owner === user.id || !approved.get(owner)) invalid();
    return code;
  }

  // An omitted code is also final. Retries cannot claim or redirect an existing booking.
  const link = db.prepare(`INSERT INTO booking_referrals(id,code)
    SELECT r.id,i.code FROM requests r LEFT JOIN talent_invites i ON i.code=?
    WHERE r.id=? AND r.kind='Venue' AND r.subject='ny-social'
      AND (?='' OR (i.owner IS NOT NULL AND i.owner<>r.owner))
    ON CONFLICT(id) DO NOTHING`);
  const linked = db.prepare('SELECT code FROM booking_referrals WHERE id=?');
  const attach = (id, code = '') => {
    link.run(code, id, code);
  };
  const lookup = (id) => linked.get(id)?.code ?? '';

  const arrived = db.prepare('SELECT arrived FROM arrivals WHERE id=?');
  const arrival = (id) => arrived.get(id)?.arrived ?? 0;
  const eligible = db.prepare(`SELECT owner FROM requests
    WHERE id=? AND subject='ny-social' AND kind='Venue' AND state='Accepted'`);
  const record = db.prepare(
    'INSERT INTO arrivals(id,owner,actor,arrived) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING',
  );
  function checkIn(user, id) {
    if (user?.host !== true || !user.id) fail(403, 'Host access required.');
    const booking = typeof id === 'string' && eligible.get(id);
    if (!booking) fail(409, 'Check-in requires a confirmed NY Social booking.');
    record.run(id, booking.owner, user.id, Date.now());
    return arrival(id);
  }
  return { info, resolve, attach, lookup, checkIn, arrival };
}
