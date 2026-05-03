#!/usr/bin/env node
// loom-supabase-poll.js
// Poll Supabase loom_messages table for unfired rows addressed to this agent.
// Marks them fired=true on read and prints them as JSON lines on stdout for
// loom-tick.ps1 to deliver locally.
//
// Usage:
//   node loom-supabase-poll.js [--agent jarvis] [--mark]
//
// Env required:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//
// Exit codes:
//   0  ok (zero or more rows printed)
//   2  config error
//   3  network / api error

const { createClient } = require('@supabase/supabase-js');

const args = process.argv.slice(2);
let agent = 'jarvis';
let doMark = true;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--agent' && args[i + 1]) { agent = args[++i]; }
  else if (args[i] === '--no-mark') { doMark = false; }
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('CONFIG_MISSING: need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in env');
  process.exit(2);
}

const sb = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false }
});

(async () => {
  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await sb
      .from('loom_messages')
      .select('*')
      .eq('to_agent', agent)
      .eq('fired', false)
      .lte('fire_at', nowIso)
      .order('fire_at', { ascending: true })
      .limit(50);

    if (error) {
      console.error('FETCH_ERR: ' + error.message);
      process.exit(3);
    }
    if (!data || data.length === 0) {
      process.exit(0);
    }

    if (doMark) {
      const ids = data.map(r => r.id);
      const { error: upErr } = await sb
        .from('loom_messages')
        .update({ fired: true, fired_at: new Date().toISOString() })
        .in('id', ids);
      if (upErr) {
        console.error('MARK_ERR: ' + upErr.message);
        process.exit(3);
      }
    }

    for (const row of data) {
      process.stdout.write(JSON.stringify(row) + '\n');
    }
    process.exit(0);
  } catch (e) {
    console.error('EXC: ' + (e && e.message ? e.message : String(e)));
    process.exit(3);
  }
})();
