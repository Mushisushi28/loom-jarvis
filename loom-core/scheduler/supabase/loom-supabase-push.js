#!/usr/bin/env node
// loom-supabase-push.js
// Insert one row into Supabase loom_messages.
//
// Usage:
//   node loom-supabase-push.js \
//     --from jarvis --to m1 --content "hello" \
//     [--channel session_inbox] [--reply-to <uuid>] [--fire-at <iso>] [--id <uuid>]
//
// Echoes the inserted id on success.

const { createClient } = require('@supabase/supabase-js');

const args = process.argv.slice(2);
const opts = { channel: 'session_inbox' };
for (let i = 0; i < args.length; i++) {
  const k = args[i];
  if (k === '--from')      { opts.from_agent = args[++i]; }
  else if (k === '--to')   { opts.to_agent   = args[++i]; }
  else if (k === '--content') { opts.content = args[++i]; }
  else if (k === '--channel') { opts.channel = args[++i]; }
  else if (k === '--reply-to'){ opts.reply_to = args[++i]; }
  else if (k === '--fire-at') { opts.fire_at  = args[++i]; }
  else if (k === '--id')      { opts.id       = args[++i]; }
  else if (k === '--meta')    { opts.meta     = JSON.parse(args[++i]); }
}

if (!opts.from_agent || !opts.to_agent || !opts.content) {
  console.error('USAGE: --from <a> --to <a> --content <text> [--channel ...] [--reply-to ...] [--fire-at iso] [--meta json]');
  process.exit(2);
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('CONFIG_MISSING: need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  process.exit(2);
}

const sb = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false }
});

(async () => {
  const row = {
    from_agent: opts.from_agent,
    to_agent:   opts.to_agent,
    content:    opts.content,
    channel:    opts.channel,
  };
  if (opts.id)        row.id        = opts.id;
  if (opts.reply_to)  row.reply_to  = opts.reply_to;
  if (opts.fire_at)   row.fire_at   = opts.fire_at;
  if (opts.meta)      row.meta      = opts.meta;

  const { data, error } = await sb
    .from('loom_messages')
    .insert(row)
    .select('id')
    .single();

  if (error) {
    console.error('INSERT_ERR: ' + error.message);
    process.exit(3);
  }
  process.stdout.write(data.id + '\n');
})();
