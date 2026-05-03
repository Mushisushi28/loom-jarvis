#!/usr/bin/env node
import { spawn } from 'child_process';
import { readFileSync, writeFileSync, statSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';

const CANVAS_TAB_ID = 451662865;
const PROFILE = "default";
const CHROME_HOST = process.env.LOOM_CHROME_HOST || "127.0.0.1:18770";
const ARCHIVE_ROOT = "C:\\Users\\isaac\\Downloads\\committedcoaches-archive";
const MANIFEST_PATH = join(ARCHIVE_ROOT, "manifest.json");
const STATS_PATH = "/tmp/cc-download-stats.json";

const stats = {
    modulesProcessed: 0,
    videosDownloaded: 0,
    totalBytes: 0,
    failed: [],
    succeeded: []
};

async function chromeRequest(endpoint, body) {
    const response = await fetch(`http://${CHROME_HOST}/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
    });
    return await response.json();
}

async function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function downloadVideo(m3u8Url, outputPath) {
    return new Promise((resolve, reject) => {
        const proc = spawn('powershell.exe', [
            '-NoProfile',
            '-WindowStyle', 'Hidden',
            '-Command',
            `Start-Process -FilePath 'yt-dlp.exe' -ArgumentList '--quiet','--no-warnings','${m3u8Url}','-o','${outputPath.replace(/\\/g, '\\\\')}' -WindowStyle Hidden -Wait`
        ], { shell: false, windowsHide: true });

        let stderr = '';
        proc.stderr.on('data', (data) => { stderr += data.toString(); });

        proc.on('close', (code) => {
            if (code === 0 && existsSync(outputPath)) {
                const size = statSync(outputPath).size;
                resolve(size);
            } else {
                reject(new Error(`yt-dlp failed: ${stderr}`));
            }
        });

        setTimeout(() => {
            proc.kill();
            reject(new Error('Download timeout'));
        }, 120000); // 2 min timeout per video
    });
}

async function processModule(moduleUrl, moduleSlug) {
    console.log(`\nProcessing: ${moduleSlug}`);
    const moduleDir = join(ARCHIVE_ROOT, moduleSlug);
    const videosDir = join(moduleDir, "videos");

    // Check if already has videos
    if (existsSync(videosDir)) {
        const files = require('fs').readdirSync(videosDir).filter(f => f.endsWith('.mp4'));
        const largeVideos = files.filter(f => {
            try {
                return statSync(join(videosDir, f)).size > 100 * 1024;
            } catch { return false; }
        });
        if (largeVideos.length > 0) {
            console.log(`  SKIP: already has ${largeVideos.length} videos`);
            return { skipped: true };
        }
    }

    // Clear performance timings
    await chromeRequest('javascript_exec', {
        profile: PROFILE,
        tabId: CANVAS_TAB_ID,
        text: "performance.clearResourceTimings(); 'cleared'"
    });

    // Navigate
    console.log(`  Navigating...`);
    await chromeRequest('navigate', {
        profile: PROFILE,
        tabId: CANVAS_TAB_ID,
        url: moduleUrl
    });
    await sleep(8000);

    // Trigger play
    console.log(`  Triggering video player...`);
    const playResult = await chromeRequest('javascript_exec', {
        profile: PROFILE,
        tabId: CANVAS_TAB_ID,
        text: "(async()=>{ for(const v of document.querySelectorAll('video')){ try{ await v.play(); v.pause(); }catch(e){} } return document.querySelectorAll('video').length; })()"
    });
    console.log(`  Video elements found: ${playResult.result || 0}`);
    await sleep(8000);

    // Extract m3u8 URLs
    const m3u8Result = await chromeRequest('javascript_exec', {
        profile: PROFILE,
        tabId: CANVAS_TAB_ID,
        text: "performance.getEntriesByType('resource').filter(r=>r.name.includes('.m3u8')).map(r=>r.name)"
    });

    const m3u8Urls = m3u8Result.result || [];
    if (m3u8Urls.length === 0) {
        console.log(`  FAIL: No m3u8 URLs detected`);
        return { failed: true };
    }

    console.log(`  Found ${m3u8Urls.length} m3u8 URLs`);

    // Download videos
    mkdirSync(videosDir, { recursive: true });
    let downloadedCount = 0;
    let downloadedBytes = 0;

    for (let i = 0; i < m3u8Urls.length; i++) {
        const m3u8Url = m3u8Urls[i];
        const outputPath = join(videosDir, `video-${i + 1}.mp4`);
        console.log(`  Downloading video ${i + 1}/${m3u8Urls.length}...`);

        try {
            const size = await downloadVideo(m3u8Url, outputPath);
            console.log(`    Downloaded ${(size / 1024 / 1024).toFixed(2)} MB`);
            downloadedCount++;
            downloadedBytes += size;
        } catch (err) {
            console.log(`    Download failed: ${err.message}`);
        }
    }

    stats.videosDownloaded += downloadedCount;
    stats.totalBytes += downloadedBytes;

    return { succeeded: true, videoCount: downloadedCount, bytes: downloadedBytes };
}

async function main() {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    const pendingModules = readFileSync('C:\\Users\\isaac\\AppData\\Local\\Temp\\pending-modules.txt', 'utf8')
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 15); // Process first 15 modules (budget limit)

    console.log(`=== CC Video Download Batch ===`);
    console.log(`Modules to process: ${pendingModules.length}`);

    for (const slug of pendingModules) {
        // Find module URL from manifest
        let moduleUrl = null;
        for (const course of manifest.courses) {
            for (const category of course.categories) {
                for (const module of category.modules) {
                    if (module.module_slug === slug) {
                        moduleUrl = module.module_url;
                        break;
                    }
                }
                if (moduleUrl) break;
            }
            if (moduleUrl) break;
        }

        if (!moduleUrl) {
            console.log(`\nSKIP: ${slug} (not found in manifest)`);
            continue;
        }

        try {
            const result = await processModule(moduleUrl, slug);
            stats.modulesProcessed++;

            if (result.skipped) {
                // Already had videos, don't count as success or failure
            } else if (result.succeeded) {
                stats.succeeded.push(slug);
            } else if (result.failed) {
                stats.failed.push(slug);
            }
        } catch (err) {
            console.error(`ERROR processing ${slug}: ${err.message}`);
            stats.failed.push(slug);
            stats.modulesProcessed++;
        }
    }

    // Write stats
    writeFileSync(STATS_PATH, JSON.stringify(stats, null, 2));

    console.log(`\n=== Summary ===`);
    console.log(`Modules processed: ${stats.modulesProcessed}`);
    console.log(`Videos downloaded: ${stats.videosDownloaded}`);
    console.log(`Total size: ${(stats.totalBytes / 1024 / 1024).toFixed(2)} MB`);
    console.log(`Succeeded: ${stats.succeeded.length}`);
    console.log(`Failed: ${stats.failed.length}`);
    if (stats.failed.length > 0) {
        console.log(`Failed modules: ${stats.failed.join(', ')}`);
    }
}

main().catch(console.error);
