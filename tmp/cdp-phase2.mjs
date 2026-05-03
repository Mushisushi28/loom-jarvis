/**
 * CDP Phase 2 - Chrome is already bound on localhost:9222
 * Supabase hit login wall -> will check state, then do Stripe
 * Uses localhost (not 127.0.0.1) - required for Chrome 147+
 */

import { createRequire } from 'module';
import { setTimeout as sleep } from 'timers/promises';

const require = createRequire(import.meta.url);

let WebSocket;
const wsPaths = [
  'C:\\Users\\isaac\\AppData\\Roaming\\npm\\node_modules\\@bitwarden\\cli\\node_modules\\ws',
  'C:\\Users\\isaac\\AppData\\Roaming\\npm\\node_modules\\@browserbasehq\\stagehand\\node_modules\\ws',
];
for (const p of wsPaths) {
  try { WebSocket = require(p); break; } catch (e) {}
}
if (!WebSocket) throw new Error('ws not found');

const CDP_HOST = 'localhost';
const CDP_PORT = 9222;

async function fetchJSON(path) {
  const http = require('http');
  return new Promise((resolve, reject) => {
    http.get({ host: CDP_HOST, port: CDP_PORT, path }, (res) => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch(e) { reject(e); } });
    }).on('error', reject);
  });
}

function makeCDPClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let cmdId = 0;
    const pending = new Map();
    const events = new Map();

    ws.on('open', () => resolve(client));
    ws.on('error', reject);
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method && events.has(msg.method)) {
        events.get(msg.method)(msg.params);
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
      on(event, fn) { events.set(event, fn); },
      close() { ws.close(); }
    };
  });
}

async function eval_(client, expression) {
  const r = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  });
  return r?.result?.value;
}

async function navigateAndWait(client, url, waitMs = 5000) {
  await client.send('Page.navigate', { url });
  await sleep(waitMs);
  return eval_(client, 'window.location.href');
}

// ---- SUPABASE ----
async function handleSupabase() {
  console.log('\n=== SUPABASE PHASE ===');
  const targets = await fetchJSON('/json');
  const target = targets.find(t => t.type === 'page' && t.url.includes('supabase.com'));

  if (!target) {
    console.log('No Supabase tab found. Creating one...');
    // Use browser target to open new tab
    const version = await fetchJSON('/json/version');
    const browserClient = await makeCDPClient(version.webSocketDebuggerUrl);
    await browserClient.send('Target.createTarget', {
      url: 'https://supabase.com/dashboard/project/ejzpkgrdzeflajjamswt/sql/new'
    });
    browserClient.close();
    await sleep(4000);
    const targets2 = await fetchJSON('/json');
    const t = targets2.find(t => t.type === 'page' && t.url.includes('supabase.com'));
    if (!t) return { success: false, reason: 'no_supabase_tab_created' };
    return doSupabaseMigration(t);
  }

  return doSupabaseMigration(target);
}

