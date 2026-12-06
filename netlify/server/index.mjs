// Netlify Server entry: runs the existing Express app from english-app/server.js.
// The Express app starts itself with app.listen(process.env.PORT).
import { createRequire } from 'node:module';
import { onShutdown } from '@netlify/server';

process.env.NODE_ENV ||= 'production';
process.env.NETLIFY_SERVER = '1';

const hasPostgres = Boolean(
  process.env.DATABASE_URL || process.env.POSTGRES_URL ||
  (process.env.SQL_HOST && process.env.SQL_DB_NAME && process.env.SQL_USER)
);
if (!hasPostgres && !process.env.DB_FILE) {
  // PLACEHOLDER: without DATABASE_URL the app uses a temporary SQLite file in /tmp
  // (per-instance, wiped on restart). Set DATABASE_URL to use the real PostgreSQL database.
  process.env.DB_FILE = '/tmp/learn-english-demo.db';
  console.warn('[config] DATABASE_URL is not set — using temporary demo database. Data will NOT persist.');
}

const require = createRequire(import.meta.url);
const { db, ready } = require('../../english-app/server.js');

// Make startup failures (e.g. unreachable DATABASE_URL) visible before traffic arrives.
await ready;

onShutdown(async ({ drained }) => {
  await drained;
  await db.close();
});
