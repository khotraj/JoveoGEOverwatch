// Read-only Rankscale pull for one ISO week, all 6 projects. Costs 0 rank credits.
// Usage: node --env-file=<path to .env> scripts/pull.mjs [YYYY-Www]
// Never logs key values.
import fs from 'node:fs';
import path from 'node:path';
import { BRANDS, ENGINES } from '../config/brands.mjs';
import { lastCompleteWeek, weekWindow } from '../lib/week.mjs';

const KEY = process.env.RANKSCALE_KEY_RUST_METRICS_API_KEY || process.env.RANKSCALE_API_KEY;
if (!KEY) { console.error('Missing RANKSCALE_API_KEY (name only).'); process.exit(1); }
const BASE = 'https://rankscale.ai';
const week = process.argv[2] || lastCompleteWeek();
const { start, end } = weekWindow(week);
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'raw', week);
fs.mkdirSync(OUT, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let calls = 0;
async function call(method, p, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    calls++;
    const res = await fetch(BASE + p, {
      method,
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const txt = await res.text();
    let j; try { j = JSON.parse(txt); } catch { j = null; }
    if (res.status === 429) { await sleep(1000 * 2 ** attempt); continue; }
    if (res.status === 503 && j?.error?.code === 'sentiment_in_progress') {
      await sleep(1000 * (j.error.details?.retryAfterSeconds || 30)); continue;
    }
    if (!res.ok || !j?.success) throw new Error(`${method} ${p} -> ${res.status} ${j?.error?.code || ''} ${j?.error?.message || txt.slice(0, 200)}`);
    return j.data;
  }
  throw new Error(`${method} ${p}: retries exhausted`);
}

const resolveId = b => b.projectId || process.env[b.projectEnv];

async function main() {
  console.log(`Pull ${week} (${start} .. ${end})`);
  const before = await call('GET', '/v1/metrics/credits?includeRunway=true');
  console.log(`credits before: rank ${before.rankCredits}, analysis ${before.analysisCredits}`);
  const manifest = { week, start, end, pulled_at: new Date().toISOString(), source: 'rankscale', projects: {} };

  for (const b of BRANDS) {
    const brandId = resolveId(b);
    if (!brandId) throw new Error(`No project id for ${b.key} (env ${b.projectEnv})`);
    // search terms: grow limit until short page (G1)
    let limit = 5000, terms;
    for (;;) {
      const d = await call('GET', `/v1/metrics/search-terms?brandId=${encodeURIComponent(brandId)}&limit=${limit}`);
      terms = d.searchTerms || [];
      if (terms.length < limit) break;
      limit *= 2;
    }
    const byId = new Map(terms.map(t => [t.id, t]));
    terms = [...byId.values()];
    // All terms on live engines, any status: a term deactivated mid-week still has that week's answers.
    const active = terms.filter(t => ENGINES.includes((t.aiSearchEngines || [])[0]));

    // executions for the week (G5: no brandId; <=500 ids per chunk; cursor paging)
    const ids = [...new Set(active.map(t => t.id))].sort();
    const execs = [];
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      let cursor = null;
      for (;;) {
        const body = { searchTermIds: chunk, isoStartDate: start, isoEndDate: end, includeMetrics: true };
        if (cursor) body.cursor = cursor;
        const page = await call('POST', '/v1/metrics/executions', body);
        for (const e of page.executions || []) { delete e.organicResults; delete e.peopleAlsoAsk; delete e.relatedSearches; execs.push(e); }
        if (!page.hasMore || !page.nextCursor || page.nextCursor === cursor) break;
        cursor = page.nextCursor;
      }
    }

    // Rankscale's own snapshot, for cross-checking Visibility
    let report = null;
    try {
      report = await call('POST', '/v1/metrics/report', { brandId, timeFrame: '7d', aggregation: 'daily', isoStartDate: start, isoEndDate: end, includeNotFoundExecutions: true });
    } catch (e) { console.warn(`  report failed for ${b.key}: ${e.message}`); }

    fs.writeFileSync(path.join(OUT, `${b.key}.terms.json`), JSON.stringify(terms));
    fs.writeFileSync(path.join(OUT, `${b.key}.executions.json`), JSON.stringify(execs));
    if (report) fs.writeFileSync(path.join(OUT, `${b.key}.report.json`), JSON.stringify({ snapshot: 'snapshotH24', ...report }));
    manifest.projects[b.key] = { terms: terms.length, active: active.length, executions: execs.length };
    console.log(`  ${b.key.padEnd(9)} terms ${terms.length} · active ${active.length} · executions ${execs.length}`);
  }

  const after = await call('GET', '/v1/metrics/credits?includeRunway=true');
  manifest.credits = { before: before.rankCredits, after: after.rankCredits };
  manifest.calls = calls;
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`credits after: rank ${after.rankCredits} (delta ${(after.rankCredits - before.rankCredits).toFixed(2)}) · ${calls} calls`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
