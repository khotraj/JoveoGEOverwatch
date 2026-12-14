// Monday job: pull (read-only) -> score -> build. Usage: node --env-file=.env scripts/weekly.mjs [YYYY-Www]
import { execFileSync } from 'node:child_process';
import { lastCompleteWeek } from '../lib/week.mjs';
const week = process.argv[2] || lastCompleteWeek();
for (const s of ['pull', 'score', 'build']) execFileSync(process.execPath, [`scripts/${s}.mjs`, week], { stdio: 'inherit', env: process.env });
