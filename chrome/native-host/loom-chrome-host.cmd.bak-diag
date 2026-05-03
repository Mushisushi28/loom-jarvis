@echo off
REM Loom Chrome native host launcher
REM Chrome calls this with --parent-window=<HWND> + extension origin args.
REM We forward those to the Node bridge over stdio.
REM Using absolute node path because Chrome strips PATH when spawning native hosts.
"C:\Program Files\nodejs\node.exe" "C:\Users\isaac\.loom\chrome\native-host\loom-bridge.mjs" %*
