import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-fusion-fire';
const DB_PORT = 9000;

function findDatabaseEmulatorJar() {
  const cacheDir = path.join(os.homedir(), '.cache', 'firebase', 'emulators');
  if (!fs.existsSync(cacheDir)) return null;
  const files = fs
    .readdirSync(cacheDir)
    .filter((f) => f.startsWith('firebase-database-emulator') && f.endsWith('.jar'))
    .sort();
  return files.length > 0 ? path.join(cacheDir, files[files.length - 1]) : null;
}

async function waitForEndpoint(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {
      // Wait for socket
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timeout waiting for endpoint: ${url}`);
}

async function main() {
  const dbJar = findDatabaseEmulatorJar();
  if (!dbJar) {
    throw new Error('Firebase Database Emulator JAR not found. Run "firebase setup:emulators:database" first.');
  }

  const dbProc = spawn(
    'java',
    ['-jar', dbJar, '--host', '127.0.0.1', '--port', String(DB_PORT)],
    { cwd: rootDir, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  dbProc.stderr.on('data', (d) => process.stderr.write(`[db] ${d}`));

  const cleanup = () => {
    if (process.platform === 'win32' && dbProc.pid) {
      spawn('taskkill', ['/pid', String(dbProc.pid), '/f', '/t'], { stdio: 'ignore' });
    } else {
      dbProc.kill('SIGTERM');
    }
  };

  try {
    await waitForEndpoint(`http://127.0.0.1:${DB_PORT}/.json`);

    const rulesJson = fs.readFileSync(path.join(rootDir, 'firebase', 'database.rules.json'), 'utf8');
    const rulesRes = await fetch(
      `http://127.0.0.1:${DB_PORT}/.settings/rules.json?ns=${PROJECT_ID}-default-rtdb`,
      {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer owner',
          'Content-Type': 'application/json'
        },
        body: rulesJson
      }
    );
    if (!rulesRes.ok) {
      throw new Error(`Failed to upload RTDB rules: ${rulesRes.status} ${await rulesRes.text()}`);
    }
    console.log('[emulator-runner] RTDB ready and rules loaded. Running integration tests...');

    const exitCode = await new Promise((resolve) => {
      const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
      const normalizedAuthHost = authHost.replace(/^localhost:/, '127.0.0.1:');
      const testProc = spawn(
        process.execPath,
        ['tests/emulator/system.test.js'],
        {
          cwd: rootDir,
          stdio: 'inherit',
          env: {
            ...process.env,
            GCLOUD_PROJECT: PROJECT_ID,
            FIREBASE_PROJECT_ID: PROJECT_ID,
            FIREBASE_AUTH_EMULATOR_HOST: normalizedAuthHost,
            FIREBASE_DATABASE_EMULATOR_HOST: `127.0.0.1:${DB_PORT}`,
            FIREBASE_DATABASE_URL: `https://${PROJECT_ID}-default-rtdb.firebaseio.com`
          }
        }
      );
      testProc.on('close', (code) => resolve(code ?? 1));
    });

    process.exitCode = exitCode;
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error('[EMULATOR RUNNER ERROR]', err?.message || err);
  process.exit(1);
});
