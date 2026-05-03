// Simulate exactly what 'claude mcp get' does: spawn the server, send initialize, wait for response
const { spawn } = require('child_process');

const child = spawn('node', ['C:/Users/isaac/.claude/multi-provider/subagent-mcp.mjs'], {
  stdio: ['pipe', 'pipe', 'pipe'],
  // Key: test from the user's home directory (where Claude Code likely runs from)
  cwd: 'C:\\Users\\isaac'
});

let stderr = '';
let stdout = '';
let exited = false;

child.stderr.on('data', d => {
  stderr += d.toString();
  console.error('STDERR chunk:', d.toString().substring(0, 500));
});

child.stdout.on('data', d => {
  stdout += d.toString();
});

child.on('error', e => {
  console.log('SPAWN ERROR:', e.message);
});

child.on('exit', (code, sig) => {
  exited = true;
  console.log('EXITED: code=' + code + ' signal=' + sig);
  if (stderr) console.log('STDERR:', stderr.substring(0, 1000));
});

// Wait 500ms for any immediate crash
setTimeout(() => {
  if (exited) {
    console.log('Server exited before we could send initialize');
    process.exit(1);
  }

  // Send initialize
  const initMsg = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "claude-code-health-check", version: "2.1.92" }
    }
  });

  const frame = 'Content-Length: ' + Buffer.byteLength(initMsg) + '\r\n\r\n' + initMsg;
  console.log('Sending initialize...');
  child.stdin.write(frame);

  // Wait for response
  setTimeout(() => {
    if (exited) {
      console.log('Server exited after initialize');
    } else if (stdout) {
      console.log('Got response! Length:', stdout.length);
      // Parse response
      try {
        const jsonStart = stdout.indexOf('{');
        const json = JSON.parse(stdout.slice(jsonStart));
        console.log('Server name:', json.result?.serverInfo?.name);
        console.log('Protocol:', json.result?.protocolVersion);
        console.log('SUCCESS');
      } catch (e) {
        console.log('Parse error:', e.message);
        console.log('Raw stdout:', stdout.substring(0, 500));
      }
    } else {
      console.log('No response after 3s - TIMEOUT');
    }
    child.kill();
    process.exit(0);
  }, 3000);
}, 500);
