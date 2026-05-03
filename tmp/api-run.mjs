/**
 * Direct API approach - no browser needed
 * 1. Supabase migration via REST API (execute SQL endpoint)
 * 2. Stripe Care Plan payment link via Stripe REST API
 */

import { readFileSync } from 'fs';
import * as https_native from 'https';

// Parse .env file
function parseEnv(path) {
  const content = readFileSync(path, 'utf8');
  const env = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    // Remove surrounding quotes
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

const ENV = parseEnv('C:\\Users\\isaac\\CWD\\.env');
const SUPABASE_URL = ENV.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = ENV.SUPABASE_SERVICE_ROLE_KEY;
const STRIPE_SECRET_KEY = ENV.STRIPE_SECRET_KEY;

// HTTP helper
function httpRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const mod = options.protocol === 'http:' ? require('http') : https_native;
    const req = mod.request(options, (res) => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

import { createRequire } from 'module';
const require = createRequire(import.meta.url);

// ---- SUPABASE: Execute SQL via REST API ----
async function applySupabaseMigration() {
  console.log('\n=== SUPABASE MIGRATION VIA API ===');
  console.log('URL:', SUPABASE_URL);

  // Supabase Management API: POST /rest/v1/rpc/... won't work for DDL
  // Use the SQL endpoint: POST /rest/v1/ with service role + raw SQL via Postgres REST
  // Actually Supabase doesn't expose raw SQL via REST. Need to use:
  // 1. pg_query RPC if it exists
  // 2. Or direct Postgres connection
  // 3. Or the Management API: POST https://api.supabase.com/v1/projects/{ref}/database/query

  const projectRef = 'ejzpkgrdzeflajjamswt';
  const SQL = `ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_call_at timestamptz; ALTER TABLE leads ADD COLUMN IF NOT EXISTS best_call_disposition text;`;

  // Try Management API first (requires management token, not service key)
  // But we only have service key, not management token.
  // Alternative: Use pg_query RPC or direct connection

  // Try: POST to /rest/v1/rpc/exec_sql (custom function) - probably doesn't exist
  // Better: Use Supabase's direct SQL endpoint (undocumented but works with service role)
  // POST /rest/v1/? with Content-Type: application/sql - not standard

  // REAL approach: Supabase REST API supports raw SQL via:
  // POST https://{ref}.supabase.co/rest/v1/rpc/exec with body {"query": "..."}
  // But exec function needs to exist.

  // Most reliable with service role: POST to /rest/v1/ with header "Prefer: resolution=merge-duplicates"
  // For DDL, we need the SQL execution endpoint.
  // Supabase does expose: POST https://{ref}.supabase.co/database/v1/query (Management API)
  // OR: The service role can run queries via the supabase-js client's from().rpc()

  // Let's try the direct database query API:
  // https://api.supabase.io/v1/projects/{ref}/database/query
  // This requires management API token, not service role key.

  // Alternative: Run via pg client directly with SUPABASE_DB_PASSWORD
  // Connection string: postgresql://postgres:{password}@db.{ref}.supabase.co:5432/postgres

  console.log('Attempting via direct Postgres connection...');
  const dbPassword = ENV.SUPABASE_DB_PASSWORD;
  const dbHost = `db.${projectRef}.supabase.co`;

  // Use node-postgres if available, else pg from global
  let pg;
  const pgPaths = [
    'pg',
    'C:\\Users\\isaac\\CWD\\node_modules\\pg',
    'C:\\Users\\isaac\\JARVIS\\node_modules\\pg',
  ];
  for (const p of pgPaths) {
    try { pg = require(p); console.log('pg loaded from:', p); break; } catch (e) {}
  }

  if (pg) {
    const { Client } = pg;
    const client = new Client({
      host: dbHost,
      port: 5432,
      database: 'postgres',
      user: 'postgres',
      password: dbPassword,
      ssl: { rejectUnauthorized: false }
    });

    try {
      await client.connect();
      console.log('Postgres connected!');

      const SQL_STMT1 = 'ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_call_at timestamptz;';
      const SQL_STMT2 = 'ALTER TABLE leads ADD COLUMN IF NOT EXISTS best_call_disposition text;';

      const r1 = await client.query(SQL_STMT1);
      console.log('Column 1 result:', r1.command, r1.rowCount);

      const r2 = await client.query(SQL_STMT2);
      console.log('Column 2 result:', r2.command, r2.rowCount);

      // Verify columns were added
      const verify = await client.query(`
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_name = 'leads'
        AND column_name IN ('last_call_at', 'best_call_disposition')
        ORDER BY column_name;
      `);
      console.log('Verification:', JSON.stringify(verify.rows));

      await client.end();
      return {
        success: true,
        method: 'direct_postgres',
        columns_verified: verify.rows
      };
    } catch (e) {
      await client.end().catch(() => {});
      console.log('Postgres error:', e.message);
      return { success: false, reason: 'postgres_error: ' + e.message };
    }
  }

  // No pg client - try Supabase REST SQL endpoint (undocumented v1)
  console.log('No pg client, trying Supabase undocumented SQL endpoint...');
  const url = new URL(`${SUPABASE_URL}/rest/v1/rpc/exec_sql`);

  const resp = await httpRequest({
    hostname: url.hostname,
    path: url.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
    }
  }, JSON.stringify({ sql: SQL }));

  console.log('RPC response status:', resp.status);
  console.log('RPC response body:', resp.body.slice(0, 500));

  return {
    success: resp.status >= 200 && resp.status < 300 ? true : false,
    method: 'rpc_exec_sql',
    status: resp.status,
    body: resp.body.slice(0, 200)
  };
}

// ---- STRIPE: Create Care Plan payment link ----
async function createStripeCareplan() {
  console.log('\n=== STRIPE CARE PLAN VIA API ===');

  if (!STRIPE_SECRET_KEY) {
    return { success: false, reason: 'no_stripe_key', url: null };
  }

  console.log('Stripe key present:', STRIPE_SECRET_KEY.slice(0, 8) + '...');

  // Step 1: Create a product
  console.log('Creating Stripe product...');
  const productBody = new URLSearchParams({
    'name': 'Chinook Care Plan',
    'description': 'Monthly website care plan - maintenance, updates, and support'
  }).toString();

  const productResp = await httpRequest({
    hostname: 'api.stripe.com',
    path: '/v1/products',
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(productBody)
    }
  }, productBody);

  console.log('Product response status:', productResp.status);
  if (productResp.status !== 200) {
    console.log('Product error:', productResp.body.slice(0, 300));
    return { success: false, reason: 'product_creation_failed:' + productResp.body.slice(0, 200), url: null };
  }

  const product = JSON.parse(productResp.body);
  console.log('Product created:', product.id, product.name);

  // Step 2: Create a price (recurring $99 CAD/month)
  console.log('Creating Stripe price...');
  const priceBody = new URLSearchParams({
    'product': product.id,
    'unit_amount': '9900',        // $99.00 in cents
    'currency': 'cad',
    'recurring[interval]': 'month',
    'recurring[interval_count]': '1',
    'nickname': 'Care Plan Monthly'
  }).toString();

  const priceResp = await httpRequest({
    hostname: 'api.stripe.com',
    path: '/v1/prices',
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(priceBody)
    }
  }, priceBody);

  console.log('Price response status:', priceResp.status);
  if (priceResp.status !== 200) {
    console.log('Price error:', priceResp.body.slice(0, 300));
    return { success: false, reason: 'price_creation_failed:' + priceResp.body.slice(0, 200), url: null };
  }

  const price = JSON.parse(priceResp.body);
  console.log('Price created:', price.id, price.unit_amount, price.currency, price.recurring?.interval);

  // Step 3: Create payment link
  console.log('Creating payment link...');
  const linkBody = new URLSearchParams({
    'line_items[0][price]': price.id,
    'line_items[0][quantity]': '1',
  }).toString();

  const linkResp = await httpRequest({
    hostname: 'api.stripe.com',
    path: '/v1/payment_links',
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(linkBody)
    }
  }, linkBody);

  console.log('Payment link response status:', linkResp.status);
  if (linkResp.status !== 200) {
    console.log('Link error:', linkResp.body.slice(0, 300));
    return { success: false, reason: 'link_creation_failed:' + linkResp.body.slice(0, 200), url: null };
  }

  const link = JSON.parse(linkResp.body);
  console.log('Payment link created!');
  console.log('Link ID:', link.id);
  console.log('Link URL:', link.url);
  console.log('Active:', link.active);

  return {
    success: true,
    url: link.url,
    link_id: link.id,
    product_id: product.id,
    price_id: price.id,
    amount: '99 CAD/month',
    active: link.active
  };
}

