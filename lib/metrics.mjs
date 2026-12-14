// Pure scoring functions. Formulas: docs/08-lite-v1-decisions.md §7–11.
import { BRANDS, ENGINES, RANK_STEP } from '../config/brands.mjs';

export const norm = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALIASES = BRANDS.flatMap(b => [b.key.toLowerCase(), ...b.aliases]).sort((a, b) => b.length - a.length);
const ALIAS_RE = new RegExp(`\\b(${[...new Set(ALIASES)].map(esc).join('|')})\\b`, 'gi');

/** Mask every tracked brand name -> {b}, so brand-swapped templates compare. */
export const maskBrands = text => norm(text).replace(ALIAS_RE, '{b}');
export const isBranded = text => { ALIAS_RE.lastIndex = 0; return ALIAS_RE.test(norm(text)); };

export function host(u) {
  let h = String(u).toLowerCase().replace(/^[a-z]+:\/\//, '');
  h = h.split(/[/?#]/)[0].split('@').pop().split(':')[0];
  return h.startsWith('www.') ? h.slice(4) : h;
}
export const ownsUrl = (brand, u) => { const h = host(u); return brand.domains.some(d => h === d || h.endsWith('.' + d)); };
export const rankWeight = rank => (rank == null || rank < 1) ? 0 : Math.max(0, 1 - (rank - 1) / RANK_STEP);

/** Which company entry in an answer is this brand? (isOwnBrand only inside the brand's own project.) */
export function findBrand(brand, companies, ownProject) {
  const names = new Set([brand.key.toLowerCase(), ...brand.aliases]);
  return (companies || []).find(c => (ownProject && c.isOwnBrand) || names.has(norm(c.name)));
}

/** Common prompt set across projects. termsByBrand: {brand: [{text}]} -> {nonbranded:Set(norm text), branded:Set(masked)} */
export function commonSet(termsByBrand) {
  const sets = Object.values(termsByBrand).map(list => {
    const nb = new Set(), br = new Set();
    for (const t of list) (isBranded(t.text) ? br.add(maskBrands(t.text)) : nb.add(norm(t.text)));
    return { nb, br };
  });
  const inter = key => sets.reduce((acc, s) => acc === null ? new Set(s[key]) : new Set([...acc].filter(x => s[key].has(x))), null) || new Set();
  return { nonbranded: inter('nb'), branded: inter('br') };
}

/** Keep one answer per (normalized text, engine): the latest executedAt. */
export function dedupe(execs, textOf) {
  const m = new Map();
  for (const e of execs) {
    const k = `${e.engine}|${norm(textOf(e))}`;
    const prev = m.get(k);
    if (!prev || String(e.executedAt) > String(prev.executedAt)) m.set(k, e);
  }
  return [...m.values()];
}

export const emptyCell = () => ({ n: 0, m: 0, v: 0, t3: 0, c: 0, src: 0, cit: 0, rs: 0, nr: 0, ss: 0, sn: 0 });

/** Accumulate one answer into a cell for a brand. */
export function addAnswer(cell, brand, ans) {
  cell.n++;
  const co = ans.company;
  if (co) {
    cell.m++;
    const r = Number(co.rank) || null;
    if (r) { cell.v += rankWeight(r); cell.rs += r; if (r <= 3) cell.t3++; }
    else { cell.v += 1; cell.nr++; } // named but no rank given: full weight, excluded from avg position
    cell.cit += (co.citationsMentioned || []).length;
    const s = (co.sentiment || []).map(x => Number(x.percentage)).filter(Number.isFinite);
    if (s.length) { cell.ss += s.reduce((a, b) => a + b, 0) / s.length; cell.sn++; }
  }
  const owned = new Set((ans.citations || []).filter(u => ownsUrl(brand, u)).map(u => u.replace(/[#?].*$/, '').replace(/\/$/, '')));
  if (owned.size) cell.c++;
  cell.src += owned.size;
}

const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
/** Headline numbers for one brand × segment from per-engine cells. */
export function headline(cells, engines = ENGINES) {
  const ks = engines.filter(e => cells[e] && cells[e].n > 0);
  const sum = f => ks.reduce((s, e) => s + cells[e][f], 0);
  const rate = f => mean(ks.map(e => 100 * cells[e][f] / cells[e].n));
  return {
    vis: rate('v'), det: rate('m'), cr: rate('c'), top3: rate('t3'),
    m: sum('m'), n: sum('n'), src: sum('src'), cit: sum('cit'),
    pos: sum('m') ? sum('rs') / sum('m') : NaN,
    sent: sum('sn') ? sum('ss') / sum('sn') : NaN,
    engines: ks.length,
  };
}
/** Shares over the 6 brands: SoV from detection, SoC from citation rate. */
export function shares(H) {
  const keys = Object.keys(H);
  const sd = keys.reduce((s, k) => s + (H[k].det || 0), 0), sc = keys.reduce((s, k) => s + (H[k].cr || 0), 0);
  for (const k of keys) { H[k].sov = sd ? 100 * H[k].det / sd : NaN; H[k].soc = sc ? 100 * H[k].cr / sc : NaN; }
  return H;
}
