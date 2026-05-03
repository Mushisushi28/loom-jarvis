import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { Client } = require('C:\\Users\\isaac\\CWD\\node_modules\\pg');

const configs = [
  // Pooler with postgres user (no prefix)
  { label: 'pooler-5432-postgres', host: 'aws-0-us-west-2.pooler.supabase.com', port: 5432, user: 'postgres' },
  // Pooler with project prefix (session mode 6543)
  { label: 'pooler-6543-dotprefix', host: 'aws-0-us-west-2.pooler.supabase.com', port: 6543, user: 'postgres.ejzpkgrdzeflajjamswt' },
  // Direct DB IPv4 attempt - different hostname format
  { label: 'direct-5432', host: 'db.ejzpkgrdzeflajjamswt.supabase.co', port: 5432, user: 'postgres' },
];

const PASSWORD = 'MSzZ2oJBpt4oBNyI0SJnCHea3F79WDUfR36h6vgH';

for (const config of configs) {
  const c = new Client({
    ...config,
    database: 'postgres',
    password: PASSWORD,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 8000
  });
  try {
    await c.connect();
    console.log(config.label + ': CONNECTED!');
    const r = await c.query("SELECT current_user");
    console.log('User:', r.rows[0]);
    await c.end();
    break;
  } catch(e) {
    console.log(config.label + ': FAIL -', e.message.slice(0,100));
    await c.end().catch(() => {});
  }
}
