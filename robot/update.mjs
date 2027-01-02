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
let TW = 0, TWS = []; // test rounds: the commish can score regular-season weeks as round 1 and round 2 (playoffs doc: test.wk, test.wks)

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const now = Date.now();
const round2 = x => Math.round(x * 100) / 100;
// The stat lines the site uses for badges (Ground Game, Air Raid, Gunslinger, Paydirt) and badge details
// every stat the scoring uses, saved with the same short codes the site reads (keep in step with STX in index.html)
const STATS = [['cmp','pass_cmp'],['att','pass_att'],['pyd','pass_yd'],['ptd','pass_td'],['int','pass_int'],['pitd','pass_int_td'],['p2','pass_2pt'],['ryd','rush_yd'],['rtd','rush_td'],['r2','rush_2pt'],['rec','rec'],['cyd','rec_yd'],['ctd','rec_td'],['c2','rec_2pt'],['fl','fum_lost'],['frtd','fum_rec_td'],['rttd','st_td'],['pstfr','st_fum_rec'],['pstff','st_ff'],['b300','bonus_pass_yd_300'],['b100r','bonus_rush_yd_100'],['b100c','bonus_rec_yd_100'],['b200c','bonus_rec_yd_200'],['bte','bonus_rec_te'],['xp','xpm'],['xpx','xpmiss'],['fgm','fgm'],['fgl','fgm_lng'],['f40','fgm_40_49'],['f50','fgm_50_59'],['f60','fgm_60p'],['fgx','fgmiss'],['sk','sack'],['dint','int'],['frec','fum_rec'],['ff','ff'],['saf','safe'],['blk','blk_kick'],['dtd','def_td'],['sttd','def_st_td'],['stfr','def_st_fum_rec'],['stff','def_st_ff']];
const statLine = st => { const o = {}; if (!st) return o; for (const [a, b] of STATS) if (st[b]) o[a] = Math.round(st[b] * 10) / 10; if (st.pts_allow != null) o.pa = st.pts_allow; return o; };

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', accept: 'application/json' } });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.json();
}

