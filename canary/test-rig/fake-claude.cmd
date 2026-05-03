@echo off
REM fake-claude.cmd - stub for canary supervisor stress testing
REM Logs args, optionally writes pending-restart.json to trigger soft-restart

set "LOGFILE=C:\Users\isaac\.loom\canary\test-rig\fake-claude-invocations.log"
set "RESTARTDIR=C:\Users\isaac\.loom\canary\jarvis-clone\restart"
set "PENDINGFILE=%RESTARTDIR%\pending-restart.json"
set "COUNTERFILE=C:\Users\isaac\.loom\canary\test-rig\restart-counter.txt"
set "MAXRESTARTS=5"

REM Log invocation with timestamp and all args
echo [%DATE% %TIME%] fake-claude invoked with args: %* >> "%LOGFILE%"

REM Read counter
set COUNTER=0
if exist "%COUNTERFILE%" (
    set /p COUNTER=<"%COUNTERFILE%"
)

REM Increment counter
set /a COUNTER=%COUNTER%+1
echo %COUNTER% > "%COUNTERFILE%"
echo [%DATE% %TIME%] iteration counter=%COUNTER% >> "%LOGFILE%"

REM Simulate short work
ping 127.0.0.1 -n 2 >nul

REM If under max restarts, write pending-restart.json to trigger soft-restart
if %COUNTER% LSS %MAXRESTARTS% (
    set "SESSIONID=sess_stress_%COUNTER%_%RANDOM%"
    echo [%DATE% %TIME%] writing pending-restart.json sessionId=!SESSIONID! >> "%LOGFILE%"
    (
        echo {
        echo   "sessionId": "sess_stress_%COUNTER%",
        echo   "reason": "stress-test-iter-%COUNTER%",
        echo   "handoffId": "stress-%COUNTER%",
        echo   "ts": "%DATE% %TIME%"
        echo }
    ) > "%PENDINGFILE%"
    echo [%DATE% %TIME%] pending-restart.json written >> "%LOGFILE%"
    exit /b 0
)

REM Last iteration: exit cleanly without writing pending-restart (no more loops)
echo [%DATE% %TIME%] final iteration - no pending-restart written, exiting cleanly >> "%LOGFILE%"
exit /b 0
