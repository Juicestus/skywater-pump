import { defineConfig } from 'drizzle-kit';
import { databaseSettings } from './src/config.js';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  ...(process.env.DATABASE_URL
    ? { dbCredentials: { url: databaseSettings().connectionString } }
    : {}),
});
