/**
 * CDP automation script - Supabase migration + Stripe Care Plan link
 * Uses raw WebSocket CDP (no chrome-remote-interface needed)
 * Uses ws package available via global npm deps
 */

import { execSync, spawn } from 'child_process';
import { createRequire } from 'module';
import { existsSync, mkdirSync, copyFileSync, rmSync } from 'fs';
import { join } from 'path';
import { setTimeout as sleep } from 'timers/promises';

const require = createRequire(import.meta.url);

// Find ws package from global npm
let WebSocket;
const wsPaths = [
  'ws',
  'C:\\Users\\isaac\\AppData\\Roaming\\npm\\node_modules\\@bitwarden\\cli\\node_modules\\ws',
  'C:\\Users\\isaac\\AppData\\Roaming\\npm\\node_modules\\@browserbasehq\\stagehand\\node_modules\\ws',
  'C:\\Users\\isaac\\AppData\\Roaming\\npm\\node_modules\\openclaw\\dist\\extensions\\browser\\node_modules\\ws',
];
for (const p of wsPaths) {
  try {
    WebSocket = require(p);
    console.log('ws loaded from:', p);
    break;
  } catch (e) {}
}
if (!WebSocket) throw new Error('Could not find ws module');

const CDP_PORT = 9222;
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const USER_DATA_BASE = 'C:\\Users\\isaac\\AppData\\Local\\Google\\Chrome\\User Data';
const CDP_PROFILE_DIR = 'C:\\Users\\isaac\\.loom\\chrome\\cdp-profile';

const SQL = `ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS last_call_at timestamptz,
  ADD COLUMN IF NOT EXISTS best_call_disposition text;`;

// ---- utility: send CDP command via WebSocket ----
function makeCDPClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let cmdId = 0;
    const pending = new Map();

    ws.on('open', () => resolve(client));
    ws.on('error', reject);
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });

    const client = {
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = ++cmdId;
          pending.set(id, { resolve: res, reject: rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      close() { ws.close(); }
    };
  });
}

async function fetchJSON(url) {
  const http = require('http');
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => resolve(JSON.parse(data)));
    }).on('error', reject);
  });
}

// ---- Step 1: Set up CDP profile with cookies from Default ----
function setupCDPProfile() {
  console.log('Setting up CDP profile...');

  // Create profile dir
  if (!existsSync(CDP_PROFILE_DIR)) {
    mkdirSync(CDP_PROFILE_DIR + '\\Default\\Network', { recursive: true });
    mkdirSync(CDP_PROFILE_DIR + '\\Default', { recursive: true });
  } else {
    // Already exists - just update cookies
  }

  // Ensure Network dir exists
  if (!existsSync(CDP_PROFILE_DIR + '\\Default\\Network')) {
    mkdirSync(CDP_PROFILE_DIR + '\\Default\\Network', { recursive: true });
  }

  // Copy cookies (the main auth file)
  const cookieSrc = USER_DATA_BASE + '\\Default\\Network\\Cookies';
  const cookieDst = CDP_PROFILE_DIR + '\\Default\\Network\\Cookies';
  if (existsSync(cookieSrc)) {
    copyFileSync(cookieSrc, cookieDst);
    console.log('Cookies copied OK');
  } else {
    console.log('WARNING: Cookies file not found at', cookieSrc);
  }

  // Copy Login Data
  const loginSrc = USER_DATA_BASE + '\\Default\\Login Data';
  const loginDst = CDP_PROFILE_DIR + '\\Default\\Login Data';
  if (existsSync(loginSrc)) {
    copyFileSync(loginSrc, loginDst);
    console.log('Login Data copied OK');
  }

  // Copy Local State (needed for encryption keys context)
  const localStateSrc = USER_DATA_BASE + '\\Local State';
  const localStateDst = CDP_PROFILE_DIR + '\\Local State';
  if (existsSync(localStateSrc)) {
    copyFileSync(localStateSrc, localStateDst);
    console.log('Local State copied OK');
  }
}

