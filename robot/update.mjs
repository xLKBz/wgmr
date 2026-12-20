// WGMR robot: runs every few minutes on GitHub during the playoffs.
// - Saves each drafted player's Sleeper PPR projection, and stops updating a team's
//   projections 15 minutes before its kickoff (that's the "lock").
// - When a game is final, writes each drafted player's PPR points and marks the loser eliminated.
// Points you typed in by hand on the site are never overwritten.
import admin from 'firebase-admin';

const SEASON = process.env.SEASON || '2026';
const LOCK_MINUTES = 15;
const ESPN_WEEK = { 1: 1, 2: 2, 3: 3, 4: 5 }; // ESPN postseason weeks: 4 is the Pro Bowl, 5 the Super Bowl
const ESPN_FIX = { WSH: 'WAS' };

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const now = Date.now();
const round2 = x => Math.round(x * 100) / 100;
// The stat lines the site uses for badges (Ground Game, Air Raid, Gunslinger, Paydirt) and badge details
const STATS = [['pyd', 'pass_yd'], ['ptd', 'pass_td'], ['int', 'pass_int'], ['ryd', 'rush_yd'], ['rtd', 'rush_td'], ['rec', 'rec'], ['cyd', 'rec_yd'], ['ctd', 'rec_td']];
const statLine = st => { const o = {}; if (!st) return o; for (const [a, b] of STATS) if (st[b]) o[a] = Math.round(st[b] * 10) / 10; return o; };

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'wgmr-robot' } });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.json();
}

async function games(r) {
  for (const url of [
    `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${SEASON}&seasontype=3&week=${ESPN_WEEK[r]}`,
    `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=3&week=${ESPN_WEEK[r]}`,
  ]) {
    try {
      const d = await getJSON(url);
      if (String(d.season?.year) !== SEASON) continue;
      const evs = (d.events || []).map(e => {
        const c = e.competitions[0];
        const teams = c.competitors.map(x => ESPN_FIX[x.team.abbreviation] || x.team.abbreviation);
        const loser = c.competitors.find(x => x.winner === false && c.status.type.state === 'post');
        return {
          t: Date.parse(e.date), state: c.status.type.state, teams,
          loser: loser ? (ESPN_FIX[loser.team.abbreviation] || loser.team.abbreviation) : null,
        };
      }).filter(e => e.teams.every(t => t !== 'TBD'));
      if (evs.length) return evs;
    } catch (e) { console.log('ESPN:', e.message); }
  }
  return [];
}

// Sleeper data as { player_id: stats }
async function sleeper(kind, r) {
  const urls = kind === 'proj'
    ? [`https://api.sleeper.com/projections/nfl/${SEASON}/${r}?season_type=post&position[]=QB&position[]=RB&position[]=WR&position[]=TE&position[]=K&position[]=DEF`,
       `https://api.sleeper.app/v1/projections/nfl/post/${SEASON}/${r}`]
    : [`https://api.sleeper.app/v1/stats/nfl/post/${SEASON}/${r}`,
       `https://api.sleeper.com/stats/nfl/${SEASON}/${r}?season_type=post`];
  for (const url of urls) {
    try {
      let d = await getJSON(url);
      if (Array.isArray(d)) { const o = {}; d.forEach(x => { if (x?.player_id) o[x.player_id] = x.stats || {}; }); d = o; }
      if (d && Object.values(d).some(x => x && x.pts_ppr != null)) return d;
    } catch (e) { console.log('Sleeper:', e.message); }
  }
  return null;
}

const lgRef = db.doc(`playoffs/${SEASON}`);
const lg = (await lgRef.get()).data();
if (!lg) { console.log('No league set up yet.'); process.exit(0); }
const picks = (await db.collection(`playoffs/${SEASON}/picks`).get()).docs.map(d => ({ id: d.id, ...d.data() }));
const pts = Object.fromEntries((await db.collection(`playoffs/${SEASON}/points`).get()).docs.map(d => [d.id, d.data()]));
const out = { ...(lg.out || {}) };
let outChanged = false;

for (const r of [1, 2, 3, 4]) {
  const evs = await games(r);
  if (!evs.length) continue;
  // Skip rounds that ended more than 3 days ago
  if (evs.every(e => e.state === 'post' && now - e.t > 3 * 864e5)) continue;

  // --- projections ---
  const rdRef = db.doc(`playoffs/${SEASON}/rounds/r${r}`);
  const rd = (await rdRef.get()).data() || {};
  rd.proj = rd.proj || {}; rd.locked = rd.locked || {}; rd.kick = rd.kick || {};
  const open = new Set();
  for (const e of evs) for (const t of e.teams) {
    rd.kick[t] = e.t;
    if (now >= e.t - LOCK_MINUTES * 60e3 || e.state !== 'pre') rd.locked[t] = true; else open.add(t);
  }
  if (open.size) {
    const pj = await sleeper('proj', r);
    if (pj) for (const p of picks) {
      if (!open.has(p.team) || !p.sid) continue;
      const v = pj[p.sid]?.pts_ppr;
      if (v != null) rd.proj[p.id] = round2(v);
    }
    console.log(`Round ${r}: projections ${pj ? 'updated' : 'not posted by Sleeper yet'} for ${[...open].join(', ')}`);
  }
  rd.updated = now;
  await rdRef.set(rd);

  // --- final games: points + eliminations ---
  const finals = evs.filter(e => e.state === 'post');
  if (!finals.length) continue;
  for (const e of finals) if (e.loser && !out[e.loser]) { out[e.loser] = r; outChanged = true; }
  const st = await sleeper('stats', r);
  if (!st) { console.log(`Round ${r}: Sleeper stats not ready yet`); continue; }
  const finalTeams = new Set(finals.flatMap(e => e.teams));
  const batch = db.batch(); let n = 0;
  for (const p of picks) {
    if (!finalTeams.has(p.team) || !p.sid) continue;
    const cur = pts[p.id] || {};
    const line = statLine(st[p.sid]);
    if (cur['m' + r]) { // points typed in by hand: leave them alone, but still save the stat line
      if (!cur['s' + r] && Object.keys(line).length) { batch.set(db.doc(`playoffs/${SEASON}/points/${p.id}`), { ...cur, ['s' + r]: line }); n++; }
      continue;
    }
    const v = round2(st[p.sid]?.pts_ppr ?? 0);
    if (cur['r' + r] === v && cur['s' + r]) continue;
    batch.set(db.doc(`playoffs/${SEASON}/points/${p.id}`), { ...cur, ['r' + r]: v, ['s' + r]: line });
    n++;
  }
  if (n) await batch.commit();
  console.log(`Round ${r}: wrote points for ${n} players`);
}

if (outChanged) { await lgRef.update({ out }); console.log('Eliminations:', out); }
console.log('Done.');
