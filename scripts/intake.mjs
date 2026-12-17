// Prompt intake worker (docs/09-prompt-intake.md). Spends rank credits: creates terms in all 6 projects and runs them now.
// Usage:
//   node --env-file=<.env> scripts/intake.mjs --text "<one prompt per line>" [--by "Name"] [--source cli]   enqueue + process
//   node --env-file=<.env> scripts/intake.mjs --drain                                                         process every queued job
//   add --no-refresh to skip the pull -> score -> build of the current week afterwards.
// Queue: data/queue/<id>.json (one file per request). Ledger: data/prompt-log.json (committed; feeds chart annotations).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { BRANDS, ENGINES } from '../config/brands.mjs';
import { client, projectIds } from '../lib/rankscale.mjs';
import { parsePaste, classify, plan, batches, termDefaults } from '../lib/intake.mjs';
import { isoWeekId } from '../lib/week.mjs';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const QDIR = path.join(ROOT, 'data', 'queue');
const LOG = path.join(ROOT, 'data', 'prompt-log.json');
const LOCK = path.join(QDIR, '.lock');

export const readLog = () => (fs.existsSync(LOG) ? JSON.parse(fs.readFileSync(LOG, 'utf8')) : []);
function saveEntry(entry) {
  const log = readLog();
  const i = log.findIndex(x => x.id === entry.id);
  if (i >= 0) log[i] = entry; else log.push(entry);
  fs.writeFileSync(LOG, JSON.stringify(log, null, 1) + '\n');
}
const localDate = d => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in the machine's timezone (IST here)

