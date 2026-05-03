#!/usr/bin/env node
// cron-next.js — PowerShell/bash helper that returns the next ISO occurrence
// of a cron expression after a given anchor time.
//
// Usage:
//   node cron-next.js "<cron-expression>" [anchorISO]
//
// Examples:
//   node cron-next.js "*/5 * * * *"
//   node cron-next.js "0 9 * * 1-5" "2026-04-28T08:00:00-06:00"
//
// Output: a single line, ISO 8601 with offset (local timezone of this host).
//
// Errors -> prints "ERR: <reason>" to stderr and exits 1.
//
// Also accepts the convenience syntaxes:
//   "every 5m" / "every 30s" / "every 2h" / "every 1d"
'use strict';

const { CronExpressionParser } = require('cron-parser');

function fail(msg) {
  process.stderr.write('ERR: ' + msg + '\n');
  process.exit(1);
}

const expr = process.argv[2];
if (!expr) fail('missing cron expression');

const anchor = process.argv[3] ? new Date(process.argv[3]) : new Date();
if (isNaN(anchor.getTime())) fail('bad anchor: ' + process.argv[3]);

// Convenience: "every Ns/Nm/Nh/Nd"
const easy = /^every\s+(\d+)\s*([smhd])$/i.exec(expr);
if (easy) {
  const n = parseInt(easy[1], 10);
  const unit = easy[2].toLowerCase();
  const ms = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit] * n;
  const next = new Date(anchor.getTime() + ms);
  process.stdout.write(toLocalIso(next) + '\n');
  process.exit(0);
}

try {
  const it = CronExpressionParser.parse(expr, { currentDate: anchor });
  const nx = it.next().toDate();
  process.stdout.write(toLocalIso(nx) + '\n');
} catch (e) {
  fail('cron parse failed: ' + (e && e.message ? e.message : String(e)));
}

function toLocalIso(d) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  const oh = pad(Math.floor(abs / 60));
  const om = pad(abs % 60);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
       + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
       + '.' + pad(d.getMilliseconds(), 3) + '0000'
       + sign + oh + ':' + om;
}