// Per-prompt standing. Pure; inlined into the page by build.mjs (keep it dependency-free).
// cells: {Brand: [ [v, rank] | null per engine ]}, v = rank-weighted visibility 0..1, rank 0 = not named.
// Definitions (grilled 2026-12-17): visibility per prompt = mean v over selected engines with an answer.
//   Leading      = selected brand > 0 and >= every other brand
//   Needs work   = some other brand is ahead
//   Nobody visible = no brand named on any selected engine
export function promptStanding(cells, brand, engineIdx) {
  const vis = {};
  for (const [b, arr] of Object.entries(cells)) {
    const xs = engineIdx.map(i => arr && arr[i]).filter(Boolean);
    vis[b] = xs.length ? 100 * xs.reduce((s, x) => s + x[0], 0) / xs.length : null;
  }
  const mine = vis[brand];
  let best = null;
  for (const [b, v] of Object.entries(vis)) if (b !== brand && v != null && (best == null || v > vis[best])) best = b;
  const bestV = best == null ? null : vis[best];
  let status;
  if (mine == null) status = 'nodata';
  else if (Object.values(vis).every(v => !v)) status = 'nobody';
  else if (bestV != null && bestV > mine) status = 'needs';
  else status = 'leading';
  return { vis, mine, best, bestV, gap: mine == null || bestV == null ? null : mine - bestV, status };
}