async function games(r) {
  const st_ = TW ? 2 : 3, wk = TW || ESPN_WEEK[r];
  for (const url of [
    `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${SEASON}&seasontype=${st_}&week=${wk}`,
    `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=${st_}&week=${wk}`,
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
  const urls = TW ? (kind === 'proj'
    ? [`https://api.sleeper.com/projections/nfl/${SEASON}/${TW}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE&position[]=K&position[]=DEF`,
       `https://api.sleeper.app/v1/projections/nfl/regular/${SEASON}/${TW}`]
    : [`https://api.sleeper.app/v1/stats/nfl/regular/${SEASON}/${TW}`,
       `https://api.sleeper.com/stats/nfl/${SEASON}/${TW}?season_type=regular`])
    : kind === 'proj'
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

// Every league is the same: its Playoff Challenge lives at playoffs/<league id> (season field = this season).
let lg, SCV, picks, pts, out, outChanged, score;
async function runLeague(GK) {
  const lgRef = db.doc(`playoffs/${GK}`);
  lg = (await lgRef.get()).data();
  if (!lg) { console.log(`${GK}: no league set up yet.`); return; }
  TWS = (Array.isArray(lg.test?.wks) && lg.test.wks.length ? lg.test.wks : (lg.test?.wk ? [lg.test.wk] : [])).map(Number).filter(Boolean);
  TW = TWS[0] || 0;
  if (TWS.length) console.log(`Test round: scoring regular-season week(s) ${TWS.join(', ')} as round(s) ${TWS.map((_, i) => i + 1).join(', ')}`);
  // League scoring: points are worked out from Sleeper's raw stats. With no custom scoring saved, Sleeper's PPR total is used.
  SCV = lg.scoring?.v || null;
  score = st => { if (!st) return null; if (!SCV) return st.pts_ppr != null ? round2(st.pts_ppr) : null; let a = 0; for (const k in SCV) if (st[k]) a += st[k] * SCV[k]; return round2(a); };
  picks = (await db.collection(`playoffs/${GK}/picks`).get()).docs.map(d => ({ id: d.id, ...d.data() }));
  pts = Object.fromEntries((await db.collection(`playoffs/${GK}/points`).get()).docs.map(d => [d.id, d.data()]));
  out = { ...(lg.out || {}) };
  outChanged = false;

  for (const r of TWS.length ? TWS.map((_, i) => i + 1) : [1, 2, 3, 4]) {
    TW = TWS[r - 1] || 0;
    const evs = await games(r);
    if (!evs.length) continue;
    // Skip rounds that ended more than 3 days ago
    if (evs.every(e => e.state === 'post' && now - e.t > 3 * 864e5)) continue;

    // --- projections ---
    const rdRef = db.doc(`playoffs/${GK}/rounds/r${r}`);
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
        const v = pj[p.sid]?.pts_ppr != null ? score(pj[p.sid]) : null;
        if (v != null) rd.proj[p.id] = v;
      }
      console.log(`Round ${r}: projections ${pj ? 'updated' : 'not posted by Sleeper yet'} for ${[...open].join(', ')}`);
    }
    rd.updated = now;
    await rdRef.set(rd);

    // --- final games: points + eliminations ---
    const finals = evs.filter(e => e.state === 'post');
    if (!finals.length) continue;
    if (!TW) for (const e of finals) if (e.loser && !out[e.loser]) { out[e.loser] = r; outChanged = true; }
    const st = await sleeper('stats', r);
    if (!st) { console.log(`Round ${r}: Sleeper stats not ready yet`); continue; }
    const finalTeams = new Set(finals.flatMap(e => e.teams));
    const batch = db.batch(); let n = 0;
    for (const p of picks) {
      if (!finalTeams.has(p.team) || !p.sid) continue;
      const cur = pts[p.id] || {};
      const line = statLine(st[p.sid]);
      if (cur['m' + r]) { // points typed in by hand: leave them alone, but still save the stat line
        if (!cur['s' + r] && Object.keys(line).length) { batch.set(db.doc(`playoffs/${GK}/points/${p.id}`), { ...cur, ['s' + r]: line }); n++; }
        continue;
      }
      const v = score(st[p.sid]) ?? 0;
      if (cur['r' + r] === v && cur['s' + r]) continue;
      batch.set(db.doc(`playoffs/${GK}/points/${p.id}`), { ...cur, ['r' + r]: v, ['s' + r]: line });
      n++;
    }
    if (n) await batch.commit();
    console.log(`Round ${r}: wrote points for ${n} players`);
  }

  if (outChanged) { await lgRef.update({ out }); console.log('Eliminations:', out); }
}
const leagues = (await db.collection('playoffs').get()).docs.filter(d => d.id !== SEASON && d.data().season === SEASON).map(d => d.id);

// --- AI recap: once a round's games are all final, write a newsletter draft for the commish ---
const RN = [TW ? `Week ${TW} test` : 'Wild Card', 'Divisional', 'Conference', 'Super Bowl'];
let GK0 = '';
async function writeRecap(r) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { console.log('Recap: no ANTHROPIC_API_KEY secret, skipping'); return; }
  const P = Object.fromEntries((await db.collection(`playoffs/${GK0}/points`).get()).docs.map(d => [d.id, d.data()]));
  const rd = (await db.doc(`playoffs/${GK0}/rounds/r${r}`).get()).data() || {};
  const raw = (p, k) => +((P[p.id] || {})['r' + k]) || 0;
  const mgrs = lg.order || lg.managers || [];
  const tot = (m, upTo) => picks.filter(p => p.m === m).reduce((s, p) => { for (let k = 1; k <= upTo; k++) s += raw(p, k) * k; return s; }, 0);
  const round = m => picks.filter(p => p.m === m).reduce((s, p) => s + raw(p, r) * r, 0);
  const rank = upTo => [...mgrs].sort((a, b) => tot(b, upTo) - tot(a, upTo));
  const now_ = rank(r), before = r > 1 ? rank(r - 1) : null;
  const scored = picks.filter(p => (P[p.id] || {})['r' + r] != null);
  const top = [...scored].sort((a, b) => raw(b, r) - raw(a, r)).slice(0, 5).map(p => ({ player: p.player, team: p.team, pos: p.pos, manager: p.m, points: round2(raw(p, r)), projected: rd.proj?.[p.id] ?? null, stats: (P[p.id] || {})['s' + r] || {} }));
  const vs = scored.filter(p => rd.proj?.[p.id] != null).map(p => ({ player: p.player, team: p.team, manager: p.m, points: round2(raw(p, r)), projected: rd.proj[p.id], diff: round2(raw(p, r) - rd.proj[p.id]) }));
  const beat = [...vs].sort((a, b) => b.diff - a.diff).slice(0, 2), bust = [...vs].filter(x => x.projected >= 8).sort((a, b) => a.diff - b.diff).slice(0, 2);
  const beef = (await db.collection(`leagues/${GK0}/beef`).where('season', '==', SEASON).where('r', '==', r).get()).docs.map(d => d.data())
    .map(b => ({ from: b.from, to: b.to, accepted: b.status === 'on', fromPts: round2(round(b.from)), toPts: round2(round(b.to)) }));
  const facts = {
    league: `${lg.name || 'Playoff Challenge'} (a friends league: one player from every playoff team, ${lg.scoring?.name || 'PPR'} scoring, round multipliers 1x/2x/3x/4x)`,
    round: RN[r - 1], multiplier: r,
    standings: now_.map((m, i) => ({ rank: i + 1, manager: m, total: round2(tot(m, r)), thisRound: round2(round(m)), rankBefore: before ? before.indexOf(m) + 1 : null })),
    topPlayers: top, beatProjection: beat, missedProjection: bust,
    eliminatedTeams: Object.entries(out).filter(([, v]) => v === r).map(([t]) => t),
    beef,
  };
  const prompt = `You write the ${lg.name || 'league'} newsletter, a fun sports-column recap for a group of friends in a fantasy playoff league. Write the ${RN[r - 1]} round recap from these facts (JSON):\n\n${JSON.stringify(facts)}\n\nRules:\n- 170 to 260 words, 3 to 5 short paragraphs, plain text (no markdown, no bullet points, no emojis).\n- Sound like a sharp, funny sports columnist. Light trash talk is good; nothing mean-spirited, no profanity.\n- Lead with the biggest story (who won the round, a big move in the standings, a player who went off).\n- Mention who beat or missed their projection, and any showdown results (the league's one-on-one call-outs; a showdown that was not accepted means the other guy ducked it).\n- Use only the facts given. Never invent stats, quotes, injuries or events.\n- Points shown are already multiplied for the round.\nReply with only JSON: {"title": "short punchy headline", "body": "paragraphs separated by a blank line"}`;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: process.env.RECAP_MODEL || 'claude-sonnet-5-5', max_tokens: 1200, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!res.ok) { console.log('Recap: API error', res.status, (await res.text()).slice(0, 300)); return; }
  const txt = (await res.json()).content?.map(c => c.text || '').join('') || '';
  let out_;
  try { out_ = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)); } catch { console.log('Recap: could not read reply'); return; }
  if (!out_.title || !out_.body) { console.log('Recap: empty reply'); return; }
  await db.doc(`leagues/${GK0}/drafts/${SEASON}-r${r}`).set({ title: String(out_.title).slice(0, 140), body: String(out_.body).slice(0, 6000), at: Date.now(), r, season: SEASON, by: 'robot' });
  await db.doc(`playoffs/${GK0}/rounds/r${r}`).set({ recap: Date.now() }, { merge: true });
  console.log(`Recap: ${RN[r - 1]} draft written`);
}
async function recapLeague(GK) {
 GK0 = GK;
 for (const r of [1, 2, 3, 4]) {
  const rd = (await db.doc(`playoffs/${GK0}/rounds/r${r}`).get()).data();
  if (!rd || rd.recap || !rd.kick || !Object.keys(rd.kick).length) continue;
  const evs = await games(r);
  if (!evs.length || !evs.every(e => e.state === 'post')) continue;
  const last = Math.max(...evs.map(e => e.t));
  if (now - last < 4 * 36e5) continue; // give the stats a few hours to settle after the last kickoff
  try { await writeRecap(r); } catch (e) { console.log('Recap failed:', e.message); }
 }
}
for (const id of leagues) {
  try { await runLeague(id); if (lg?.recap === true && !TWS.length) await recapLeague(id); } catch (e) { console.log(`${id}: failed`, e.message); }
}
console.log('Done.');
