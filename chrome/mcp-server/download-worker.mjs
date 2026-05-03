import fs from 'fs';
import { spawn } from 'child_process';
import { dirname } from 'path';

const ARCHIVE_ROOT = 'C:\\Users\\isaac\\Downloads\\committedcoaches-archive';
const YTDLP = `${ARCHIVE_ROOT}\\bin\\yt-dlp.exe`;

const modules = JSON.parse(fs.readFileSync('/tmp/batch16-23.json', 'utf8'));

const results = [];
let totalVideos = 0;
let totalBytes = 0;

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function downloadM3U8(m3u8Url, outputDir, filename) {
  const fullPath = `${outputDir}\\${filename}.mp4`;

  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP, [
      '-o', fullPath,
      m3u8Url
    ], {
      windowsHide: true,
      stdio: 'pipe'
    });

    let stderr = '';
    proc.stderr.on('data', d => stderr += d.toString());

    proc.on('close', code => {
      if (code === 0 && fs.existsSync(fullPath)) {
        const size = fs.statSync(fullPath).size;
        resolve({ path: fullPath, bytes: size });
      } else {
        reject(new Error(`yt-dlp exit ${code}: ${stderr}`));
      }
    });
  });
}

async function processModule(mod, tabId, loomChrome) {
  const outputDir = `${ARCHIVE_ROOT}\\${mod.videoDir}`;

  // Check if already downloaded
  if (fs.existsSync(outputDir)) {
    const files = fs.readdirSync(outputDir);
    const largeFiles = files.filter(f => {
      const stat = fs.statSync(`${outputDir}\\${f}`);
      return stat.size > 100 * 1024;
    });
    if (largeFiles.length > 0) {
      results.push(`${mod.slug}: skipped (${largeFiles.length} existing)`);
      return;
    }
  }

  // Ensure output dir
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Navigate
  await loomChrome.navigate(tabId, mod.url);
  await sleep(8000);

  // Clear resource timings
  await loomChrome.jsExec(tabId, 'performance.clearResourceTimings()');

  // Trigger video play (click play button if exists)
  try {
    await loomChrome.jsExec(tabId, `
      const playBtn = document.querySelector('button[aria-label*="play"], video');
      if (playBtn) playBtn.click();
    `);
  } catch {}

  await sleep(8000);

  // Extract m3u8 URLs
  const m3u8s = await loomChrome.jsExec(tabId, `
    performance.getEntriesByType('resource')
      .filter(e => e.name.includes('.m3u8'))
      .map(e => e.name)
  `);

  if (!m3u8s || m3u8s.length === 0) {
    results.push(`${mod.slug}: no videos found`);
    return;
  }

  // Download each
  let modBytes = 0;
  for (let i = 0; i < m3u8s.length; i++) {
    try {
      const { bytes } = await downloadM3U8(m3u8s[i], outputDir, `video-${i}`);
      modBytes += bytes;
      totalVideos++;
    } catch (err) {
      results.push(`${mod.slug}: video ${i} failed - ${err.message}`);
    }
  }

  totalBytes += modBytes;
  results.push(`${mod.slug}: ${m3u8s.length} videos, ${(modBytes / 1024 / 1024).toFixed(1)}MB`);
}

// Mock loom-chrome interface (will be replaced by actual calls in orchestrator)
const loomChrome = {
  navigate: async (tabId, url) => {
    console.log(`NAVIGATE:${tabId}:${url}`);
  },
  jsExec: async (tabId, code) => {
    console.log(`JSEXEC:${tabId}:${code.slice(0, 50)}`);
    return [];
  }
};

// Sequential processing
(async () => {
  const TAB_ID = parseInt(process.argv[2]);

  for (const mod of modules) {
    await processModule(mod, TAB_ID, loomChrome);
  }

  console.log('\n=== FINAL REPORT ===');
  results.forEach(r => console.log(r));
  console.log(`Total: ${totalVideos} videos, ${(totalBytes / 1024 / 1024).toFixed(1)}MB`);
})();
