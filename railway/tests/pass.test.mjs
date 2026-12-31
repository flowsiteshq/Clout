import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import jpeg from 'jpeg-js';
import { createPass } from '../server/pass.mjs';

const user = { registered: true, id: 'own' };
const raw = {
  name: 'Taylor Bell',
  manual: true,
  phone: '713 555 0199',
  birthDate: '1992-06-09',
  preference: 'Quiet corner',
};
function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-03-01T03:00Z') });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE profiles(owner TEXT PRIMARY KEY,name TEXT,mood TEXT)');
  const key = randomBytes(32).toString('hex');
  const pass = createPass(db, key);
  return { db, pass, key };
}
function makePhoto(width = 400) {
  const data = jpeg.encode({ width, height: 400, data: Buffer.alloc(width * 400 * 4, 110) }, 84).data;
  return 'data:image/jpeg;base64,' + data.toString('base64');
}
test('only a registered adult can opt into a valid check-in portrait or choose in-person ID', (t) => {
  const { db, pass } = fixture(t);
  assert.throws(() => pass.save({ registered: false }, raw), { status: 401 });
  assert.throws(() => createPass(db).save(user, raw), { status: 503 });
  for (const invalid of [
    { birthDate: '2006-03-01' },
    { birthDate: '1994-02-29' },
    { phone: '12345' },
    { manual: false },
    { manual: false, consent: false, photo: makePhoto() },
    { manual: true, photo: makePhoto() },
    { manual: false, photo: makePhoto(380), consent: true },
    { manual: false, consent: true, photo: 'data:image/jpeg;base64,AAAA' },
  ])
    assert.throws(() => pass.save(user, { ...raw, ...invalid }), { status: 400 });
  pass.save(user, { ...raw, birthDate: '2006-02-28' });
  assert.equal(pass.read(user).complete, true);
  assert.throws(() => pass.photo('own'), { status: 404 });
});
test('a persistent member ID survives photo replacement, removal and retention cleanup', (t) => {
  const { db, pass, key } = fixture(t);
  const capture = { ...raw, photo: makePhoto(), manual: false, consent: true };
  pass.save(user, capture);
  const id = pass.read(user).memberId;
  assert.match(id, /^CL-[0-9A-F]{16}$/);
  const row = () => db.prepare('SELECT * FROM guest_passes').get();
  const picture = pass.photo('own');
  assert.equal(jpeg.decode(picture).width, 400);
  assert.equal(Buffer.from(row().portrait).includes(picture), false);
  for (const field of ['phone', 'preference', 'birthDate'])
    assert.equal(Buffer.from(row().details).includes(Buffer.from(raw[field])), false);
  assert.deepEqual(createPass(db, key).photo('own'), picture);
  assert.throws(() => pass.photo('other'), { status: 404 });
  pass.save(user, raw);
  assert.equal(row().portrait, null);
  assert.equal(pass.read(user).memberId, id);
  pass.save(user, capture);
  t.mock.timers.tick(365 * 86400000);
  assert.throws(() => pass.photo('own'), { status: 404 });
  assert.equal(pass.read(user).complete, false);
  pass.purge();
  assert.equal(row().portrait, null);
  assert.equal(pass.read(user).memberId, id);
});
