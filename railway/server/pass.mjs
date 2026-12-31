import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import jpeg from 'jpeg-js';
import { z } from 'zod';
import { nowInHouston } from '../web/catalog.ts';

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
const guest = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(90)
      .regex(/^[^\r\n]+$/),
    phone: z
      .string()
      .trim()
      .max(24)
      .regex(/^[0-9() +.\-]+$/)
      .refine((n) => n.replace(/\D/g, '').length >= 7),
    birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    preference: z.string().trim().max(160).default(''),
    manual: z.boolean(),
    consent: z.boolean().default(false),
    photo: z.string().max(212000).optional(),
  })
  .strict();
const blank = {
  memberId: '',
  phone: '',
  birthDate: '',
  preference: '',
  photoUpdated: 0,
  manual: false,
  complete: false,
};
const maxAge = 365 * 86400000;
function normalize(value) {
  if (!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$/.test(value))
    fail(400, 'Please take a new camera photo.');
  const raw = Buffer.from(value.slice(23), 'base64');
  if (raw.length > 155 * 1024) fail(413, 'Please retake the photo.');
  try {
    // Bound decoding, then encode only the pixels. Drop metadata and extra bytes.
    const frame = jpeg.decode(raw, {
      maxResolutionInMP: 0.17,
      maxMemoryUsageInMB: 12,
      tolerantDecoding: false,
    });
    if (frame.width !== 400 || frame.height !== 400) throw Error();
    return jpeg.encode({ data: frame.data, width: 400, height: 400 }, 85).data;
  } catch {
    fail(400, 'Could not read your photo. Retake it or choose the door check.');
  }
}

export function createPass(db, keyHex) {
  const key = /^[a-f0-9]{64}$/i.test(keyHex || '') ? Buffer.from(keyHex, 'hex') : null;
  function requireKey() {
    if (!key) fail(503, 'Private profiles are temporarily unavailable.');
  }
  function seal(data, context) {
    requireKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(context));
    return Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  }
  function unseal(data, context) {
    requireKey();
    const bytes = Buffer.from(data);
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS guest_passes(
    owner TEXT PRIMARY KEY, member TEXT NOT NULL UNIQUE, details BLOB NOT NULL,
    portrait BLOB, photo_at INTEGER NOT NULL, manual INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS guest_pass_expiry ON guest_passes(photo_at) WHERE photo_at>0;`);
  const find = db.prepare('SELECT member,details,photo_at,manual FROM guest_passes WHERE owner=?');
  const picture = db.prepare('SELECT portrait,photo_at FROM guest_passes WHERE owner=?');
  function purge() {
    db.prepare('UPDATE guest_passes SET portrait=NULL,photo_at=0 WHERE photo_at>0 AND photo_at<=?').run(
      Date.now() - maxAge,
    );
  }
  purge();
  function read(user) {
    const row = user?.registered && find.get(user.id);
    if (!row) return blank;
    const photoUpdated = row.photo_at > Date.now() - maxAge ? row.photo_at : 0;
    return {
      memberId: row.member,
      ...JSON.parse(unseal(row.details, 'profile:' + user.id).toString()),
      manual: !!row.manual,
      photoUpdated,
      complete: !!(row.manual || photoUpdated),
    };
  }
  function door(owner) {
    const p = find.get(owner);
    return p && { memberId: p.member, showPhoto: !!p.photo_at && p.photo_at > Date.now() - maxAge };
  }
  function save(user, data) {
    if (!user.registered) fail(401, 'Sign in to save your Clout profile.');
    requireKey();
    const result = guest.safeParse(data);
    if (!result.success) fail(400, 'Check your name, phone, birthday and preferences.');
    const { name, phone, birthDate, preference, manual, consent, photo } = result.data;
    const today = nowInHouston().date;
    const born = Date.parse(birthDate + 'T12:00:00Z');
    const cutoff = Number(today.slice(0, 4)) - 21 + today.slice(4);
    if (
      !Number.isFinite(born) ||
      new Date(born).toISOString().slice(0, 10) !== birthDate ||
      birthDate < '1900-01-01' ||
      birthDate > cutoff
    )
      fail(400, 'Enter a valid birth date. Clout is for adults 21 and older.');
    const existing = picture.get(user.id);
    if (manual && photo) fail(400, 'Select either a photo or the door check.');
    if (photo && !consent) fail(400, 'Consent is required to save a photo.');
    if (!manual && !photo && !(existing?.photo_at > Date.now() - maxAge))
      fail(400, 'Take a photo or choose an ID check at the door.');
    const portrait = manual
      ? null
      : photo
        ? seal(normalize(photo), 'portrait:' + user.id)
        : existing.portrait;
    const photoAt = manual ? 0 : photo ? Date.now() : existing.photo_at;
    const details = seal(JSON.stringify({ phone, birthDate, preference }), 'profile:' + user.id);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO guest_passes VALUES (?,?,?,?,?,?)
       ON CONFLICT(owner) DO UPDATE SET details=excluded.details,portrait=excluded.portrait,
       photo_at=excluded.photo_at,manual=excluded.manual`,
      ).run(
        user.id,
        'CL-' + randomBytes(8).toString('hex').toUpperCase(),
        details,
        portrait,
        photoAt,
        Number(manual),
      );
      db.prepare(
        `INSERT INTO profiles(owner,name,mood) VALUES(?,?,'All venues') ON CONFLICT(owner) DO UPDATE SET name=excluded.name`,
      ).run(user.id, name);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { ok: true };
  }
  // Caller supplies only the authenticated owner's ID or an eligible booking's server-side owner.
  function photo(owner) {
    const row = owner && picture.get(owner);
    if (!row?.portrait || row.photo_at <= Date.now() - maxAge) fail(404, 'No photo available.');
    return unseal(row.portrait, 'portrait:' + owner);
  }
  return { read, save, photo, door, purge };
}