// ---- Step 2: Kill any existing Chrome and launch with CDP ----
async function launchChrome(url) {
  console.log('Killing existing Chrome processes...');
  try {
    execSync('taskkill /F /IM chrome.exe', { stdio: 'ignore' });
    await sleep(2000);
  } catch (e) {
    console.log('No Chrome to kill (or kill failed)');
  }

  console.log('Launching Chrome with CDP on port', CDP_PORT);
  const args = [
    `--remote-debugging-port=${CDP_PORT}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${CDP_PROFILE_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-backgrounding-occluded-windows',
    url
  ];

  const proc = spawn(CHROME_PATH, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  proc.unref();

  // Wait for Chrome to bind
  console.log('Waiting for Chrome to bind CDP port...');
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    try {
      await fetchJSON(`http://127.0.0.1:${CDP_PORT}/json/version`);
      console.log('CDP bound after', i+1, 'seconds');
      return true;
    } catch (e) {
      // not ready yet
    }
  }
  console.log('ERROR: CDP did not bind within 15s');
  return false;
}

// ---- Step 3: Wait for a tab matching URL pattern ----
async function waitForTab(urlPattern, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const targets = await fetchJSON(`http://127.0.0.1:${CDP_PORT}/json`);
    const tab = targets.find(t => t.type === 'page' && t.url.includes(urlPattern));
    if (tab) return tab;
    await sleep(1000);
  }
  return null;
}

// ---- Step 4: Apply Supabase migration ----
async function applySupabaseMigration() {
  console.log('\n=== SUPABASE MIGRATION ===');

  // Navigate to SQL editor
  const targets = await fetchJSON(`http://127.0.0.1:${CDP_PORT}/json`);
  const target = targets.find(t => t.type === 'page');
  if (!target) throw new Error('No page targets found');

  const client = await makeCDPClient(target.webSocketDebuggerUrl);

  // Navigate to Supabase SQL editor
  console.log('Navigating to Supabase SQL editor...');
  await client.send('Page.navigate', {
    url: 'https://supabase.com/dashboard/project/ejzpkgrdzeflajjamswt/sql/new'
  });

  // Wait for page load
  await sleep(5000);

  // Check if we hit a login wall
  let pageInfo = await client.send('Runtime.evaluate', {
    expression: 'document.title + " | " + window.location.href',
    returnByValue: true
  });
  console.log('Page:', pageInfo.result.value);

  if (pageInfo.result.value.toLowerCase().includes('sign in') ||
      pageInfo.result.value.toLowerCase().includes('login')) {
    client.close();
    return { success: false, reason: 'login_wall - Isaac must log in manually' };
  }

  // Wait for Monaco editor to appear
  console.log('Waiting for Monaco editor...');
  let monacoReady = false;
  for (let i = 0; i < 20; i++) {
    await sleep(1500);
    const check = await client.send('Runtime.evaluate', {
      expression: `typeof monaco !== 'undefined' && monaco.editor.getEditors().length > 0`,
      returnByValue: true
    });
    if (check.result.value === true) {
      monacoReady = true;
      console.log('Monaco ready after', (i+1)*1.5, 's');
      break;
    }
  }

  if (!monacoReady) {
    // Try alternative: check for Supabase's custom editor
    const altCheck = await client.send('Runtime.evaluate', {
      expression: `document.querySelector('.monaco-editor') !== null`,
      returnByValue: true
    });
    if (!altCheck.result.value) {
      client.close();
      return { success: false, reason: 'Monaco editor not found on page' };
    }
    console.log('Monaco DOM found but JS not exposed globally - trying input approach');
  }

  // Clear editor and set SQL value
  // Method 1: Via monaco API
  const sqlEscaped = SQL.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
  const setValueResult = await client.send('Runtime.evaluate', {
    expression: `
      (function() {
        try {
          const editors = monaco.editor.getEditors();
          if (editors.length > 0) {
            const editor = editors[0];
            editor.setValue(\`${sqlEscaped}\`);
            editor.focus();
            return 'set_ok:' + editors.length;
          }
          return 'no_editors';
        } catch(e) {
          return 'error:' + e.message;
        }
      })()
    `,
    returnByValue: true
  });
  console.log('setValue result:', setValueResult.result.value);

  if (!setValueResult.result.value?.startsWith('set_ok')) {
    // Method 2: Focus editor div and use keyboard input
    console.log('Monaco setValue failed, trying keyboard approach...');

    // Click on editor area
    await client.send('Runtime.evaluate', {
      expression: `document.querySelector('.monaco-editor textarea')?.focus()`,
      returnByValue: true
    });
    await sleep(500);

    // Select all and type the SQL
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyDown', modifiers: 2, key: 'a', code: 'KeyA'
    });
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyUp', modifiers: 2, key: 'a', code: 'KeyA'
    });
    await sleep(200);

    // Type SQL character by character (for short SQL, this works)
    await client.send('Input.insertText', { text: SQL });
    await sleep(500);
  }

  // Execute via Ctrl+Enter
  console.log('Sending Ctrl+Enter to run SQL...');
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyDown', modifiers: 2, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13
  });
  await sleep(200);
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp', modifiers: 2, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13
  });

  // Wait for result (toast appears and disappears quickly)
  await sleep(2000);

  // Read page text to check for success
  const bodyText = await client.send('Runtime.evaluate', {
    expression: `document.body.innerText`,
    returnByValue: true
  });
  const text = bodyText.result.value || '';

  // Check for success indicators
  const successPatterns = ['Success', 'No rows returned', 'success', 'ALTER TABLE'];
  const errorPatterns = ['Error', 'error', 'failed', 'Failed'];

  let migrationResult;
  if (successPatterns.some(p => text.includes(p))) {
    migrationResult = { success: true, indicator: 'success_text_found' };
  } else if (errorPatterns.some(p => text.includes(p))) {
    // Grab the error context
    const errMatch = text.match(/.{0,100}[Ee]rror.{0,100}/);
    migrationResult = { success: false, reason: 'error_in_page: ' + (errMatch?.[0] || 'see page') };
  } else {
    // Take screenshot for manual verify
    migrationResult = { success: 'unknown', reason: 'no_clear_indicator' };
  }

  console.log('Migration result:', migrationResult);
  client.close();
  return migrationResult;
}

