// Pure logic for adding prompts (docs/09-prompt-intake.md). No I/O, no API calls.
import { BRANDS, ENGINES } from '../config/brands.mjs';
import { norm, maskBrands, isBranded } from './metrics.mjs';

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const aliasesOf = b => [...new Set([b.key.toLowerCase(), ...b.aliases])].sort((x, y) => y.length - x.length);
const BRAND_RE = Object.fromEntries(BRANDS.map(b => [b.key, new RegExp(`\\b(${aliasesOf(b).map(esc).join('|')})\\b`, 'gi')]));

/** Which tracked brands a text names. */
export const brandsIn = text => BRANDS.filter(b => { const re = BRAND_RE[b.key]; re.lastIndex = 0; return re.test(text); }).map(b => b.key);

/** Pasted block -> prompt lines. Strips bullets/numbering/quotes, drops blanks and in-paste duplicates. */
export function parsePaste(raw) {
  const seen = new Set(), out = [];
  for (let line of String(raw || '').split(/\r?\n/)) {
    line = line.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, '').trim().replace(/^["“'](.*)["”']$/, '$1').trim();
    if (!line) continue;
    const k = norm(line);
    if (seen.has(k)) continue;
    seen.add(k); out.push(line);
  }
  return out;
}

/** Swap the tracked brand named in a branded prompt for the project's own brand name. */
export function swapBrand(text, toKey) {
  const from = brandsIn(text)[0];
  if (!from) return text;
  const re = BRAND_RE[from]; re.lastIndex = 0;
  return text.replace(re, toKey);
}

/**
 * Classify pasted prompts.
 * -> [{text, seg:'nonbranded'|'branded', key, perProject:{Brand:text}}] and rejected [{text, reason}]
 * key = common-set key used by score.mjs (norm text, or brand-masked template).
 */
export function classify(lines) {
  const ok = [], rejected = [];
  for (const text of lines) {
    if (text.length < 8) { rejected.push({ text, reason: 'too short to be a prompt' }); continue; }
    if (text.length > 500) { rejected.push({ text, reason: 'longer than 500 characters' }); continue; }
    const named = brandsIn(text);
    if (named.length > 1) { rejected.push({ text, reason: `names ${named.join(' and ')}: a prompt may name at most one tracked brand, so it can be swapped per project` }); continue; }
    const branded = isBranded(text);
    const perProject = Object.fromEntries(BRANDS.map(b => [b.key, branded ? swapBrand(text, b.key) : text]));
    ok.push({ text, seg: branded ? 'branded' : 'nonbranded', key: branded ? maskBrands(text) : norm(text), perProject });
  }
  return { ok, rejected };
}

/**
 * Plan creates against what each project already tracks (normalized text x engine, any status).
 * existing: {Brand: [{term, aiSearchEngines}]}
 * -> {rows:{Brand:[{term, aiSearchEngines}]}, prompts:[{...classified, status:'new'|'partial'|'tracked', missing:n}], writes}
 */
export function plan(classified, existing, engines = ENGINES) {
  // match the way score.mjs keys prompts: branded by brand-masked template, non-branded by normalized text
  const keyOf = text => (isBranded(text) ? maskBrands(text) : norm(text));
  const have = {};
  for (const [b, list] of Object.entries(existing)) {
    have[b] = new Map(list.map(t => [`${keyOf(t.term)}|${(t.aiSearchEngines || [])[0]}`, t]));
  }
  const rows = Object.fromEntries(Object.keys(existing).map(b => [b, []]));
  const rerun = Object.fromEntries(Object.keys(existing).map(b => [b, []])); // tracked but never answered (e.g. an earlier add failed mid-run)
  let writes = 0;
  const prompts = classified.map(p => {
    let missing = 0, unrun = 0;
    for (const b of Object.keys(existing)) {
      const text = p.perProject[b];
      const need = [];
      for (const e of engines) {
        const t = have[b].get(`${keyOf(text)}|${e}`);
        if (!t) need.push(e);
        else if (!t.executionsAmount && !t.lastExecutionTime) { rerun[b].push(t.id); unrun++; }
      }
      if (need.length) { rows[b].push({ term: text, aiSearchEngines: need }); missing += need.length; }
    }
    writes += missing;
    const total = Object.keys(existing).length * engines.length;
    const status = missing === total ? 'new' : missing ? 'partial' : unrun ? 'resumed' : 'tracked';
    return { ...p, missing, unrun, status };
  });
  return { rows, rerun, prompts, writes };
}

/** Split rows into create requests of at most `max` expanded terms (API limit 100). */
export function batches(rows, max = 100) {
  const out = []; let cur = [], n = 0;
  for (const r of rows) {
    if (n + r.aiSearchEngines.length > max && cur.length) { out.push(cur); cur = []; n = 0; }
    cur.push(r); n += r.aiSearchEngines.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Same settings as the existing tracked terms (all: weekly, websearch, us, active). */
export const termDefaults = { status: 'active', interval: 'weekly', websearch: true, region: 'us', tags: ['dashboard-add'] };
