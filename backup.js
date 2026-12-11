// Encrypted, tamper-proof copy of the employer's database, to restore it or move it to another PC.
// File: "TSDB" | header length (uint32 BE) | header JSON | IV (12) | GCM tag (16) | AES-256-GCM(gzip(JSON)).
// The header (which app version made it) is authenticated too. The random key is shown once to the person exporting.
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const { isNewer } = require('./src/logic');

function exportBackup(payload, appVersion) {
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const header = Buffer.from(JSON.stringify({ format: 'timesheet-backup', app: appVersion, created: new Date().toISOString() }));
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(header);
  const body = Buffer.concat([cipher.update(zlib.gzipSync(JSON.stringify(payload))), cipher.final()]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length);
  return { bytes: Buffer.concat([Buffer.from('TSDB'), len, header, iv, cipher.getAuthTag(), body]), key: key.toString('base64url') };
}

function readBackup(bytes, keyText, appVersion) {
  const n = bytes.length > 8 && bytes.subarray(0, 4).toString() === 'TSDB' ? bytes.readUInt32BE(4) : -1;
  let meta;
  try { meta = JSON.parse(bytes.subarray(8, 8 + n)); } catch {}
  if (n < 0 || meta?.format !== 'timesheet-backup') throw new Error('This file is not a Timesheet backup.');
  if (isNewer(meta.app, appVersion)) throw new Error(`This backup was made with Timesheet ${meta.app}. Update Timesheet to ${meta.app} or later, then import it.`);
  const key = Buffer.from(String(keyText).trim(), 'base64url');
  if (key.length !== 32) throw new Error('That key is incomplete. Paste the whole key that was shown when the backup was made.');
  const header = bytes.subarray(8, 8 + n), iv = bytes.subarray(8 + n, 20 + n), tag = bytes.subarray(20 + n, 36 + n);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv).setAAD(header).setAuthTag(tag);
  let plain;
  try { plain = Buffer.concat([decipher.update(bytes.subarray(36 + n)), decipher.final()]); }
  catch { throw new Error('Wrong key, or the file was changed after the export.'); }
  return { meta, ...JSON.parse(zlib.gunzipSync(plain)) };
}

// The employer's database folder changed (installer): move the database and the server certificate there, unless the new
// folder has its own database. The old files stay, renamed, so going back to the old folder never picks up a stale copy.
function moveData(from, to) {
  const at = (dir, name) => path.join(dir, name);
  if (path.resolve(from).toLowerCase() === path.resolve(to).toLowerCase()
    || fs.existsSync(at(to, 'database.json')) || !fs.existsSync(at(from, 'database.json'))) return false;
  fs.mkdirSync(to, { recursive: true });
  const names = ['certificate.json', 'database.json'].filter(n => fs.existsSync(at(from, n))); // database last: it marks the move done
  for (const n of names) fs.copyFileSync(at(from, n), at(to, n));
  const stamp = Date.now();
  for (const n of names) fs.renameSync(at(from, n), `${at(from, n)}.moved-${stamp}`);
  return true;
}

module.exports = { exportBackup, readBackup, moveData };