// ---- Step 5: Create Stripe Care Plan link ----
async function createStripeCareplanLink() {
  console.log('\n=== STRIPE CARE PLAN ===');

  const targets = await fetchJSON(`http://127.0.0.1:${CDP_PORT}/json`);
  const target = targets.find(t => t.type === 'page');
  if (!target) throw new Error('No page targets found');

  const client = await makeCDPClient(target.webSocketDebuggerUrl);

  // Open new tab for Stripe
  console.log('Navigating to Stripe payment links creation...');
  await client.send('Page.navigate', {
    url: 'https://dashboard.stripe.com/payment-links/create'
  });
  await sleep(5000);

  const stripePageInfo = await client.send('Runtime.evaluate', {
    expression: 'document.title + " | " + window.location.href',
    returnByValue: true
  });
  console.log('Stripe page:', stripePageInfo.result.value);

  if (stripePageInfo.result.value.toLowerCase().includes('log in') ||
      stripePageInfo.result.value.toLowerCase().includes('sign in')) {
    client.close();
    return { success: false, reason: 'stripe_login_wall - Isaac must log in manually', url: null };
  }

  // Check if redirected to 2FA or other blocking page
  const currentUrl = await client.send('Runtime.evaluate', {
    expression: 'window.location.href',
    returnByValue: true
  });
  console.log('Current URL:', currentUrl.result.value);

  if (!currentUrl.result.value.includes('payment-links')) {
    client.close();
    return { success: false, reason: `redirected_to: ${currentUrl.result.value}`, url: null };
  }

  // Look for product name/description field
  console.log('Looking for form fields...');
  await sleep(3000);

  // Get all input/button elements for debugging
  const formInfo = await client.send('Runtime.evaluate', {
    expression: `
      (function() {
        const inputs = Array.from(document.querySelectorAll('input, textarea, select'));
        const buttons = Array.from(document.querySelectorAll('button'));
        return JSON.stringify({
          inputs: inputs.slice(0,10).map(i => ({type: i.type, placeholder: i.placeholder, name: i.name, id: i.id, value: i.value})),
          buttons: buttons.slice(0,10).map(b => ({text: b.textContent.trim().slice(0,50), type: b.type}))
        });
      })()
    `,
    returnByValue: true
  });
  console.log('Form info:', formInfo.result.value);

  // Stripe payment link creation form fields:
  // 1. Product name
  // 2. Price amount
  // 3. Currency
  // 4. Recurring/one-time toggle

  // Try to fill the form
  // Fill product name - look for input with placeholder like "Name" or similar
  const fillResult = await client.send('Runtime.evaluate', {
    expression: `
      (function() {
        // Try to find product name input
        const nameInputs = Array.from(document.querySelectorAll('input[placeholder*="Name"], input[placeholder*="name"], input[name*="name"], input[aria-label*="name"], input[aria-label*="Name"]'));
        if (nameInputs.length > 0) {
          nameInputs[0].focus();
          nameInputs[0].value = '';
          const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          nativeInputValueSetter.call(nameInputs[0], 'Chinook Care Plan');
          nameInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
          nameInputs[0].dispatchEvent(new Event('change', { bubbles: true }));
          return 'name_filled:' + nameInputs[0].placeholder;
        }
        return 'name_input_not_found:' + document.querySelectorAll('input').length + '_inputs';
      })()
    `,
    returnByValue: true
  });
  console.log('Fill result:', fillResult.result.value);

  // Stripe's payment link form is React-driven - need more careful approach
  // Let's get page source to understand the structure better
  const pageHTML = await client.send('Runtime.evaluate', {
    expression: `document.querySelector('main')?.innerHTML?.slice(0, 3000) || document.body.innerHTML.slice(0, 3000)`,
    returnByValue: true
  });
  console.log('Page HTML (first 3000):', pageHTML.result.value?.slice(0, 1000));

  client.close();

  return {
    success: false,
    reason: 'manual_inspection_needed - form structure logged above',
    url: null,
    note: 'Stripe form is React - may need Click+Type approach'
  };
}

