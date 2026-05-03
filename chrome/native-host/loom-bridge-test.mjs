import { appendFileSync, mkdirSync } from "fs";
mkdirSync("C:\\Users\\isaac\\.loom\\chrome\\logs", { recursive: true });
const log = (m) => appendFileSync("C:\\Users\\isaac\\.loom\\chrome\\logs\\bridge-test.log", new Date().toISOString() + " " + m + "\n", "utf8");
log("test bridge boot, ppid=" + process.ppid + ", argv=" + JSON.stringify(process.argv.slice(2)));
process.stdin.on("data", (chunk) => {
  log("stdin data (" + chunk.length + " bytes): " + chunk.toString("hex") + " | " + JSON.stringify(chunk.toString("latin1")));
});
process.stdin.on("end", () => { log("stdin end"); process.exit(0); });
process.stdin.on("close", () => { log("stdin close"); process.exit(0); });
setTimeout(() => { log("timeout"); process.exit(0); }, 5000);
