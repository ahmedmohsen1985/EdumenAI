import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { importRLPapersIntoDb } from '../src/services/co-teacher/co-teacher-rl.importer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config({ path: path.join(__dirname, '../../../.env') });

async function main(): Promise<void> {
  const filePath = process.argv[2];
  const skillArg = (process.argv[3] || 'ALL').toUpperCase();
  const skillFilter =
    skillArg === 'READING' || skillArg === 'LISTENING' ? skillArg : 'ALL';

  if (!filePath) {
    console.error('Usage: tsx prisma/import-rl-bank.ts <path-to-html-or-json> [ALL|READING|LISTENING]');
    process.exit(1);
  }

  const content = fs.readFileSync(filePath, 'utf8');
  console.log(`Importing RL bank from ${filePath} (skillFilter=${skillFilter})...`);
  const result = await importRLPapersIntoDb({
    content,
    skillFilter,
    overwriteExisting: true
  });
  console.log(JSON.stringify(result, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Import failed:', err);
    process.exit(1);
  });
