import * as dotenv from 'dotenv';
import { defineConfig } from 'drizzle-kit';

dotenv.config();

const databaseUrl = process.env['DATABASE_URL']?.trim();
const sqlHost = process.env['SQL_HOST'];
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'] ?? process.env['SQL_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'] ?? process.env['SQL_PASSWORD'];
const useSsl = process.env['SQL_SSL'] === 'true' || process.env['PGSSLMODE'] === 'require';

if (!databaseUrl) {
  if (!sqlHost) throw new Error('SQL_HOST or DATABASE_URL must be set in environment variables.');
  if (!sqlDbName) throw new Error('SQL_DB_NAME or DATABASE_URL must be set in environment variables.');
  if (!user) throw new Error('SQL_ADMIN_USER / SQL_USER must be set in environment variables.');
  if (!password) throw new Error('SQL_ADMIN_PASSWORD / SQL_PASSWORD must be set in environment variables.');
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: databaseUrl
    ? {
        url: databaseUrl,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      }
    : {
        host: sqlHost!,
        user: user!,
        password: password!,
        database: sqlDbName!,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      },
  verbose: true,
});