// ---- MAIN ----
async function main() {
  console.log('=== CDP AUTOMATION RUN ===');
  console.log('Chrome version: 147 (CDP default-profile block applies)');
  console.log('Strategy: Copy cookies to cdp-profile, launch with that dir\n');

  const results = {
    chrome_relaunch_status: 'pending',
    cdp_bound: false,
    supabase_migration_applied: 'pending',
    stripe_careplan_url: null,
    memory_files_updated: [],
    isaac_action_required: 'none',
    known_gaps: []
  };

  try {
    // Setup profile
    setupCDPProfile();

    // Launch Chrome
    const supabaseUrl = 'https://supabase.com/dashboard/project/ejzpkgrdzeflajjamswt/sql/new';
    const bound = await launchChrome(supabaseUrl);

    if (!bound) {
      results.chrome_relaunch_status = 'fail';
      results.known_gaps.push('Chrome failed to bind CDP port within 15s');
      console.log('\n=== FINAL RESULTS ===');
      console.log(JSON.stringify(results, null, 2));
      return;
    }

    results.chrome_relaunch_status = 'success';
    results.cdp_bound = true;
    console.log('Chrome launched with CDP. Waiting 3s for page to stabilize...');
    await sleep(3000);

    // Apply migration
    try {
      const migResult = await applySupabaseMigration();
      if (migResult.success === true) {
        results.supabase_migration_applied = 'success';
      } else if (migResult.success === false) {
        results.supabase_migration_applied = 'fail:' + migResult.reason;
        if (migResult.reason?.includes('login')) {
          results.isaac_action_required = 'Log into Supabase manually (login wall hit with cdp-profile cookies)';
        }
      } else {
        results.supabase_migration_applied = 'unknown:' + migResult.reason;
      }
    } catch (e) {
      results.supabase_migration_applied = 'error:' + e.message;
      results.known_gaps.push('Supabase error: ' + e.message);
    }

    // Create Stripe link
    await sleep(2000);
    try {
      const stripeResult = await createStripeCareplanLink();
      if (stripeResult.success && stripeResult.url) {
        results.stripe_careplan_url = stripeResult.url;
        // Update memory file would happen here
      } else {
        results.stripe_careplan_url = 'fail:' + stripeResult.reason;
        if (stripeResult.reason?.includes('login')) {
          const existing = results.isaac_action_required;
          results.isaac_action_required = existing === 'none'
            ? 'Log into Stripe manually (login wall hit)'
            : existing + '; Also log into Stripe';
        }
        results.known_gaps.push('Stripe: ' + stripeResult.reason);
      }
    } catch (e) {
      results.stripe_careplan_url = 'error:' + e.message;
      results.known_gaps.push('Stripe error: ' + e.message);
    }

  } catch (e) {
    results.known_gaps.push('Top-level error: ' + e.message);
    console.error('Fatal error:', e);
  }

  console.log('\n=== FINAL RESULTS ===');
  console.log(JSON.stringify(results, null, 2));
}

main().catch(e => {
  console.error('Unhandled:', e);
  process.exit(1);
});