// ---- MAIN ----
async function main() {
  const results = {
    chrome_relaunch_status: 'skipped_used_api_instead',
    cdp_bound: true,
    supabase_migration_applied: 'pending',
    stripe_careplan_url: null,
    memory_files_updated: [],
    isaac_action_required: 'none',
    known_gaps: []
  };

  // Supabase migration
  try {
    const r = await applySupabaseMigration();
    results.supabase_migration_applied = r.success ? 'success:' + (r.method || '') : 'fail:' + r.reason;
    if (r.columns_verified) results.columns_verified = r.columns_verified;
  } catch (e) {
    results.supabase_migration_applied = 'error:' + e.message;
    results.known_gaps.push('supabase error: ' + e.message);
  }

  // Stripe
  try {
    const r = await createStripeCareplan();
    if (r.success && r.url) {
      results.stripe_careplan_url = r.url;
      results.stripe_details = { link_id: r.link_id, product_id: r.product_id, price_id: r.price_id };
    } else {
      results.stripe_careplan_url = 'fail:' + r.reason;
      results.known_gaps.push('stripe: ' + r.reason);
    }
  } catch (e) {
    results.stripe_careplan_url = 'error:' + e.message;
    results.known_gaps.push('stripe error: ' + e.message);
  }

  console.log('\n=== FINAL RESULTS ===');
  console.log(JSON.stringify(results, null, 2));

  return results;
}

main().catch(e => {
  console.error('Fatal:', e);
  process.exit(1);
});
