// WGMR robot, Pick 5 part: locks each regular-season week's spreads once a day.
// For every game that hasn't started and has a DraftKings line on ESPN, it saves the line the first
// time it sees one. A saved line is never changed, so everyone plays the same numbers.
// Lines are saved in p5lines/<season>-w<week> as the home team's spread (home -3.5 is saved as -3.5).
import admin from 'firebase-admin';

const SEASON = process.env.SEASON || '2026';
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();

const getJSON = async url => { const r = await fetch(url, { headers: { 'user-agent': 'wgmr-robot' } }); if (!r.ok) throw new Error(`${url} -> ${r.status}`); return r.json(); };

function homeLine(c) {
  const o = c.odds?.[0]; if (!o) return null;
  const h = c.competitors.find(x => x.homeAway === 'home').team.abbreviation, a = c.competitors.find(x => x.homeAway === 'away').team.abbreviation;
  const d = String(o.details || '').trim(), m = d.match(/^([A-Z]{2,3})\s+(-?\d+(?:\.\d+)?)$/);
  if (/^(EVEN|PK|PICK)/i.test(d)) return 0;
  if (m) return m[1] === h ? +m[2] : m[1] === a ? -m[2] : null;
  return typeof o.spread === 'number' ? o.spread : null;
}

const cur = await getJSON('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard');
if (cur.season?.type !== 2) { console.log('Not the regular season, nothing to lock.'); process.exit(0); }
let wk = cur.week?.number || 1;
// Once every game of this week is final, the next week is the one to lock.
const weeks = (cur.events || []).length && cur.events.every(e => e.status?.type?.state === 'post') ? [wk + 1] : [wk, wk + 1];

for (const w of weeks.filter(w => w <= 18)) {
  const d = await getJSON(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=${w}&dates=${SEASON}`);
  const evs = (d.events || []).sort((x, y) => Date.parse(x.date) - Date.parse(y.date));
  if (!evs.length) continue;
  const ref = db.doc(`p5lines/${SEASON}-w${w}`), snap = await ref.get(), have = snap.exists ? snap.data() : null, lines = { ...(have?.lines || {}) };
  let added = 0;
  for (const e of evs) {
    const c = e.competitions[0];
    if (lines[e.id] != null || e.status?.type?.state !== 'pre' || Date.parse(e.date) <= Date.now()) continue;
    const ln = homeLine(c); if (ln == null) continue;
    lines[e.id] = ln; added++;
  }
  if (!added) { console.log(`Week ${w}: nothing new to lock (${Object.keys(lines).length} lines saved).`); continue; }
  if (have) await ref.update({ lines });
  else await ref.set({ season: SEASON, week: w, lines, tb: evs[evs.length - 1].id, at: Date.now(), by: 'robot' });
  console.log(`Week ${w}: locked ${added} new line(s), ${Object.keys(lines).length} total.`);
}
