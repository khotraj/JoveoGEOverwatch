# geo/ — JoveoGEO Lite v1

Weekly AI-answer visibility scorecard: Joveo vs Phenom, Juicebox, Metaview (primary) and Appcast, Radancy (secondary), on 4 engines.
Decisions and formulas: `../docs/08-lite-v1-decisions.md` (overrides the older pack docs). API reference: `../apis/rankscale.md`.

## Commands (Node ≥ 22, no dependencies)
- `node --env-file=<.env> scripts/pull.mjs [YYYY-Www]`  read-only Rankscale pull → `data/raw/<week>/` (gitignored)
- `node scripts/score.mjs [week]`  → `data/weeks/<week>/facts.json` (committed)
- `node scripts/build.mjs [week]`  → `dist/index.html` (open in a browser; static)
- `node --env-file=<.env> scripts/weekly.mjs`  all three; same thing GitHub Actions runs Monday 06:00 UTC

## Layout
`config/brands.mjs` brands, project ids, colours, domains · `lib/metrics.mjs` every formula (pure) · `lib/week.mjs` ISO weeks · `web/template.html` the dashboard (data injected at build).

## Rules
- Reads only. Any Rankscale write (create/patch/delete/run terms) needs the user's OK first (see ../CLAUDE.md rule 3).
- Each brand is scored in its own project, on prompts common to all 6 (non-branded identical; branded = brand-name-masked template).
- Re-running a week overwrites that week's folder. Never print key values.
