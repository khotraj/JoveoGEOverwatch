// Local operator server: the dashboard with a working "Add prompts" panel. Localhost only.
// Usage: node --env-file=<.env> scripts/serve.mjs   ->  http://127.0.0.1:8790
// The hosted static page shows the panel read-only; adding prompts needs this server (or the add-prompts GitHub workflow).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { parsePaste, classify } from '../lib/intake.mjs';
import { enqueue, readLog } from './intake.mjs';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = Number(process.env.GEO_PORT || 8790);
const hasKey = !!(process.env.RANKSCALE_KEY_RUST_METRICS_API_KEY || process.env.RANKSCALE_API_KEY);

let worker = null, retry = null;
const queued = () => fs.readdirSync(path.join(ROOT, 'data', 'queue')).some(f => f.endsWith('.json'));
function kick() {
  if (worker) return;
  clearTimeout(retry);
  worker = spawn(process.execPath, [path.join(ROOT, 'scripts', 'intake.mjs'), '--drain'], { cwd: ROOT, env: process.env, stdio: 'inherit' });
  worker.on('exit', code => {
    worker = null;
    // drain empties the queue on success; anything left (another worker holds the lock, or a crash) -> retry later, never a tight loop
    if (queued()) retry = setTimeout(kick, code === 0 ? 2000 : 30000);
  });
}
// only this page may call the API: same host, same origin, JSON (blocks cross-site form posts and DNS rebinding)
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const allowed = req => HOSTS.has(req.headers.host) && (!req.headers.origin || HOSTS.has(req.headers.origin.replace(/^https?:\/\//, '')));

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readBody = req => new Promise((ok, bad) => {
  let s = ''; req.on('data', c => { s += c; if (s.length > 200000) { bad(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { bad(e); } });
});

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (!allowed(req)) return send(res, 403, { error: 'forbidden' });
    if (req.method === 'POST' && !String(req.headers['content-type']).startsWith('application/json')) return send(res, 415, { error: 'JSON only' });
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs')], { cwd: ROOT, stdio: 'ignore' });
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'dist', 'index.html')), 'text/html; charset=utf-8');
    }
    if (url.pathname === '/api/health') return send(res, 200, { ok: true, rankscaleKey: hasKey, worker: !!worker });
    if (url.pathname === '/api/log') return send(res, 200, readLog());
    if (req.method === 'POST' && url.pathname === '/api/preview') {
      const { text } = await readBody(req);
      const c = classify(parsePaste(text));
      return send(res, 200, { ok: c.ok.map(x => ({ text: x.text, seg: x.seg })), rejected: c.rejected });
    }
    if (req.method === 'POST' && url.pathname === '/api/prompts') {
      if (!hasKey) return send(res, 503, { error: 'RANKSCALE_API_KEY not set: start the server with --env-file' });
      const { text, by } = await readBody(req);
      const c = classify(parsePaste(text));
      if (!c.ok.length) return send(res, 400, { error: 'No usable prompts', rejected: c.rejected });
      const job = enqueue(text, by, 'dashboard');
      kick();
      return send(res, 202, { id: job.id });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: e.message }); }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Joveo GEO operator server: http://127.0.0.1:${PORT}  (Rankscale key ${hasKey ? 'found' : 'MISSING'})`);
  fs.mkdirSync(path.join(ROOT, 'data', 'queue'), { recursive: true });
  if (hasKey) kick(); // pick up anything queued while the machine was off
});
