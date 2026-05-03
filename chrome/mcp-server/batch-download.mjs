import fs from 'fs';
import { spawn } from 'child_process';

const TAB_ID = 451662846;
const ARCHIVE_ROOT = 'C:\\Users\\isaac\\Downloads\\committedcoaches-archive';
const YTDLP = `${ARCHIVE_ROOT}\\bin\\yt-dlp.exe`;

const modules = JSON.parse(fs.readFileSync(`${ARCHIVE_ROOT}\\modules-to-scrape.json`, 'utf8')).slice(16, 24);

const results = [];
let totalVideos = 0;
let totalBytes = 0;

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function downloadVideo(m3u8Url, outputPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP, ['-o', outputPath, m3u8Url], { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', d => stderr += d);
    proc.on('close', code => {
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve(fs.statSync(outputPath).size);
      } else {
        reject(new Error(`exit ${code}`));
      }
    });
  });
}

// Output commands for manual execution via loom-chrome MCP
for (let i = 0; i < modules.length; i++) {
  const mod = modules[i];
  const slug = mod.slug;
  const url = mod.url;
  const outDir = `${ARCHIVE_ROOT}\\${mod.videoDir}`;

  console.log(`\n# Module ${16+i}: ${slug}`);
  console.log(`NAVIGATE:${url}`);
  console.log(`SLEEP:8000`);
  console.log(`JSEXEC:performance.clearResourceTimings(); document.querySelector('video, button[aria-label*="play"]')?.click(); 'ok'`);
  console.log(`SLEEP:10000`);
  console.log(`JSEXEC_CAPTURE:performance.getEntriesByType('resource').filter(e => e.name.includes('.m3u8')).map(e => e.name)`);
  console.log(`DOWNLOAD:${outDir}\\video-0.mp4`);
}
