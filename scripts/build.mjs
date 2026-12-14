// data/weeks/<latest>/facts.json (+ previous week) -> dist/index.html
import fs from 'node:fs';
import path from 'node:path';
import { prevWeek } from '../lib/week.mjs';
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const W = path.join(ROOT, 'data', 'weeks');
const weeks = fs.readdirSync(W).filter(d => fs.existsSync(path.join(W, d, 'facts.json'))).sort();
const week = process.argv[2] || weeks.at(-1);
if (!week) { console.error('No scored weeks in data/weeks'); process.exit(1); }
const load = w => {
  const f = path.join(W, w, 'facts.json');
  if (!fs.existsSync(f)) return 'null';
  const txt = fs.readFileSync(f, 'utf8');
  return JSON.parse(txt).prompts.all > 0 ? txt : 'null'; // an empty week is no baseline for WoW
};
const tpl = fs.readFileSync(path.join(ROOT, 'web', 'template.html'), 'utf8');
const html = tpl.replace('/*DATA*/null', load(week)).replace('/*PREV*/null', load(prevWeek(week)));
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'dist', 'index.html'), html);
console.log(`dist/index.html <- ${week}`);