async function doSupabaseMigration(target) {
  console.log('Connecting to target:', target.id, target.url.slice(0, 80));
  const client = await makeCDPClient(target.webSocketDebuggerUrl);

  const currentUrl = await eval_(client, 'window.location.href');
  const pageTitle = await eval_(client, 'document.title');
  console.log('Current URL:', currentUrl);
  console.log('Page title:', pageTitle);

  // Check for login wall
  if (currentUrl?.includes('sign-in') || currentUrl?.includes('login') ||
      pageTitle?.toLowerCase().includes('sign in')) {
    console.log('LOGIN WALL DETECTED on Supabase');
    client.close();
    return {
      success: false,
      reason: 'supabase_login_wall: cookies from cdp-profile not valid. Isaac must log in manually OR we need to use Default profile (which Chrome 147 blocks for CDP)',
      action_required: 'Isaac must manually log into Supabase in the CDP Chrome window and then re-run, OR we apply migration via Supabase API instead'
    };
  }

  // Already logged in - navigate to SQL editor if not there
  if (!currentUrl?.includes('/sql/')) {
    console.log('Navigating to SQL editor...');
    await navigateAndWait(client, 'https://supabase.com/dashboard/project/ejzpkgrdzeflajjamswt/sql/new', 5000);
  }

  // Wait for Monaco
  console.log('Waiting for Monaco editor...');
  let monacoReady = false;
  for (let i = 0; i < 15; i++) {
    await sleep(2000);
    const ready = await eval_(client, `
      typeof monaco !== 'undefined' && monaco.editor.getEditors().length > 0
    `);
    if (ready) { monacoReady = true; console.log('Monaco ready'); break; }
    console.log('Waiting... attempt', i+1);
  }

  if (!monacoReady) {
    const domReady = await eval_(client, `document.querySelector('.monaco-editor') !== null`);
    console.log('Monaco DOM present:', domReady);
    if (!domReady) {
      client.close();
      return { success: false, reason: 'monaco_not_found - page may not be SQL editor' };
    }
  }

  const SQL = `ALTER TABLE leads\n  ADD COLUMN IF NOT EXISTS last_call_at timestamptz,\n  ADD COLUMN IF NOT EXISTS best_call_disposition text;`;

  // Set value via Monaco API
  const setResult = await eval_(client, `
    (function() {
      try {
        const editors = monaco.editor.getEditors();
        if (!editors || editors.length === 0) return 'no_editors';
        editors[0].setValue(${JSON.stringify(SQL)});
        editors[0].focus();
        return 'ok:' + editors.length;
      } catch(e) { return 'err:' + e.message; }
    })()
  `);
  console.log('setValue:', setResult);

  if (!setResult?.startsWith('ok')) {
    // Fallback: use Input.insertText after focusing textarea
    console.log('Trying textarea focus + insertText fallback...');
    await eval_(client, `
      const ta = document.querySelector('.monaco-editor textarea');
      if (ta) { ta.focus(); ta.select(); }
    `);
    await sleep(300);
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 8, key: 'a', code: 'KeyA' });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 8, key: 'a', code: 'KeyA' });
    await sleep(200);
    await client.send('Input.insertText', { text: SQL });
    await sleep(500);
  }

  // Run with Ctrl+Enter
  console.log('Running SQL via Ctrl+Enter...');
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyDown', modifiers: 2, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13
  });
  await sleep(100);
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp', modifiers: 2, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13
  });

  // Read result quickly (toast is ephemeral)
  await sleep(1500);
  const bodyText = await eval_(client, 'document.body.innerText');
  console.log('Body snippet (last 500):', bodyText?.slice(-500));

  // Check result indicators
  const hasSuccess = bodyText?.toLowerCase().includes('success') ||
                     bodyText?.includes('No rows returned') ||
                     bodyText?.includes('ALTER TABLE');
  const hasError = bodyText?.toLowerCase().includes('already exists') ||
                   bodyText?.toLowerCase().includes('column') && bodyText?.toLowerCase().includes('error');

  client.close();

  if (hasSuccess) return { success: true, indicator: 'success_text' };
  if (hasError && bodyText?.includes('already exists')) return { success: true, indicator: 'already_exists - migration was previously applied' };
  return { success: 'unknown', body_snippet: bodyText?.slice(-300) };
}

