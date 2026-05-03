/**
 * Supabase migration via connection pooler (IPv4, avoids IPv6 block)
 * Project: ejzpkgrdzeflajjamswt
 * Pooler: aws-0-us-west-2.pooler.supabase.com:6543
 */

import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const DB_PASSWORD = 'MSzZ2oJBpt4oBNyI0SJnCHea3F79WDUfR36h6vgH';
const PROJECT_REF = 'ejzpkgrdzeflajjamswt';

// Load pg from CWD
const { Client } = require('C:\\Users\\isaac\\CWD\\node_modules\\pg');

const SQL_STMTS = [
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_call_at timestamptz`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS best_call_disposition text`
];

const VERIFY_SQL = `
  SELECT column_name, data_type
  FROM information_schema.columns
  WHERE table_name = 'leads'
  AND column_name IN ('last_call_at', 'best_call_disposition')
  ORDER BY column_name
`;

async function run() {
  // Try pooler first (IPv4)
  const configs = [
    {
      label: 'pooler-session-6543',
      host: 'aws-0-us-west-2.pooler.supabase.com',
      port: 6543,
      database: 'postgres',
      user: `postgres.${PROJECT_REF}`,
      password: DB_PASSWORD,
      ssl: { rejectUnauthorized: false }
    },
    {
      label: 'pooler-transaction-5432',
      host: 'aws-0-us-west-2.pooler.supabase.com',
      port: 5432,
      database: 'postgres',
      user: `postgres.${PROJECT_REF}`,
      password: DB_PASSWORD,
      ssl: { rejectUnauthorized: false }
    }
  ];

  for (const config of configs) {
    console.log(`\nTrying ${config.label}...`);
    const client = new Client(config);
    try {
      await client.connect();
      console.log('Connected!');

      for (const sql of SQL_STMTS) {
        console.log('Running:', sql);
        const r = await client.query(sql);
        console.log('Result:', r.command);
      }

      // Verify
      const verify = await client.query(VERIFY_SQL);
      console.log('Verification:', JSON.stringify(verify.rows));

      await client.end();
      return {
        success: true,
        method: config.label,
        columns: verify.rows
      };
    } catch (e) {
      console.log(`${config.label} error:`, e.message);
      await client.end().catch(() => {});
    }
  }

  return { success: false, reason: 'all_connection_methods_failed' };
}

run().then(r => {
  console.log('\n=== MIGRATION RESULT ===');
  console.log(JSON.stringify(r, null, 2));
}).catch(e => {
  console.error('Fatal:', e);
  process.exit(1);
});
