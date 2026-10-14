import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '../db/client.js';
import { importProfile } from '../import/import-profile.js';

const filename = process.argv[2]
  ?? fileURLToPath(new URL('../../../bridge/Docs/SampleProfile.csv', import.meta.url));
const { db, pool } = createDatabase();
try {
  const result = await importProfile(db, await readFile(filename), basename(filename));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Profile import failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