// ---- STRIPE ----
async function handleStripe() {
  console.log('\n=== STRIPE PHASE ===');

  // Open new Stripe tab via browser CDP
  const version = await fetchJSON('/json/version');
  const browserClient = await makeCDPClient(version.webSocketDebuggerUrl);

  const createResult = await browserClient.send('Target.createTarget', {
    url: 'https://dashboard.stripe.com/payment-links/create'
  });
  const stripeTargetId = createResult.targetId;
  console.log('Created Stripe tab:', stripeTargetId);
  browserClient.close();

  await sleep(5000);

  // Connect to the new tab
  const targets = await fetchJSON('/json');
  const stripeTarget = targets.find(t => t.id === stripeTargetId || (t.type === 'page' && t.url.includes('stripe.com/payment-links')));

  if (!stripeTarget) {
    console.log('Stripe tab not found in targets. Tabs:', targets.map(t => t.url.slice(0, 60)));
    return { success: false, reason: 'stripe_tab_not_found', url: null };
  }

  console.log('Stripe tab URL:', stripeTarget.url);
  const client = await makeCDPClient(stripeTarget.webSocketDebuggerUrl);

  const stripeUrl = await eval_(client, 'window.location.href');
  const stripeTitle = await eval_(client, 'document.title');
  console.log('Stripe URL:', stripeUrl);
  console.log('Stripe title:', stripeTitle);

  if (stripeUrl?.includes('login') || stripeUrl?.includes('signin') || stripeTitle?.toLowerCase().includes('log in')) {
    client.close();
    return { success: false, reason: 'stripe_login_wall', url: null };
  }

  // Wait for Stripe form to load
  await sleep(3000);

  // Inspect page structure
  const pageInfo = await eval_(client, `
    JSON.stringify({
      url: window.location.href,
      title: document.title,
      h1s: Array.from(document.querySelectorAll('h1,h2')).slice(0,5).map(e => e.textContent.trim()),
      inputs: Array.from(document.querySelectorAll('input,textarea')).slice(0,15).map(i => ({
        type: i.type, name: i.name, placeholder: i.placeholder, id: i.id, 'aria-label': i.getAttribute('aria-label')
      })),
      buttons: Array.from(document.querySelectorAll('button')).slice(0,10).map(b => b.textContent.trim().slice(0,40))
    })
  `);
  console.log('Stripe page info:', pageInfo);

  const info = JSON.parse(pageInfo || '{}');

  if (stripeUrl?.includes('/create') || stripeUrl?.includes('payment-links')) {
    // Try to fill the form
    // Step 1: Add product - Stripe payment link form typically starts with adding a product
    // Look for "Add product" button or product name field
    const hasAddProduct = info.buttons?.some(b => b.toLowerCase().includes('add product') || b.toLowerCase().includes('product'));
    console.log('Has add product button:', hasAddProduct);

    // Click "Add product" if present
    const clickResult = await eval_(client, `
      (function() {
        const btns = Array.from(document.querySelectorAll('button'));
        const addProductBtn = btns.find(b => b.textContent.toLowerCase().includes('add product') || b.textContent.toLowerCase().includes('add a product'));
        if (addProductBtn) {
          addProductBtn.click();
          return 'clicked_add_product';
        }

        // Try finding product name input directly
        const nameInput = document.querySelector('input[name="name"], input[placeholder*="name"], input[placeholder*="Name"], input[id*="name"]');
        if (nameInput) {
          nameInput.focus();
          return 'found_name_input:' + (nameInput.placeholder || nameInput.name || nameInput.id);
        }

        return 'no_product_button_or_input_found';
      })()
    `);
    console.log('Click result:', clickResult);
    await sleep(2000);

    // Try to fill product name after potential dialog opens
    const fillResult = await eval_(client, `
      (function() {
        // React input setter
        function setReactInput(el, value) {
          const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          nativeSetter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Find product name input - Stripe uses various patterns
        const candidates = [
          document.querySelector('input[name="name"]'),
          document.querySelector('input[placeholder*="Name"]'),
          document.querySelector('input[placeholder*="name"]'),
          document.querySelector('[data-testid*="name"] input'),
          document.querySelector('input[aria-label*="name"]'),
          document.querySelector('input[aria-label*="Name"]'),
        ].filter(Boolean);

        if (candidates.length === 0) {
          // Get all visible inputs
          const allInputs = Array.from(document.querySelectorAll('input:not([type=hidden])'));
          return 'no_match:all_inputs=' + JSON.stringify(allInputs.map(i => ({type:i.type,name:i.name,placeholder:i.placeholder,id:i.id})).slice(0,10));
        }

        const nameInput = candidates[0];
        nameInput.focus();
        setReactInput(nameInput, 'Chinook Care Plan');
        return 'name_filled:' + nameInput.placeholder + '/' + nameInput.name;
      })()
    `);
    console.log('Fill result:', fillResult);
    await sleep(1000);

    // Fill price amount
    const priceResult = await eval_(client, `
      (function() {
        function setReactInput(el, value) {
          const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          nativeSetter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Look for amount/price input
        const priceInput = document.querySelector('input[name="amount"], input[name="price"], input[placeholder*="0.00"], input[placeholder*="Amount"], input[type="number"]');
        if (!priceInput) return 'no_price_input';

        priceInput.focus();
        setReactInput(priceInput, '99');
        return 'price_filled';
      })()
    `);
    console.log('Price result:', priceResult);

    // Get updated page state
    const updatedInfo = await eval_(client, `
      JSON.stringify({
        url: window.location.href,
        buttons: Array.from(document.querySelectorAll('button')).slice(0,15).map(b => b.textContent.trim().slice(0,60)),
        selects: Array.from(document.querySelectorAll('select')).slice(0,5).map(s => ({name: s.name, value: s.value, options: Array.from(s.options).map(o => o.text)}))
      })
    `);
    console.log('Updated page state:', updatedInfo);
  }

  // Take a final snapshot of what we accomplished
  const finalState = await eval_(client, `
    JSON.stringify({
      url: window.location.href,
      title: document.title,
      bodyText: document.body.innerText.slice(0, 500)
    })
  `);
  console.log('Final Stripe state:', finalState);

  client.close();
  return {
    success: 'partial',
    reason: 'form_interaction_attempted - check logs for fill results',
    url: null
  };
}

