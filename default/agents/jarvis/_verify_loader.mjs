// Verify the actual loom config loader can parse our loom.config.json without crashing.
// This is the same module the ChannelDaemon imports — if loadLoomConfig() returns
// our shape and loadTelegramConfig() returns disabled, the daemon path is safe.
import { loadLoomConfig, loadTelegramConfig } from 'file:///C:/Users/isaac/loom/dist/channels/config.js';

const cfg = loadLoomConfig({ instanceId: 'default' });
console.log('loadLoomConfig() returned:', JSON.stringify(cfg, null, 2));

const tg = loadTelegramConfig({ instanceId: 'default' });
console.log('loadTelegramConfig() returned:', JSON.stringify(tg, null, 2));

if (!cfg.channels) { console.error('FAIL: no channels block'); process.exit(1); }
if (tg?.enabled !== false) { console.error('FAIL: telegram should be disabled'); process.exit(1); }
if (tg?.agent_routing?.['7949309437'] !== 'jarvis') { console.error('FAIL: routing not parsed'); process.exit(1); }

console.log('\nLOADER OK: config parses, telegram disabled, jarvis routing recognized');
