// Records how a robot job went, for the Safety tab: node robot/status.mjs <job> ok|fail [note]
import { status } from './common.mjs';
const [job, res, ...note] = process.argv.slice(2);
await status(job, res === 'ok', note.join(' ') || (res === 'ok' ? '' : 'The run failed. Tap to see what went wrong.'));
console.log(`status ${job}: ${res}`);
