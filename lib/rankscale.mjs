// Minimal Rankscale client shared by pull (reads) and intake (writes). Never logs key values.
import { BRANDS } from '../config/brands.mjs';

const BASE = 'https://rankscale.ai';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function client(env = process.env) {
  const KEY = env.RANKSCALE_KEY_RUST_METRICS_API_KEY || env.RANKSCALE_API_KEY;
  if (!KEY) throw new Error('Missing RANKSCALE_API_KEY (name only).');
  const stats = { calls: 0 };
  async function call(method, p, body, { timeoutMs = 120000 } = {}) {
    for (let attempt = 0; attempt < 6; attempt++) {
      stats.calls++;
      const res = await fetch(BASE + p, {
        method,
        headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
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
  /** All search terms of a project. GET /search-terms has no paging: grow limit until a short page (G1). */
  async function terms(brandId) {
    let limit = 5000, list;
    for (;;) {
      const d = await call('GET', `/v1/metrics/search-terms?brandId=${encodeURIComponent(brandId)}&limit=${limit}`);
      list = d.searchTerms || [];
      if (list.length < limit) break;
      limit *= 2;
    }
    return [...new Map(list.map(t => [t.id, t])).values()];
  }
  const credits = () => call('GET', '/v1/metrics/credits?includeRunway=true');
  return { call, terms, credits, stats };
}

export const projectId = (b, env = process.env) => b.projectId || env[b.projectEnv];
export function projectIds(env = process.env) {
  const out = {};
  for (const b of BRANDS) {
    const id = projectId(b, env);
    if (!id) throw new Error(`No project id for ${b.key} (env ${b.projectEnv})`);
    out[b.key] = id;
  }
  return out;
}
