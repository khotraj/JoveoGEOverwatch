// Read-only Rankscale pull for one ISO week, all 6 projects. Costs 0 rank credits.
// Usage: node --env-file=<path to .env> scripts/pull.mjs [YYYY-Www]
// Never logs key values.
import fs from 'node:fs';
import path from 'node:path';
import { BRANDS, ENGINES } from '../config/brands.mjs';
import { lastCompleteWeek, weekWindow } from '../lib/week.mjs';
import { client, projectId } from '../lib/rankscale.mjs';

const week = process.argv[2] || lastCompleteWeek();
const { start, end } = weekWindow(week);
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'raw', week);
fs.mkdirSync(OUT, { recursive: true });

const rs = client();
const call = rs.call;

async function main() {
  console.log(`Pull ${week} (${start} .. ${end})`);
  const before = await call('GET', '/v1/metrics/credits?includeRunway=true');
  console.log(`credits before: rank ${before.rankCredits}, analysis ${before.analysisCredits}`);
  const manifest = { week, start, end, pulled_at: new Date().toISOString(), source: 'rankscale', projects: {} };

  for (const b of BRANDS) {
    const brandId = projectId(b);
    if (!brandId) throw new Error(`No project id for ${b.key} (env ${b.projectEnv})`);
    let terms = await rs.terms(brandId);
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
  manifest.calls = rs.stats.calls;
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`credits after: rank ${after.rankCredits} (delta ${(after.rankCredits - before.rankCredits).toFixed(2)}) · ${rs.stats.calls} calls`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
