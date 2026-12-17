// raw/<week>/*.json -> data/weeks/<week>/facts.json. Pure code, no API calls.
// Each brand is scored on ITS OWN project's answers, restricted to the common prompt set.
import fs from 'node:fs';
import path from 'node:path';
import { BRANDS, ENGINES, RANK_STEP } from '../config/brands.mjs';
import { norm, maskBrands, isBranded, commonSet, dedupe, emptyCell, addAnswer, findBrand, rankWeight } from '../lib/metrics.mjs';
import { lastCompleteWeek, weekWindow } from '../lib/week.mjs';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const week = process.argv[2] || lastCompleteWeek();
const RAW = path.join(ROOT, 'data', 'raw', week);
const read = f => JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8'));
const manifest = read('manifest.json');

const JUNK = new Set(['prompt', 'prompts', '']); // spreadsheet headers imported as terms
const STAGES = ['discovery', 'consideration', 'conversion'];
const stageOf = t => {
  const bag = [...(t.tags || []), t.searchTermTopicRef?.name, t.topicName].filter(Boolean).map(x => String(x).toLowerCase()).join(' ');
  return STAGES.find(s => bag.includes(s)) || (/(competition|decision|branded)/.test(bag) ? 'conversion' : null);
};

// 1. terms per project (active, live engines)
const terms = {};
for (const b of BRANDS) {
  terms[b.key] = read(`${b.key}.terms.json`)
    .filter(t => ENGINES.includes((t.aiSearchEngines || [])[0]) && !JUNK.has(norm(t.term)))
    .map(t => ({ id: t.id, text: t.term, engine: t.aiSearchEngines[0], stage: stageOf(t) }));
}
// 2. common set across the 6 projects
const common = commonSet(terms);
const segOf = text => {
  if (isBranded(text)) return common.branded.has(maskBrands(text)) ? 'branded' : null;
  return common.nonbranded.has(norm(text)) ? 'nonbranded' : null;
};

// stage per common prompt: take Joveo's tag first, else any project's
const stageByKey = new Map();
for (const b of BRANDS) for (const t of terms[b.key]) {
  const k = isBranded(t.text) ? maskBrands(t.text) : norm(t.text);
  if (t.stage && !stageByKey.has(k)) stageByKey.set(k, t.stage);
}

// 3. score
const SEGS = ['all', 'nonbranded', 'branded'];
const facts = {
  week, ...weekWindow(week), pulled_at: manifest.pulled_at, scored_at: new Date().toISOString(), source: 'rankscale /executions',
  formula: { version: 'lite-v1', rankStep: RANK_STEP }, engines: ENGINES,
  prompts: { nonbranded: common.nonbranded.size, branded: common.branded.size, all: common.nonbranded.size + common.branded.size },
  projects: manifest.projects, segments: {}, report: {}, missing: [],
};
for (const s of SEGS) facts.segments[s] = { engines: {}, funnel: {}, sources: {}, prompts: s === 'all' ? facts.prompts.all : facts.prompts[s] };

// Per-prompt rows for the Prompts tab: {k, seg, stage, t (Joveo's text), tb (per-brand text, branded only),
//   c: {Brand: [ [v, rank] | null per ENGINES index ]}}  v = rank weight 0..1 (named without rank = 1), rank 0 = not named.
const rows = new Map();
const rowOf = (seg, key) => {
  if (!rows.has(key)) rows.set(key, { k: key, seg, stage: stageByKey.get(key) || null, t: null, tb: seg === 'branded' ? {} : undefined,
    c: Object.fromEntries(BRANDS.map(b => [b.key, ENGINES.map(() => null)])) });
  return rows.get(key);
};

for (const b of BRANDS) {
  const termById = new Map(terms[b.key].map(t => [t.id, t]));
  let execs = read(`${b.key}.executions.json`).filter(e => ENGINES.includes(e.engine));
  const textOf = e => e.term || e.query || termById.get(e.searchTermId)?.text || '';
  execs = dedupe(execs, textOf);
  for (const s of SEGS) {
    facts.segments[s].engines[b.key] = Object.fromEntries(ENGINES.map(e => [e, emptyCell()]));
    facts.segments[s].funnel[b.key] = Object.fromEntries(STAGES.map(st => [st, { n: 0, m: 0 }]));
  }
  let used = 0;
  for (const e of execs) {
    const text = textOf(e);
    const seg = segOf(text);
    if (!seg) continue;
    used++;
    const ans = { company: findBrand(b, e.companies, true), citations: e.citations || [] };
    const key = seg === 'branded' ? maskBrands(text) : norm(text);
    const stage = stageByKey.get(key);
    const row = rowOf(seg, key);
    if (b.key === 'Joveo' || !row.t) row.t = text;
    if (row.tb) row.tb[b.key] = text;
    const r = ans.company ? (Number(ans.company.rank) || null) : 0;
    row.c[b.key][ENGINES.indexOf(e.engine)] = [ans.company ? (r ? +rankWeight(r).toFixed(4) : 1) : 0, r];
    for (const s of ['all', seg]) {
      addAnswer(facts.segments[s].engines[b.key][e.engine], b, ans);
      if (stage) { const f = facts.segments[s].funnel[b.key][stage]; f.n++; if (ans.company) f.m++; }
    }
  }
  for (const s of SEGS) facts.segments[s].sources[b.key] = ENGINES.reduce((x, e) => x + facts.segments[s].engines[b.key][e].src, 0);
  if (!used) facts.missing.push(b.key);

  // Rankscale snapshot (cross-check only)
  const rp = path.join(RAW, `${b.key}.report.json`);
  if (fs.existsSync(rp)) {
    const r = JSON.parse(fs.readFileSync(rp, 'utf8')).ownBrandMetrics || {};
    facts.report[b.key] = { visibilityScore: r.visibilityScore ?? null, detectionRate: r.detectionRate ?? null, avgPosition: r.avgPosition ?? null, sentiment: r.sentiment ?? null };
  }
  console.log(`${b.key.padEnd(9)} answers ${String(execs.length).padStart(5)} · in common set ${used}`);
}

facts.promptRows = [...rows.values()].sort((a, b) => a.seg.localeCompare(b.seg) || a.t.localeCompare(b.t));

const OUT = path.join(ROOT, 'data', 'weeks', week);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'facts.json'), JSON.stringify(facts));
console.log(`common prompts: non-branded ${common.nonbranded.size} · branded ${common.branded.size} -> ${path.relative(ROOT, OUT)}/facts.json`);
if (facts.missing.length) console.warn(`WARNING no common-set answers for: ${facts.missing.join(', ')}`);
