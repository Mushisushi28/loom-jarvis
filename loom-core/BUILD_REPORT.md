# BUILT

- `C:\Users\isaac\.loom\bin\loom.cmd`
- `C:\Users\isaac\.loom\bin\loom`
- `C:\Users\isaac\.loom\loom-core\runtime.mjs`
- `C:\Users\isaac\.loom\loom-core\manifest.json`
- `C:\Users\isaac\.loom\loom-core\logs\`
- `C:\Users\isaac\.loom\loom-core\state\`

Registered subsystems: `8`

# VERIFIED

## 1. `cd C:\Users\isaac\.loom\bin && .\loom.cmd version`

```text
0.1.0
```

## 2. `.\loom.cmd help`

```text
Usage:
  loom start [--all|<subsystem>]
  loom stop [--all|<subsystem>]
  loom restart [--all|<subsystem>]
  loom status
  loom logs [<subsystem>] [--tail N] [--follow]
  loom doctor [--install-task] [--install-path]
  loom version
  loom help

Exit codes:
  0 success
  1 user error
  2 infrastructure error
  3 subsystem failure
```

## 3. `.\loom.cmd status`

```text
SUBSYSTEM       LAYER      STATUS   UPTIME  LAST LOG LINE
proxy           loom-exec  running  --      (no log)
proxy-watchdog  loom-core  stopped  --      (no log)
scheduler       loom-core  stopped  --      (no log)
channels        loom-io    missing  --      (not installed)
heartbeat       loom-core  stopped  --      (no log)
soft-restart    loom-core  stopped  --      (no log)
chrome-bridge   loom-io    stopped  --      (no log)
mp-jobs         loom-exec  running  --      (no log)
EXITCODE:3
```

## 4. `.\loom.cmd doctor`

```text
CHECK                  RESULT  DETAIL
manifest-valid         PASS    ok
log-dir-writable       PASS    ok
state-dir-writable     PASS    ok
path-installed         WARN    PATH not updated; run 'loom doctor --install-path' or use C:/Users/isaac/.loom/bin/loom.cmd
scheduled-task         WARN    Loom Process Manager not installed
entry:proxy            PASS    C:/Users/isaac/.claude/multi-provider/server.mjs
health:proxy           PASS    HTTP 200
entry:proxy-watchdog   PASS    C:/Users/isaac/.claude/multi-provider/proxy-watchdog.mjs
health:proxy-watchdog  WARN    pid 26852 dead
entry:scheduler        PASS    C:/Users/isaac/.claude/loom/loom-tick.ps1
health:scheduler       WARN    missing file: C:/Users/isaac/.claude/loom/state/last_tick.txt
entry:channels         WARN    not yet installed
health:channels        WARN    not yet installed
entry:heartbeat        PASS    C:/Users/isaac/JARVIS/supervisor/heartbeat/heartbeat.js
health:heartbeat       WARN    missing file: C:/Users/isaac/.loom/loom-core/logs/heartbeat.log
entry:soft-restart     PASS    C:/Users/isaac/.loom/loom-core/restart/driver.mjs
health:soft-restart    WARN    missing file: C:/Users/isaac/.loom/loom-core/restart/state/soft-restart.flag
entry:chrome-bridge    PASS    C:/Users/isaac/.loom/chrome/mcp-server/server.mjs
health:chrome-bridge   WARN    no pid source
entry:mp-jobs          PASS    C:/Users/isaac/.claude/multi-provider/job-runner.mjs
health:mp-jobs         PASS    file present: C:/Users/isaac/.claude/multi-provider/job-runner.mjs
```

## 5. `node C:\Users\isaac\.loom\loom-core\runtime.mjs --help`

```text
Usage:
  loom start [--all|<subsystem>]
  loom stop [--all|<subsystem>]
  loom restart [--all|<subsystem>]
  loom status
  loom logs [<subsystem>] [--tail N] [--follow]
  loom doctor [--install-task] [--install-path]
  loom version
  loom help

Exit codes:
  0 success
  1 user error
  2 infrastructure error
  3 subsystem failure
```

## 6. `node -e "JSON.parse(require('fs').readFileSync('C:/Users/isaac/.loom/loom-core/manifest.json'))"`

```text
(no output; exit 0)
```

## 7. Log dir writable

```text
LOG_DIR_WRITABLE
```

# NOT-INSTALLED-SUBSYSTEMS

- `channels`
  - Expected path `C:/Users/isaac/.loom/loom-io/channel/server.mjs` was not present at packaging time.
  - Manifest status is `not-yet-installed`.

# COORDINATION-NOTES

- `proxy-watchdog`
  - Registered against `C:/Users/isaac/.claude/multi-provider/proxy-watchdog.mjs`.
  - Notes reference in-flight job `ab96afc9f4d9d0dad`.
  - Runtime does not replace the watchdog implementation.
- `soft-restart`
  - Registered against `C:/Users/isaac/.loom/loom-core/restart/driver.mjs`.
  - Notes reference in-flight job `a616353370abb916f`.
  - Runtime treats it as `on-demand`, not always-on.
- `channels`
  - Reserved in the manifest with `status=not-yet-installed`.
  - Notes reference in-flight job `a678af4fa8e889b8c`.
- `scheduler`
  - Runtime references `C:/Users/isaac/.claude/loom/loom-tick.ps1` only.
  - Existing scheduled-task enumeration was blocked in this session, so the manifest notes that the task name remains unconfirmed.
- `chrome-bridge`
  - Actual implementation exists at `C:/Users/isaac/.loom/chrome/...`, not under the canonical `loom-io/chrome` location.
  - Runtime registers the existing implementation without moving files.
- `proxy`
  - Requested `C:/Users/isaac/JARVIS/multi-provider-proxy/server.mjs` path was not present.
  - Runtime registers the active current implementation confirmed under `C:/Users/isaac/.claude/multi-provider/server.mjs`.

# NEXT-STEPS

- Run `C:\Users\isaac\.loom\bin\loom.cmd doctor --install-path` to add `C:\Users\isaac\.loom\bin` to the user PATH.
- Run `C:\Users\isaac\.loom\bin\loom.cmd doctor --install-task` to create the `Loom Process Manager` scheduled task.
- After the channels job lands, update the manifest entry from `not-yet-installed` to `installed` and rerun `loom doctor`.
- Once the proxy watchdog and scheduler task names are observable, convert those entries to `task` mode if you want Loom to start them strictly via scheduled-task calls rather than direct process launch.
