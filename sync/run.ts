// CLI entry used by .github/workflows/sync.yml:
//   DATA_DIR=data-out node sync/run.ts
import { appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, runSync } from './sync.ts';

const here = dirname(fileURLToPath(import.meta.url));
const config = await loadConfig(join(here, '..', 'config'));
const report = await runSync({
  dataDir: process.env.DATA_DIR ?? 'data-out',
  config,
  env: process.env,
  log: (m) => console.log(m),
});

console.log(report.summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report.summary);
// Exit non-zero only when every enabled source failed, so one flaky source does not hide the rest.
const active = report.sources.filter((s) => s.status !== 'skipped');
if (active.length && active.every((s) => s.status === 'error')) process.exit(1);
