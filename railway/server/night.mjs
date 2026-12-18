import { createReferrals } from './referrals.mjs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  addDate,
  categories,
  choices,
  events,
  eventDate,
  nowInHouston,
  plans,
  roles,
  talent,
  venues,
  tables,
} from '../web/catalog.ts';

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
const invalid = (message) => fail(400, message);
const conflict = () => fail(409, 'This request has changed. Refresh My Night to see its status.');
const offline = () =>
  fail(503, 'NY Social could not verify this request. Check My Night before trying again.');
const path = 'https://nysocial-houston.mellowbuddy65536.chatgpt.site/api/clout';
export function connect(secret) {
  return async (body) => {
    if (!secret) offline();
    const response = await fetch(path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8500),
      headers: { 'content-type': 'application/json', 'x-clout-bridge': secret },
      body: JSON.stringify(body),
    }).catch(offline);
    if (response.status === 409) conflict();
    if (response.status === 429) fail(429, 'Too many requests. Please try again later.');
    if (response.status === 400)
      invalid('NY Social could not accept those details. Check your date and contact information.');
    if (response.status === 404) fail(404, 'NY Social could not find this request.');
    if (!response.ok) offline();
    return response.json().catch(offline);
  };
}
const short = z
  .string()
  .trim()
  .min(1)
  .max(96)
  .regex(/^[^\r\n]+$/);
