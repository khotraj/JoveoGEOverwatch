import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePaste, classify, swapBrand, plan, batches, brandsIn } from './intake.mjs';
import { promptStanding } from './promptStatus.mjs';
import { maskBrands } from './metrics.mjs';

const ENG = ['chatgpt_gui', 'google_ai_overview', 'google_ai_mode_gui', 'bing_ai_mode_gui'];

test('parsePaste strips bullets, numbering, quotes, blanks and repeats', () => {
  const got = parsePaste('1. Best programmatic job ads platform\n\n- "What is Joveo?"\n• best programmatic job ads platform  \n2) Top recruitment marketing tools');
  assert.deepEqual(got, ['Best programmatic job ads platform', 'What is Joveo?', 'Top recruitment marketing tools']);
});

test('swapBrand replaces the named brand with the project brand, any alias', () => {
  assert.equal(swapBrand('Is Joveo good for hourly hiring?', 'Phenom'), 'Is Phenom good for hourly hiring?');
  assert.equal(swapBrand('Phenom People pricing for enterprise', 'Joveo'), 'Joveo pricing for enterprise');
  assert.equal(swapBrand('No brand here', 'Joveo'), 'No brand here');
});

test('classify: non-branded identical everywhere; branded swapped and keys match the scorer', () => {
  const { ok, rejected } = classify(['Best programmatic job advertising platforms', 'Is Joveo worth it for staffing agencies?', 'Joveo vs Appcast pricing', 'hi']);
  assert.equal(ok.length, 2);
  assert.equal(ok[0].seg, 'nonbranded');
  assert.ok(Object.values(ok[0].perProject).every(t => t === 'Best programmatic job advertising platforms'));
  assert.equal(ok[1].seg, 'branded');
  assert.equal(ok[1].perProject.Radancy, 'Is Radancy worth it for staffing agencies?');
  // every project's swapped text masks to the same key -> lands in the common set
  assert.ok(Object.values(ok[1].perProject).every(t => maskBrands(t) === ok[1].key));
  assert.deepEqual(rejected.map(r => r.text), ['Joveo vs Appcast pricing', 'hi']);
  assert.deepEqual(brandsIn('Joveo vs Appcast pricing'), ['Joveo', 'Appcast']);
});

test('plan skips text x engine already tracked and counts writes', () => {
  const { ok } = classify(['Best programmatic job advertising platforms', 'Top AI recruiting tools']);
  const existing = {
    Joveo: [{ term: 'best programmatic job advertising platforms', aiSearchEngines: ['chatgpt_gui'] }],
    Phenom: ENG.map(e => ({ term: 'Top AI recruiting tools', aiSearchEngines: [e] })),
  };
  const p = plan(ok, existing, ENG);
  assert.deepEqual(p.rows.Joveo.map(r => r.aiSearchEngines.length), [3, 4]);
  assert.deepEqual(p.rows.Phenom.map(r => r.term), ['Best programmatic job advertising platforms']);
  assert.equal(p.writes, 3 + 4 + 4);
  assert.deepEqual(p.prompts.map(x => x.status), ['partial', 'partial']);
  const again = plan(ok, { Joveo: ENG.flatMap(e => ok.map(o => ({ term: o.text, aiSearchEngines: [e], executionsAmount: 1 }))) }, ENG);
  assert.equal(again.writes, 0);
  assert.deepEqual(again.prompts.map(x => x.status), ['tracked', 'tracked']);
});

test('batches keep expanded terms <= 100 per request', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ term: 'p' + i, aiSearchEngines: ENG }));
  const b = batches(rows);
  assert.deepEqual(b.map(x => x.length), [25, 5]);
});

test('promptStanding: leading, needs work, nobody, no data; engine filter', () => {
  const cells = { Joveo: [[1, 1], [0, 0], null, [0.8, 4]], Phenom: [[0.5, 8], [1, 1], [0, 0], [0, 0]], Appcast: [[0, 0], [0, 0], [0, 0], [0, 0]] };
  const all = promptStanding(cells, 'Joveo', [0, 1, 2, 3]);
  assert.equal(all.status, 'leading'); // Joveo mean(1,0,0.8)=60 vs Phenom 37.5
  assert.equal(Math.round(all.mine), 60);
  assert.equal(all.best, 'Phenom');
  const eng1 = promptStanding(cells, 'Joveo', [1]);
  assert.equal(eng1.status, 'needs');
  assert.equal(eng1.gap, -100);
  assert.equal(promptStanding(cells, 'Joveo', [2]).status, 'nodata');
  assert.equal(promptStanding({ Joveo: [[0, 0]], Phenom: [[0, 0]] }, 'Joveo', [0]).status, 'nobody');
  assert.equal(promptStanding({ Joveo: [[0.5, 3]], Phenom: [[0.5, 3]] }, 'Joveo', [0]).status, 'leading'); // tie above zero
});

test('plan: alias variant counts as tracked (same key as score.mjs), unrun terms are resumed', () => {
  const { ok } = classify(['Is Phenom good for hourly hiring?']);
  const existing = { Phenom: ENG.map((e, i) => ({ id: 'p' + i, term: 'Is Phenom People good for hourly hiring?', aiSearchEngines: [e], executionsAmount: i ? 3 : 0, lastExecutionTime: i ? 'x' : null })) };
  const p = plan(ok, existing, ENG);
  assert.equal(p.writes, 0);                 // no second, double-counted term
  assert.deepEqual(p.rerun.Phenom, ['p0']);  // never answered -> run it again
  assert.equal(p.prompts[0].status, 'resumed');
});

test('build escapes injected data so a prompt cannot close the <script>', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const root = new URL('..', import.meta.url).pathname, logf = root + 'data/prompt-log.json';
  const had = fs.existsSync(logf) ? fs.readFileSync(logf) : null, dist = fs.readFileSync(root + 'dist/index.html');
  try {
    fs.writeFileSync(logf, JSON.stringify([{ id: 'x', at: '2026-12-18T00:00:00Z', date: '2026-12-18', status: 'done', added: 1, prompts: [{ text: 'what is </script><img src=x onerror=alert(1)> in ats', status: 'new' }] }]));
    execFileSync(process.execPath, [root + 'scripts/build.mjs'], { stdio: 'ignore' });
    const html = fs.readFileSync(root + 'dist/index.html', 'utf8');
    const scripts = html.match(/<script>[\s\S]*?<\/script>/g);
    assert.equal(scripts.length, 1);
    new Function(scripts[0].slice(8, -9)); // parses
  } finally {
    had ? fs.writeFileSync(logf, had) : fs.rmSync(logf, { force: true });
    fs.writeFileSync(root + 'dist/index.html', dist);
  }
});
