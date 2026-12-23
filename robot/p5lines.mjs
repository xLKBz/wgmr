// WGMR robot, Pick 5 part: runs once a day in the season.
// 1. Locks spreads: for every game that hasn't started and has a DraftKings line on ESPN, it saves
//    the line the first time it sees one. A saved line is never changed, so everyone plays the same numbers.
//    Lines are saved in p5lines/<season>-w<week> as the home team's spread (home -3.5 is saved as -3.5).
// 2. Saves each game's kickoff time. The database rules use it to lock every pick at its kickoff.
// 3. Once a week is over, saves its final results (p5res) for the season standings.
import { db, SEASON, getJSON, status, log } from './common.mjs';

function homeLine(c) {
  const o = c.odds?.[0]; if (!o) return null;
  const h = c.competitors.find(x => x.homeAway === 'home').team.abbreviation, a = c.competitors.find(x => x.homeAway === 'away').team.abbreviation;
  const d = String(o.details || '').trim(), m = d.match(/^([A-Z]{2,3})\s+(-?\d+(?:\.\d+)?)$/);
  if (/^(EVEN|PK|PICK)/i.test(d)) return 0;
  if (m) return m[1] === h ? +m[2] : m[1] === a ? -m[2] : null;
  return typeof o.spread === 'number' ? o.spread : null;
}
const board = async w => (await getJSON(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=${w}&dates=${SEASON}`)).events || [];

// A week's final results: same scoring as the site (cover 1, push 0; tiebreaker = closest total in the last game)
async function results(w, evs) {
  const key = `${SEASON}-w${w}`, L = (await db.doc(`p5lines/${key}`).get()).data();
  if (!L) return null;
  const G = Object.fromEntries(evs.map(e => { const c = e.competitions[0], h = c.competitors.find(x => x.homeAway === 'home'), a = c.competitors.find(x => x.homeAway === 'away');
    return [e.id, { h: h.team.abbreviation, a: a.team.abbreviation, hs: +h.score || 0, as: +a.score || 0 }]; }));
  const T = {};
  for (const id of Object.keys(G)) {
    const s = await db.collection(`p5g/${key}/${id}`).get();
    for (const d of s.docs) { const p = d.data(), t = T[d.id] || (T[d.id] = { name: p.name, picks: [], pts: 0 }); t.picks.push({ g: id, t: p.t, at: p.at || 0 }); }
  }
  for (const d of (await db.collection(`p5g/${key}/tb`).get()).docs) { const t = T[d.id] || (T[d.id] = { name: d.data().name, picks: [], pts: 0 }); t.tb = d.data().tb; }
  const tbG = G[L.tb], tot = tbG ? tbG.hs + tbG.as : null;
  for (const t of Object.values(T)) {
    t.picks = t.picks.sort((a, b) => a.at - b.at).slice(0, 5); // never more than 5 count
    for (const p of t.picks) { const x = G[p.g], ln = L.lines?.[p.g]; if (!x || ln == null) continue; const m = p.t === x.h ? x.hs + ln - x.as : x.as - ln - x.hs; if (m > 0) t.pts++; }
    t.miss = tot != null && t.tb != null ? Math.abs(t.tb - tot) : null;
  }
  const L2 = Object.values(T).filter(t => t.picks.length);
  if (L2.length) { const mx = Math.max(...L2.map(t => t.pts)), top = L2.filter(t => t.pts === mx), mm = Math.min(...top.map(t => t.miss ?? 999)); (top.length > 1 ? top.filter(t => (t.miss ?? 999) === mm) : top).forEach(t => t.won = 1); }
  const scores = Object.fromEntries(Object.entries(T).filter(([, t]) => t.picks.length).map(([uid, t]) => [uid, { name: t.name, pts: t.pts, miss: t.miss, won: t.won || 0 }]));
  await db.doc(`p5res/${key}`).set({ season: SEASON, week: w, scores, tot, at: Date.now() });
  const win = Object.values(scores).filter(s => s.won).map(s => s.name);
  if (win.length) await log('pick5', `Week ${w} final: ${win.join(' and ')} won with ${scores[Object.keys(scores).find(u => scores[u].won)].pts} cover(s).`);
  return scores;
}

try {
  const cur = await getJSON('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard');
  const notes = [];
  if (cur.season?.type === 2 || cur.season?.type === 3) {
    const wk = cur.season?.type === 3 ? 19 : (cur.week?.number || 1);
    const allFinal = (cur.events || []).length && cur.events.every(e => e.status?.type?.state === 'post');
    // Lock lines and kickoff times for this week and next
    for (const w of (allFinal ? [wk + 1] : [wk, wk + 1]).filter(w => w <= 18)) {
      const evs = (await board(w)).sort((x, y) => Date.parse(x.date) - Date.parse(y.date));
      if (!evs.length) continue;
      const ref = db.doc(`p5lines/${SEASON}-w${w}`), snap = await ref.get(), have = snap.exists ? snap.data() : null;
      const lines = { ...(have?.lines || {}) }, starts = { ...(have?.starts || {}) };
      let added = 0, moved = 0;
      for (const e of evs) {
        const t = Date.parse(e.date), pre = e.status?.type?.state === 'pre' && t > Date.now();
        if (starts[e.id] == null || (pre && starts[e.id] !== t)) { if (starts[e.id] != null) moved++; starts[e.id] = t; }
        if (lines[e.id] != null || !pre) continue;
        const ln = homeLine(e.competitions[0]); if (ln == null) continue;
        lines[e.id] = ln; added++;
      }
      if (have) await ref.update({ lines, starts });
      else await ref.set({ season: SEASON, week: w, lines, starts, tb: evs[evs.length - 1].id, at: Date.now(), by: 'robot' });
      if (added) await log('pick5', `Locked ${added} Week ${w} line${added > 1 ? 's' : ''} from DraftKings (${Object.keys(lines).length} of ${evs.length} games locked).`);
      notes.push(`W${w}: +${added} lines${moved ? `, ${moved} kickoff time change(s)` : ''}`);
      console.log(`Week ${w}: locked ${added} new line(s), ${Object.keys(lines).length} total; kickoff times saved.`);
    }
    // Final results for any finished week that doesn't have them yet
    for (let w = 1; w <= Math.min(18, allFinal ? wk : wk - 1); w++) {
      if ((await db.doc(`p5res/${SEASON}-w${w}`).get()).exists) continue;
      if (!(await db.doc(`p5lines/${SEASON}-w${w}`).get()).exists) continue;
      const evs = await board(w);
      if (!evs.length || !evs.every(e => e.status?.type?.state === 'post')) continue;
      const s = await results(w, evs);
      notes.push(`W${w} results saved`); console.log(`Week ${w}: results saved for ${Object.keys(s || {}).length} players.`);
    }
  } else console.log('Not the NFL season, nothing to do.');
  await status('pick5', true, notes.join(' · ') || 'Nothing new today');
} catch (e) {
  console.error(e);
  await status('pick5', false, e.message);
  process.exit(1);
}
