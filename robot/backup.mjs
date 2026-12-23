// Daily backup: copies every document in the database (all collections and sub-collections)
// into one locked file. GitHub keeps each day's file for 90 days. Only the robot can open them.
import { db, backupKey, status } from './common.mjs';
import { createCipheriv, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const enc = v => {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(enc);
  if (typeof v.toDate === 'function' && 'seconds' in v) return { __ts: v.toMillis() };
  if (v.constructor?.name === 'DocumentReference') return { __ref: v.path };
  if (v.constructor?.name === 'GeoPoint') return { __geo: [v.latitude, v.longitude] };
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
};
const docs = {};
async function walk(cols) {
  for (const c of cols) {
    const refs = await c.listDocuments();
    for (const r of refs) {
      const s = await r.get();
      if (s.exists) docs[r.path] = enc(s.data());
      await walk(await r.listCollections());
    }
  }
}
try {
  await walk(await db.listCollections());
  const n = Object.keys(docs).length;
  const json = JSON.stringify({ v: 1, at: Date.now(), project: process.env.GCLOUD_PROJECT || '', docs });
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', backupKey(), iv);
  const body = Buffer.concat([c.update(gzipSync(json)), c.final()]);
  mkdirSync('backup', { recursive: true });
  writeFileSync('backup/wgmr-backup.bin', Buffer.concat([Buffer.from('WGMR1'), iv, c.getAuthTag(), body]));
  const cols = {}; for (const p of Object.keys(docs)) { const k = p.split('/')[0]; cols[k] = (cols[k] || 0) + 1; }
  console.log(`Backed up ${n} documents:`, cols);
  if (!process.env.NO_STATUS) await status('backup', true, `${n} documents saved`);
} catch (e) {
  console.error('Backup failed:', e);
  if (!process.env.NO_STATUS) await status('backup', false, e.message);
  process.exit(1);
}
