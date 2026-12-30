// WGMR robot, reminders: runs every hour during the season.
// About 1 to 2 hours before a group of games kicks off, anyone who turned on reminders and still has
// Pick 5 spots open (or no tiebreaker before the last game) gets one notification on their phone.
// Each person gets at most one reminder per kickoff time, and never more than 4 a week.
import { db, admin, SEASON, getJSON, status } from './common.mjs';

const H = 3600e3, now = Date.now();
try {
  const cur = await getJSON('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard');
  if (cur.season?.type !== 2) { console.log('Not the regular season.'); await status('reminders', true, 'Off season for Pick 5'); process.exit(0); }
  let w = cur.week?.number || 1;
  if ((cur.events || []).length && cur.events.every(e => e.status?.type?.state === 'post')) w++;
  if (w > 18) { await status('reminders', true, 'Season over'); process.exit(0); }
  const key = `${SEASON}-w${w}`, L = (await db.doc(`p5lines/${key}`).get()).data();
  if (!L?.starts) { await status('reminders', true, `Week ${w} lines not locked yet`); process.exit(0); }
  const kicks = [...new Set(Object.values(L.starts))].sort((a, b) => a - b);
  const soon = kicks.find(t => t - now > 50 * 60e3 && t - now <= 2 * H + 10 * 60e3); // the next kickoff, 1-2 hours away
  if (!soon) { await status('reminders', true, 'No kickoff in the next 2 hours'); process.exit(0); }
  const open = Object.keys(L.starts).filter(g => L.starts[g] >= soon && L.lines?.[g] != null); // games still open to pick
  const tbOpen = L.starts[L.tb] >= soon;
  const label = new Date(soon).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', minute: '2-digit' }).replace(':00', '');

  const subs = (await db.collection('push').get()).docs.map(d => ({ uid: d.id, ...d.data() })).filter(s => (s.tokens || []).length && s.on !== false);
  let sent = 0;
  for (const s of subs) {
    const u = (await db.doc(`users/${s.uid}`).get()).data();
    if (!u || !u.un) continue; // anyone with an account and a username who asked for reminders
    const remRef = db.doc(`rem/${key}__${s.uid}`), rem = (await remRef.get()).data() || { slots: [] };
    if (rem.slots.includes(soon) || rem.slots.length >= 4) continue;
    let made = 0;
    for (const g of Object.keys(L.starts)) if ((await db.doc(`p5g/${key}/${g}/${s.uid}`).get()).exists) made++;
    const hasTb = (await db.doc(`p5g/${key}/tb/${s.uid}`).get()).exists;
    let title, body;
    if (made < 5 && open.length) { title = `Pick 5 · Week ${w}`; body = made ? `You have ${made} of 5 picks. Games kick off ${label}.` : `You haven't made your Week ${w} picks yet. Games kick off ${label}.`; }
    else if (made && !hasTb && tbOpen) { title = `Pick 5 · Week ${w}`; body = `Don't forget your tiebreaker guess before the last game.`; }
    else continue;
    const res = await admin.messaging().sendEachForMulticast({ tokens: s.tokens, notification: { title, body }, webpush: { fcmOptions: { link: 'https://wegetmadrespect.com/#pick5' }, notification: { icon: 'https://wegetmadrespect.com/icon-192.png' } } });
    const dead = s.tokens.filter((t, i) => !res.responses[i].success && /registration-token-not-registered|invalid-argument|invalid-registration/.test(res.responses[i].error?.code || ''));
    if (dead.length) await db.doc(`push/${s.uid}`).update({ tokens: admin.firestore.FieldValue.arrayRemove(...dead) });
    if (res.successCount) { sent++; await remRef.set({ slots: [...rem.slots, soon] }); }
  }
  console.log(`Reminders for ${label}: sent to ${sent} of ${subs.length} people with reminders on.`);
  await status('reminders', true, `${sent} sent for ${label}`);
} catch (e) {
  console.error(e);
  await status('reminders', false, e.message);
  process.exit(1);
}
