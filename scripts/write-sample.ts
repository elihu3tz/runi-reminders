// Writes sample data in the contract shape: node scripts/write-sample.ts <dir>
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sampleData } from '../core/sample.ts';
import { DATA_FILES } from '../core/schema.ts';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/write-sample.ts <dir>');
  process.exit(2);
}
const d = sampleData();
const files: [string, unknown][] = [
  [DATA_FILES.items, d.items],
  [DATA_FILES.courses, d.courses],
  [DATA_FILES.updates, d.updates],
  [DATA_FILES.sources, d.sources],
  [DATA_FILES.changes, d.changes],
  [DATA_FILES.userState, d.userState],
];
await mkdir(join(dir, 'data'), { recursive: true });
for (const [rel, value] of files) await writeFile(join(dir, rel), JSON.stringify(value, null, 2) + '\n');
console.log(`wrote ${files.length} files to ${dir}/data`);
