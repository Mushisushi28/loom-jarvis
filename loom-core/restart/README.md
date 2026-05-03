# Loom Soft Restart

Three components only:

1. `state-writer.mjs`
   Writes append-only ledger events to `state\jobs.jsonl`.
2. `driver.mjs`
   Snapshots active mp jobs + orphan bare agents, writes `soft-restart.flag`, and optionally spawns `jarvis.cmd --soft`.
3. `C:\Users\isaac\.claude\hooks\loom-soft-restart-recover.mjs`
   Reads the ledger on `SessionStart`, emits one recovery channel block, and marks injected items.

Files:

- `state\jobs.jsonl`
  Append-only JSONL ledger. Event shape:
  `{"ts":"...","eventType":"active-snapshot","jobId":"...","source":"...","status":"...","meta":{...}}`
- `state\soft-restart.flag`
  Parent PID recorded by the driver.
- `watchdog.mjs`
  Detect-only by default. Writes `watchdog-detected-hang` and can call the driver with `--auto-restart`.
- `smoke-test.mjs`
  Dry-run validation harness for snapshotting + recovery idempotency.