// ---- MAIN ----
async function main() {
  console.log('=== CDP PHASE 2 - Chrome already bound on localhost:9222 ===\n');

  const results = {
    chrome_relaunch_status: 'already_running',
    cdp_bound: true,
    supabase_migration_applied: 'pending',
    stripe_careplan_url: null,
    memory_files_updated: [],
    isaac_action_required: 'none',
    known_gaps: []
  };

  // Supabase
  try {
    const sub = await handleSupabase();
    if (sub.success === true) {
      results.supabase_migration_applied = 'success';
    } else if (sub.success === false) {
      results.supabase_migration_applied = 'fail';
      results.known_gaps.push('Supabase: ' + sub.reason);
      if (sub.reason?.includes('login_wall')) {
        results.isaac_action_required = 'Log into Supabase in the CDP Chrome window (cdp-profile cookies did not carry session)';
      }
    } else {
      results.supabase_migration_applied = 'unknown:' + (sub.body_snippet || '');
    }
  } catch (e) {
    results.supabase_migration_applied = 'error:' + e.message;
    results.known_gaps.push(e.message);
  }

  // Stripe
  try {
    const stripe = await handleStripe();
    if (stripe.url) {
      results.stripe_careplan_url = stripe.url;
    } else {
      results.stripe_careplan_url = 'fail:' + stripe.reason;
      if (stripe.reason?.includes('login')) {
        const cur = results.isaac_action_required;
        results.isaac_action_required = cur === 'none'
          ? 'Log into Stripe in CDP Chrome window'
          : cur + '; Also log into Stripe in CDP window';
      }
      results.known_gaps.push('Stripe: ' + stripe.reason);
    }
  } catch (e) {
    results.stripe_careplan_url = 'error:' + e.message;
    results.known_gaps.push('Stripe error: ' + e.message);
  }

  console.log('\n=== FINAL RESULTS ===');
  console.log(JSON.stringify(results, null, 2));
}

main().catch(e => {
  console.error('Fatal:', e);
  process.exit(1);
});
