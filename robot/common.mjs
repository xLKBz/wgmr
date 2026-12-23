// Shared bits for the robot's jobs: database connection, health status and the league log.
import admin from 'firebase-admin';
import { createHash } from 'node:crypto';

export const SEASON = process.env.SEASON || '2026';
const SA = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
admin.initializeApp({ credential: admin.credential.cert(SA) });
export { admin };
export const db = admin.firestore();
// Backups are locked with a key made from the robot's own secret, so only the robot can open them.
export const backupKey = () => createHash('sha256').update('wgmr-backup:' + (process.env.BACKUP_KEY || SA.private_key)).digest();

export const getJSON = async url => { const r = await fetch(url, { headers: { 'user-agent': 'wgmr-robot' } }); if (!r.ok) throw new Error(`${url} -> ${r.status}`); return r.json(); };

// Health: the Commissioner Tools Safety tab shows the last run of each job.
export async function status(job, ok, note = '') {
  const run = process.env.GITHUB_RUN_ID ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : '';
  await db.doc(`status/${job}`).set({ job, ok, note: String(note).slice(0, 300), at: Date.now(), run, ...(ok ? { lastOk: Date.now() } : { lastFail: Date.now() }) }, { merge: true });
}
// League log: anyone in the league can read it, nobody can edit it.
export async function log(kind, text) {
  await db.collection('log').doc(`${Date.now()}_robot_${Math.random().toString(36).slice(2, 6)}`).set({ at: Date.now(), by: 'Robot', uid: 'robot', kind, text: String(text).slice(0, 400) });
}