const id = z.string().uuid();
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('checkIn'), id }),
  z.object({ action: z.literal('save'), item: short, active: z.boolean() }),
  z.object({ action: z.literal('profile'), name: short, mood: short }),
  z.object({ action: z.literal('update'), id, state: z.enum(['Cancelled', 'Accepted', 'Declined']) }),
  z.object({
    action: z.literal('create'),
    id,
    subject: short,
    kind: z.enum(['Venue', 'Talent', 'Event', 'Membership', 'Application']),
    guest: short,
    email: z.string().trim().email().max(254).toLowerCase(),
    size: z.number().int().min(1).max(12),
    notes: z.string().trim().max(600),
    day: z.string().max(10),
    time: z.string().max(5),
    adult: z.literal(true),
    consent: z.boolean().optional(),
    referral: z.string().trim().max(20).default(''),
    table: z.string().max(3).default(''),
    phone: z.string().trim().max(26).default(''),
  }),
]);
function validate(v) {
  const target = {
    Venue: venues,
    Event: events,
    Talent: talent,
    Membership: plans,
    Application: roles.map((id) => ({ id })),
  }[v.kind].find((x) => x.id === v.subject);
  if (!target) invalid('This listing is unavailable.');
  if (['Venue', 'Event', 'Talent'].includes(v.kind)) {
    const { date, time } = nowInHouston();
    if (
      !/^\d{4}-\d\d-\d\d$/.test(v.day) ||
      v.day < date ||
      v.day > addDate(date, 90) ||
      !Number.isFinite(Date.parse(v.day)) ||
      addDate(v.day, 0) !== v.day ||
      !/^([01]\d|2[0-3]):[03]0$/.test(v.time) ||
      (v.day === date && v.time <= time)
    )
      invalid('Please select a future time within 90 days.');
    if (v.kind === 'Venue' && !target.hours.includes(v.time)) invalid('Choose a listed time.');
    if (v.kind === 'Talent' && !/^(1[7-9]|2[0-3]):00$/.test(v.time)) invalid('Choose a listed time.');
    if (v.kind === 'Event' && (eventDate(target) !== v.day || v.time !== target.time))
      invalid('Reopen the event for its next date.');
  } else {
    v.day = '';
    v.time = '';
    v.size = 1;
  }
  if (v.kind === 'Application' && v.notes.length < 3) invalid('Tell us about your work.');
  if (v.subject === 'ny-social') {
    if (!v.consent) invalid('Please agree to share your request with NY Social.');
    if (v.guest.length > 90 || (v.table && !tables.includes(v.table)))
      invalid('Check your name or table preference.');
    if (v.phone && (!/^[0-9() +.\-]+$/.test(v.phone) || v.phone.replace(/\D/g, '').length < 7))
      invalid('Check your phone number.');
  } else {
    v.table = '';
    v.phone = '';
  }
}
const states = {
  confirmed: 'Accepted',
  contacted: 'Contacted',
  pending: 'Pending',
  cancelled: 'Cancelled',
  declined: 'Declined',
};
const fields = ['id', 'subject', 'kind', 'guest', 'email', 'day', 'time', 'size', 'notes', 'table', 'phone'];
export function createNight(db, bridge, billing) {
  db.exec(`CREATE TABLE IF NOT EXISTS saved(owner TEXT,item TEXT,PRIMARY KEY(owner,item));
 CREATE TABLE IF NOT EXISTS profiles(owner TEXT PRIMARY KEY,name TEXT,mood TEXT);
 CREATE TABLE IF NOT EXISTS requests(
 id TEXT PRIMARY KEY,subject TEXT,kind TEXT,guest TEXT,email TEXT,day TEXT,time TEXT,size INTEGER,notes TEXT,"table" TEXT,phone TEXT,
 owner TEXT NOT NULL,created INTEGER,state TEXT NOT NULL,receipt TEXT UNIQUE,nyId TEXT DEFAULT '',synced INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS requests_owner ON requests(owner,created DESC);
 CREATE INDEX IF NOT EXISTS requests_created ON requests(created DESC);`);
  const invitations = createReferrals(db);
  const find = db.prepare('SELECT * FROM requests WHERE id=?');
  const inflight = new Map();
  async function serial(id, run) {
    const result = (inflight.get(id) ?? Promise.resolve()).then(run, run);
    inflight.set(id, result);
    try {
      return await result;
    } finally {
      if (inflight.get(id) === result) inflight.delete(id);
    }
  }
  async function sync(row, action, status) {
    const { receipt, day: date, time, size: guests, table, guest: name, email, phone, notes } = row;
    const source = action === 'create' ? invitations.lookup(row.id) : '';
    const b = await bridge(
      action === 'create'
        ? {
            action,
            receipt,
            date,
            time,
            guests,
            table,
            name,
            email,
            phone,
            notes: source ? ('CLOUT referral ' + source + '\n' + notes).trim() : notes,
            consent: true,
          }
        : { action, receipt, ...(status ? { status } : {}) },
    );
    if (
      !b ||
      typeof b.id !== 'string' ||
      !b.id.startsWith('NY-') ||
      b.kind !== 'table' ||
      !Object.hasOwn(states, b.status) ||
      b.date !== date ||
      b.time !== time ||
      b.guests !== guests ||
      b.table !== table ||
      (row.nyId && b.id !== row.nyId)
    )
      offline();
    db.prepare('UPDATE requests SET state=?,nyId=?,synced=? WHERE id=?').run(
      states[b.status],
      b.id,
      Date.now(),
      row.id,
    );
    return { id: row.id, nyId: b.id, state: states[b.status] };
  }
  async function read(u) {
    const mine = db.prepare('SELECT * FROM requests WHERE owner=? ORDER BY created DESC').all(u.id);
    const queue = u.host
      ? db.prepare("SELECT * FROM requests WHERE state!='Sending' ORDER BY created DESC").all()
      : [];
    const todo = [
      ...new Set(
        [...mine, ...queue]
          .filter((r) => r.receipt && !['Cancelled', 'Declined'].includes(r.state))
          .map((r) => r.id),
      ),
    ];
    const failed = new Set();
    const deadline = Date.now() + 8000;
    await Promise.all(
      Array.from({ length: Math.min(5, todo.length) }, async () => {
        while (todo.length && Date.now() < deadline) {
          const id = todo.shift();
          try {
            await serial(id, async () => {
              const r = find.get(id);
              if (r) await sync(r, 'check');
            });
          } catch (e) {
            failed.add(id);
          }
        }
      }),
    );
    const shape = (rows) =>
      rows
        .map((r) => find.get(r.id))
        .filter(Boolean)
        .map(({ receipt, owner, synced, ...r }) => ({
          ...r,
          referral: invitations.lookup(r.id),
          checkedIn: invitations.arrival(r.id),
          stale: failed.has(r.id) || todo.includes(r.id),
        }));
    const p = db.prepare('SELECT name,mood FROM profiles WHERE owner=?').get(u.id);
    return {
      name: p?.name || u.name,
      email: u.email,
      mood: p?.mood || categories[0],
      host: u.host,
      registered: u.registered,
      billing: billing.info(u),
      referral: invitations.info(u),
      saved: db
        .prepare('SELECT item FROM saved WHERE owner=?')
        .all(u.id)
        .map((r) => r.item),
      requests: shape(mine),
      inbox: shape(queue),
    };
  }
  async function change(u, body) {
    const result = schema.safeParse(body);
    if (!result.success) invalid('Check your details and try again.');
    const v = result.data,
      owner = u.id;
    if (v.action === 'profile') {
      if (!categories.includes(v.mood)) invalid('Choose a category.');
      db.prepare('INSERT OR REPLACE INTO profiles VALUES (?,?,?)').run(owner, v.name, v.mood);
    } else if (v.action === 'save') {
      if (!choices.some((x) => x.id === v.item)) invalid('Unknown listing.');
      db.prepare(
        v.active ? 'INSERT OR IGNORE INTO saved VALUES (?,?)' : 'DELETE FROM saved WHERE owner=? AND item=?',
      ).run(owner, v.item);
    } else
      return serial(v.id, async () => {
        let row = find.get(v.id);
        if (v.action === 'checkIn') {
          if (!u.host) fail(403, 'Host access required.');
          if (!row || !row.receipt || row.state !== 'Accepted') conflict();
          if (!invitations.arrival(row.id)) {
            const fresh = await sync(row, 'check');
            if (fresh.state !== 'Accepted') conflict();
          }
          return { id: row.id, checkedIn: invitations.checkIn(u, row.id) };
        }
        if (v.action === 'update') {
          const cancel = v.state === 'Cancelled';
          if (!cancel && !u.host) fail(403, 'Host access required.');
          if (
            !row ||
            (cancel && row.owner !== owner) ||
            invitations.arrival(row.id) ||
            !['Pending', 'Contacted', ...(cancel ? ['Accepted'] : [])].includes(row.state)
          )
            conflict();
          if (row.receipt)
            return sync(
              row,
              cancel ? 'cancel' : 'update',
              cancel ? undefined : v.state === 'Accepted' ? 'confirmed' : 'declined',
            );
          db.prepare('UPDATE requests SET state=? WHERE id=?').run(v.state, v.id);
          return { id: v.id, state: v.state };
        }
        validate(v);
        const ny = v.subject === 'ny-social',
          retrying = !!row;
        const referral = ny ? invitations.resolve(u, v.referral) : '';
        if (row) {
          if (
            row.owner !== owner ||
            invitations.lookup(row.id) !== referral ||
            fields.some((k) => row[k] !== v[k])
          )
            conflict();
          if (row.state !== 'Sending') return { id: v.id, nyId: row.nyId, state: row.state };
        } else {
          if (
            db
              .prepare('SELECT count(*) AS n FROM requests WHERE owner=? AND created>?')
              .get(owner, Date.now() - 3600000).n >= 30
          )
            fail(429, 'Too many requests. Please try again later.');
          db.exec('BEGIN IMMEDIATE');
          try {
            db.prepare('INSERT INTO requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
              ...fields.map((k) => v[k]),
              owner,
              Date.now(),
              ny ? 'Sending' : 'Pending',
              ny ? randomUUID() : null,
              '',
              0,
            );
            if (ny) invitations.attach(v.id, referral);
            db.exec('COMMIT');
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
          row = find.get(v.id);
        }
        if (!ny) return { id: v.id, state: 'Pending' };
        try {
          return await sync(row, 'create');
        } catch (e) {
          // Reconcile an uncertain delivery by its server-only receipt before any retry.
          if (!retrying && [400, 429].includes(e.status))
            db.prepare("DELETE FROM requests WHERE id=? AND state='Sending'").run(v.id);
          throw e;
        }
      });
    return { ok: true };
  }
  return { read, change };
}
