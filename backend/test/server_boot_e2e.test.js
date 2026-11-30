import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverPath = path.resolve(__dirname, '../src/server.js');

async function testRealServerBoot() {
  console.log('=== RUNNING REAL SERVER.JS SUBPROCESS BOOT TEST ===');
  
  const testPort = 5055;
  const child = spawn('node', [serverPath], {
    env: {
      ...process.env,
      PORT: String(testPort),
      NODE_ENV: 'development',
      AUTH_SECRET: 'test-secret-key-for-smoke-test-32char'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverStarted = false;
  let stdoutLogs = '';
  let stderrLogs = '';

  child.stdout.on('data', (chunk) => {
    stdoutLogs += chunk.toString();
  });

  child.stderr.on('data', (chunk) => {
    stderrLogs += chunk.toString();
  });

  try {
    // Wait for server to listen on testPort (poll /api/colleges up to 8s)
    const startTime = Date.now();
    let response = null;

    while (Date.now() - startTime < 8000) {
      try {
        const res = await fetch(`http://127.0.0.1:${testPort}/api/colleges`);
        if (res.status === 200) {
          response = res;
          serverStarted = true;
          break;
        }
      } catch {
        // Wait 200ms before retrying
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    if (!serverStarted) {
      throw new Error(`Server failed to boot within 8s.\nStdout:\n${stdoutLogs}\nStderr:\n${stderrLogs}`);
    }

    const data = await response.json();
    assert.ok(Array.isArray(data.colleges), 'Server must return colleges array on real boot');
    console.log(`✓ Real server.js booted successfully as a child process on port ${testPort}.`);
    console.log(`✓ GET /api/colleges responded with 200 OK (${data.colleges.length} colleges returned).`);
    console.log('=== REAL SERVER SUBPROCESS BOOT TEST PASSED ===');
  } finally {
    if (child.exitCode === null && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timeout = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
          resolve();
        }, 2000);
        child.on('exit', () => {
          clearTimeout(timeout);
          resolve();
        });
      });
    }
  }
}

testRealServerBoot()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Real Server Boot Test FAILED:', err);
    process.exit(1);
  });
