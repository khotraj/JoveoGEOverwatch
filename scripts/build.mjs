// every data/weeks/*/facts.json (+ week picker list, + prompt-log) -> dist/index.html
import fs from 'node:fs';
import path from 'node:path';
import { prevWeek, isoWeekId, weekWindow } from '../lib/week.mjs';
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const W = path.join(ROOT, 'data', 'weeks');
const weeks = fs.readdirSync(W).filter(d => fs.existsSync(path.join(W, d, 'facts.json'))).sort();
const week = process.argv[2] || weeks.at(-1);
if (!week) { console.error('No scored weeks in data/weeks'); process.exit(1); }
const read = w => { const f = path.join(W, w, 'facts.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const safe = v => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); // never close <script>
// every scored week goes in the page; the week picker chooses one (an empty week is no baseline for WoW)
const all = Object.fromEntries(weeks.map(w => [w, read(w)]).filter(([, f]) => f && f.prompts.all > 0));
if (!all[week]) { console.error(`${week} has no scored prompts`); process.exit(1); }
// picker list: first week with any data (raw pull or facts) -> current ISO week, newest first; unscored weeks are shown disabled
const RAW = path.join(ROOT, 'data', 'raw');
const seen = [...weeks, ...(fs.existsSync(RAW) ? fs.readdirSync(RAW).filter(d => /^\d{4}-W\d{2}$/.test(d)) : [])].sort();
const list = [];
for (let w = isoWeekId(new Date()); w >= seen[0]; w = prevWeek(w)) {
  const { monday, sunday } = weekWindow(w);
  list.push({ week: w, monday, sunday, prev: prevWeek(w), scored: !!all[w] });
}
// prompt ledger: what was added when (chart annotations + Pending list)
const LOGF = path.join(ROOT, 'data', 'prompt-log.json');
const log = (fs.existsSync(LOGF) ? JSON.parse(fs.readFileSync(LOGF, 'utf8')) : []).map(e => ({
  id: e.id, at: e.at, date: e.date, week: e.week, by: e.by, status: e.status, step: e.step,
  added: e.added ?? null, prompts: e.prompts || (e.lines || []).map(text => ({ text, status: 'queued' })), rejected: e.rejected || [],
}));
const lib = fs.readFileSync(path.join(ROOT, 'lib', 'promptStatus.mjs'), 'utf8').replace(/^export /gm, '');

const tpl = fs.readFileSync(path.join(ROOT, 'web', 'template.html'), 'utf8');
const html = tpl.replace('/*WEEKS*/{}', () => safe(all)).replace('/*WLIST*/[]', () => safe(list))
  .replaceAll("/*DEFAULT*/''", () => safe(week)).replace('/*LOG*/[]', () => safe(log)).replace('/*LIB*/', () => lib);
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'dist', 'index.html'), html);
console.log(`dist/index.html <- default ${week} (${Object.keys(all).length} scored week(s), picker ${list.length}, ${log.length} prompt-log entries)`);
