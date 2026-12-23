// Puts a backup back into the database: node robot/restore.mjs <file> [restore]
// Without the word "restore" it only reports what's in the file and what would change.
// Every document in the backup is written back exactly as it was. Documents made after the
// backup are left alone (nothing is deleted).
import { db, admin, backupKey, log } from './common.mjs';
import { createDecipheriv } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const [file, mode] = process.argv.slice(2);
const buf = readFileSync(file);
if (buf.subarray(0, 5).toString() !== 'WGMR1') throw new Error('Not a WGMR backup file');
const d = createDecipheriv('aes-256-gcm', backupKey(), buf.subarray(5, 17)); d.setAuthTag(buf.subarray(17, 33));
const data = JSON.parse(gunzipSync(Buffer.concat([d.update(buf.subarray(33)), d.final()])).toString());
const dec = v => {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(dec);
  if ('__ts' in v) return admin.firestore.Timestamp.fromMillis(v.__ts);
  if ('__ref' in v) return db.doc(v.__ref);
  if ('__geo' in v) return new admin.firestore.GeoPoint(...v.__geo);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]));
};
const paths = Object.keys(data.docs);
console.log(`Backup from ${new Date(data.at).toISOString()} with ${paths.length} documents.`);
if (mode !== 'restore') { console.log('Dry run only. Nothing was changed.'); process.exit(0); }
let n = 0;
for (let i = 0; i < paths.length; i += 400) {
  const b = db.batch();
  for (const p of paths.slice(i, i + 400)) { b.set(db.doc(p), dec(data.docs[p])); n++; }
  await b.commit();
}
await log('safety', `Restored the database from the backup of ${new Date(data.at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })} ET (${n} documents).`);
console.log(`Restored ${n} documents.`);
