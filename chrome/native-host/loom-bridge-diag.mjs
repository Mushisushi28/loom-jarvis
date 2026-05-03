import { appendFileSync, mkdirSync } from "fs";
const LOG_DIR = "C:\\Users\\isaac\\.loom\\chrome\\logs";
mkdirSync(LOG_DIR, { recursive: true });
const log = (m) => appendFileSync(LOG_DIR + "\\bridge-diag.log", new Date().toISOString() + " [pid=" + process.pid + "] " + m + "\n", "utf8");
log("boot ppid=" + process.ppid + " argv=" + JSON.stringify(process.argv.slice(2)));
let totalBytes = 0;
process.stdin.on("data", (chunk) => {
  totalBytes += chunk.length;
  log("stdin_data len=" + chunk.length + " total=" + totalBytes + " hex=" + chunk.toString("hex") + " ascii=" + JSON.stringify(chunk.toString("latin1")));
});
process.stdin.on("end", () => { log("stdin_end total=" + totalBytes); process.exit(0); });
process.stdin.on("close", () => { log("stdin_close"); });
setTimeout(() => { log("timeout_5s exiting"); process.exit(0); }, 5000);
