// data/weeks/<latest>/facts.json (+ previous week, + every week's headline cells, + prompt-log) -> dist/index.html
import fs from 'node:fs';
import path from 'node:path';
import { prevWeek } from '../lib/week.mjs';
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const W = path.join(ROOT, 'data', 'weeks');
const weeks = fs.readdirSync(W).filter(d => fs.existsSync(path.join(W, d, 'facts.json'))).sort();
const week = process.argv[2] || weeks.at(-1);
if (!week) { console.error('No scored weeks in data/weeks'); process.exit(1); }
const read = w => { const f = path.join(W, w, 'facts.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const safe = v => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); // never close <script>
const load = w => { const f = read(w); return f && f.prompts.all > 0 ? safe(f) : 'null'; }; // an empty week is no baseline for WoW

// trend: one point per scored week up to the shown week; only the per-engine cells are needed
const hist = weeks.filter(w => w <= week).map(read).filter(f => f && f.prompts.all > 0).map(f => ({
  week: f.week, monday: f.monday, sunday: f.sunday, prompts: f.prompts,
  segments: Object.fromEntries(Object.entries(f.segments).map(([s, v]) => [s, { engines: v.engines }])),
}));
// prompt ledger: what was added when (chart annotations + Pending list)
const LOGF = path.join(ROOT, 'data', 'prompt-log.json');
const log = (fs.existsSync(LOGF) ? JSON.parse(fs.readFileSync(LOGF, 'utf8')) : []).map(e => ({
  id: e.id, at: e.at, date: e.date, week: e.week, by: e.by, status: e.status, step: e.step,
  added: e.added ?? null, prompts: e.prompts || (e.lines || []).map(text => ({ text, status: 'queued' })), rejected: e.rejected || [],
}));
const lib = fs.readFileSync(path.join(ROOT, 'lib', 'promptStatus.mjs'), 'utf8').replace(/^export /gm, '');

const tpl = fs.readFileSync(path.join(ROOT, 'web', 'template.html'), 'utf8');
const html = tpl.replace('/*DATA*/null', () => load(week)).replace('/*PREV*/null', () => load(prevWeek(week)))
  .replace('/*HIST*/[]', () => safe(hist)).replace('/*LOG*/[]', () => safe(log)).replace('/*LIB*/', () => lib);
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'dist', 'index.html'), html);
console.log(`dist/index.html <- ${week} (${hist.length} week(s) in trend, ${log.length} prompt-log entries)`);