/** Put a request on the queue and give it a ledger entry with status "queued". */
export function enqueue(raw, by = '', source = 'cli') {
  fs.mkdirSync(QDIR, { recursive: true });
  const now = new Date();
  const id = now.toISOString().replace(/[:.]/g, '-');
  const lines = parsePaste(raw);
  if (!lines.length) throw new Error('No prompts in the pasted text.');
  const job = { id, at: now.toISOString(), date: localDate(now), week: isoWeekId(now), by: String(by).slice(0, 60), source, lines };
  fs.writeFileSync(path.join(QDIR, `${id}.json`), JSON.stringify(job, null, 1));
  saveEntry({ ...job, status: 'queued', step: 'Waiting for the worker (needs the operator machine on)' });
  return job;
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

async function processJob(job, { refresh }) {
  const entry = { ...job, status: 'creating', step: 'Checking what each project already tracks' };
  saveEntry(entry);
  const rs = client();
  const ids = projectIds();
  const { ok, rejected } = classify(job.lines);
  const existing = {};
  for (const b of BRANDS) existing[b.key] = (await rs.terms(ids[b.key])).filter(t => ENGINES.includes((t.aiSearchEngines || [])[0]));
  const p = plan(ok, existing);
  entry.prompts = p.prompts.map(x => ({ text: x.text, seg: x.seg, key: x.key, status: x.status, missing: x.missing, unrun: x.unrun }));
  entry.rejected = rejected;
  entry.added = entry.prompts.filter(x => x.status !== 'tracked').length; // new, partial or resumed
  entry.writes = p.writes;
  const before = await rs.credits();
  entry.credits = { before: before.rankCredits };
  entry.step = `Creating ${p.writes} terms (${entry.added} prompts × 6 projects × 4 engines, minus any already tracked)`;
  saveEntry(entry);

  // 1. create (active, weekly, websearch, us, 4 engines) in batches of <=100 expanded terms
  const created = {};
  for (const b of BRANDS) {
    created[b.key] = [];
    for (const rows of batches(p.rows[b.key])) {
      const d = await rs.call('POST', '/v1/metrics/search-terms', { searchTerms: rows.map(r => ({ brandRef: ids[b.key], term: r.term, aiSearchEngines: r.aiSearchEngines, ...termDefaults })) });
      const got = d.searchTerms || (d.id ? [d] : []);
      created[b.key].push(...got.map(t => t.id));
    }
  }
  entry.projects = Object.fromEntries(BRANDS.map(b => [b.key, { created: created[b.key].length }]));
  entry.status = 'running';
  const all = BRANDS.flatMap(b => [...created[b.key], ...p.rerun[b.key]].map(id => ({ b: b.key, id })));
  entry.step = `Running ${all.length} new terms now (AI engines answer live; this can take several minutes)`;
  saveEntry(entry);

  // 2. run each new term now (spends rank credits; user decision 2026-12-17: run immediately)
  let done = 0;
  const res = await pool(all, 6, async ({ b, id }) => {
    try {
      const d = await rs.call('POST', `/v1/metrics/search-terms/${id}/run`, {}, { timeoutMs: 10 * 60000 });
      // the envelope says success even when the term failed: check the run result itself
      if (d && (d.success === false || d.failureCount > 0 || d.status === 'failed')) return { b, ok: false, error: `run failed: ${JSON.stringify(d.failures || d.errors || d.failureCount || d.status || 'unknown').slice(0, 140)}` };
      return { b, ok: true, queued: !!d?.run_id };
    } catch (e) { return { b, ok: false, error: e.message.slice(0, 160) }; }
    finally { done++; if (done % 6 === 0) { entry.step = `Running new terms: ${done}/${all.length} answered`; saveEntry(entry); } }
  });
  for (const b of BRANDS) {
    const r = res.filter(x => x.b === b.key);
    Object.assign(entry.projects[b.key], { ran: r.filter(x => x.ok).length, failed: r.filter(x => !x.ok).length });
  }
  entry.runErrors = [...new Set(res.filter(x => !x.ok).map(x => x.error))].slice(0, 5);
  const after = await rs.credits();
  entry.credits.after = after.rankCredits;

  // 3. refresh the current week so the new answers show up
  if (refresh && all.length) {
    entry.status = 'refreshing';
    entry.step = 'Pulling this week\'s answers and rebuilding the page';
    saveEntry(entry);
    const wk = isoWeekId(new Date());
    for (const s of ['pull', 'score', 'build']) execFileSync(process.execPath, [path.join(ROOT, 'scripts', `${s}.mjs`), wk], { stdio: 'inherit', env: process.env, cwd: ROOT });
    entry.refreshedWeek = wk;
  }
  entry.status = entry.runErrors.length ? 'done_with_errors' : 'done';
  const nCreated = BRANDS.reduce((t, b) => t + created[b.key].length, 0), nRerun = all.length - nCreated;
  entry.step = `${entry.added} prompts added · ${nCreated} terms created${nRerun ? ` · ${nRerun} unanswered terms re-run` : ''} · ${res.filter(x => x.ok).length}/${all.length} ran now · credits ${entry.credits.before} → ${entry.credits.after}`;
  entry.finished_at = new Date().toISOString();
  saveEntry(entry);
  return entry;
}

/** Process every queued job, oldest first. One worker at a time (lock file). */
export async function drain({ refresh = true } = {}) {
  fs.mkdirSync(QDIR, { recursive: true });
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); }
  catch {
    const pid = Number(fs.readFileSync(LOCK, 'utf8'));
    let alive = false;
    if (Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 0); alive = true; } catch {} }
    if (alive) { console.log(`worker already running (pid ${pid})`); return 'busy'; }
    fs.writeFileSync(LOCK, String(process.pid)); // stale or empty lock
  }
  try {
    for (;;) {
      const next = fs.readdirSync(QDIR).filter(f => f.endsWith('.json')).sort()[0];
      if (!next) break;
      let job;
      try { job = JSON.parse(fs.readFileSync(path.join(QDIR, next), 'utf8')); }
      catch { fs.renameSync(path.join(QDIR, next), path.join(QDIR, next + '.bad')); console.error(`${next}: unreadable, moved aside`); continue; }
      try {
        const e = await processJob(job, { refresh });
        console.log(`${job.id}: ${e.step}`);
      } catch (err) {
        const e = readLog().find(x => x.id === job.id) || job;
        saveEntry({ ...e, status: 'failed', step: 'Failed: ' + err.message.slice(0, 300), finished_at: new Date().toISOString() });
        console.error(`${job.id}: failed: ${err.message}`);
      }
      fs.unlinkSync(path.join(QDIR, next));
    }
  } finally { fs.rmSync(LOCK, { force: true }); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const refresh = !a.includes('--no-refresh');
  if (a.includes('--text')) enqueue(arg('--text'), arg('--by') || '', arg('--source') || 'cli');
  else if (!a.includes('--drain')) { console.error('usage: intake.mjs --text "<prompts>" [--by name] | --drain  [--no-refresh]'); process.exit(2); }
  drain({ refresh }).then(r => { if (r === 'busy') process.exit(3); }).catch(e => { console.error(e.message); process.exit(1); });
}
