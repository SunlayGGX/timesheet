const test = require('node:test');
const assert = require('node:assert/strict');
const { exportBackup, readBackup } = require('../backup');

test('backup: round trip with the one-time key; wrong key, tampering and newer versions are refused', () => {
  const payload = { db: { employees: [{ id: 'e1', name: 'Ana' }], weeks: {} }, tls: { key: 'k', cert: 'c' } };
  const { bytes, key } = exportBackup(payload, '0.1.0');
  assert.equal(key.length, 43);
  assert.doesNotMatch(bytes.toString('latin1'), /Ana/); // encrypted
  const back = readBackup(bytes, ` ${key}\n`, '0.1.0');
  assert.deepEqual(back.db, payload.db);
  assert.equal(back.meta.app, '0.1.0');
  assert.equal(readBackup(bytes, key, '0.2.0').tls.cert, 'c'); // a later app imports it

  assert.throws(() => readBackup(bytes, key, '0.0.9'), /made with Timesheet 0\.1\.0/);
  assert.throws(() => readBackup(bytes, exportBackup(payload, '0.1.0').key, '0.1.0'), /Wrong key/);
  assert.throws(() => readBackup(bytes, key.slice(0, 20), '0.1.0'), /incomplete/);
  const tampered = Buffer.from(bytes);
  tampered[tampered.length - 5] ^= 1;
  assert.throws(() => readBackup(tampered, key, '0.1.0'), /changed after the export/);
  const relabeled = Buffer.from(bytes.toString('latin1').replace('"app":"0.1.0"', '"app":"0.0.1"'), 'latin1');
  assert.throws(() => readBackup(relabeled, key, '0.1.0'), /changed after the export/); // the header is authenticated
  assert.throws(() => readBackup(Buffer.from('{"employees":[]}'), key, '0.1.0'), /not a Timesheet backup/);
});
