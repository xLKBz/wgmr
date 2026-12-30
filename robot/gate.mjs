// Quick check before the robot does any real work: is there a playoff game (or a regular-season game, for a test round) worth updating?
// Runs with no installs. Says go=true if a game is on, kicks off within 3 hours
// (projections still update until 15 minutes before kickoff), or kicked off in the last
// 6 hours (so final points and recaps get written). Manual runs always go.
import { appendFileSync } from 'node:fs';
const out = v => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `go=${v}\n`); console.log('go=' + v); };
if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') { out(true); process.exit(0); }
try {
  const r = await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard', { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', accept: 'application/json' } });
  const d = await r.json();
  const now = Date.now(), H = 3600e3;
  const go = (d.season?.type === 3 || d.season?.type === 2) && (d.events || []).some(e => {
    const st = e.status?.type?.state, t = Date.parse(e.date);
    return st === 'in' || (st === 'pre' && t - now < 3 * H) || (st === 'post' && now - t < 6 * H);
  });
  out(go);
} catch (e) { console.log('ESPN check failed, running anyway:', e.message); out(true); }
