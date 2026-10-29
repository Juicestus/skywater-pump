import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { Connector, IpAddressTypes } from '@google-cloud/cloud-sql-connector';
import { GoogleAuth } from 'google-auth-library';
import { environmentSettings, type Environment } from '../config.js';
import * as schema from './schema.js';

type Dependencies = {
  connector: () => Pick<Connector, 'getOptions' | 'close'>;
  pool: (options: pg.PoolConfig) => pg.Pool;
};
export async function createDatabase(config = environmentSettings(), dependencies?: Dependencies) {
  let connector: ReturnType<Dependencies['connector']> | undefined;
  let pool: pg.Pool | undefined;
  let closing: Promise<void> | undefined;
  function close() {
    return closing ??= (async () => { try { await pool?.end(); } finally { connector?.close(); } })();
  }
  try {
    let options: pg.PoolConfig;
    if (config.mode === 'cloudsql') {
      const auth = new GoogleAuth({ keyFilename: config.keyFilename, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
      connector = dependencies?.connector() ?? new Connector({ auth });
      options = { ...await connector.getOptions({ instanceConnectionName: config.instance, ipType: IpAddressTypes.PUBLIC }),
        database: config.database, user: config.user, password: config.password };
    } else options = { connectionString: config.connectionString };
    const poolOptions = { ...options, max: config.max, connectionTimeoutMillis: 15_000, idleTimeoutMillis: 30_000 };
    pool = dependencies?.pool(poolOptions) ?? new pg.Pool(poolOptions);
    pool.on('error', () => console.error('Unexpected PostgreSQL pool error'));
    await pool.query('select 1');
    const db = drizzle(pool, { schema });
    return { db, pool, close };
  } catch (error) {
    await close();
    throw new Error(config.mode === 'cloudsql'
      ? 'Cloud SQL connection failed; check the private key, Cloud SQL Client role, postgres credentials and network access'
      : 'Direct PostgreSQL connection failed; check DATABASE_URL and database availability', { cause: error });
  }
}
export type Database = Awaited<ReturnType<typeof createDatabase>>['db'];
