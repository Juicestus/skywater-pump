import { assertTarget, environmentSettings } from '../config.js';
import { createTraceObjectStore } from '../storage/object-store.js';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '../db/client.js';
import { importProfile } from '../import/import-profile.js';

const filename = process.argv[2] ? resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[2])
  : fileURLToPath(new URL('../../../bridge/Docs/SampleProfile.csv', import.meta.url));
const config = environmentSettings();
assertTarget(config, 'import');
const store = createTraceObjectStore(config);
const { db, close } = await createDatabase(config);
try {
  const result = await importProfile(db, await readFile(filename), basename(filename), store);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error('Profile import failed; check input metadata and selected SQL/object targets');
  process.exitCode = 1;
} finally {
  await close();
}
