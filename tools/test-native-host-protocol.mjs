import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const source = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-native-host-'));
const tools = path.join(root, 'tools');
fs.mkdirSync(tools);
fs.copyFileSync(path.join(source, 'native-host.mjs'), path.join(tools, 'native-host.mjs'));
fs.copyFileSync(path.join(source, 'updater-network.mjs'), path.join(tools, 'updater-network.mjs'));
fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ version: '0.6.3' }));
const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const transactionId = '12345678-1234-4234-8234-123456789abc';
const stateFile = path.join(root, '.update-state.json');
fs.writeFileSync(stateFile, JSON.stringify({
  ok: true, transactionId, extensionId, latest: '0.6.3', revision: 'a'.repeat(40),
  phase: 'awaiting_health', settingsReady: false,
}));

function frameOf(message) {
  const body = Buffer.from(JSON.stringify(message));
  const frame = Buffer.alloc(4 + body.length);
  frame.writeUInt32LE(body.length, 0);
  body.copy(frame, 4);
  return frame;
}
const hostArgs = callerId => [path.join(tools, 'native-host.mjs'), `chrome-extension://${callerId}/`];
function invoke(message, callerId = extensionId) {
  const result = spawnSync(process.execPath, hostArgs(callerId), { input: frameOf(message), encoding: null, timeout: 5000 });
  assert.equal(result.status, 0, result.stderr?.toString());
  return decode(result.stdout);
}
function decode(output) {
  const size = output.readUInt32LE(0);
  return JSON.parse(output.subarray(4, size + 4).toString('utf8'));
}
function start(id, callerId = extensionId) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, hostArgs(callerId), { stdio: ['pipe', 'pipe', 'inherit'] });
    const output = [];
    child.on('error', reject);
    child.stdout.on('data', chunk => output.push(chunk));
    child.on('close', code => {
      try { assert.equal(code, 0); resolve(decode(Buffer.concat(output))); }
      catch (error) { reject(error); }
    });
    child.stdin.end(frameOf({ type: 'run_update', transactionId: id, extensionId: callerId }));
  });
}
async function until(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('未收到模拟更新状态');
}

try {
  const ping = invoke({ type: 'ping' });
  assert.equal(ping.ok, true);
  assert.equal(ping.pong, true);
  assert.equal(fs.realpathSync.native(ping.root), fs.realpathSync.native(root));
  assert.equal(ping.manifestVersion, '0.6.3');
  assert.equal(ping.extensionId, extensionId);

  assert.equal(invoke({ type: 'update_status', transactionId, extensionId: 'p'.repeat(32) }).ok, false);
  assert.equal(invoke({ type: 'confirm_update', transactionId, extensionId, targetVersion: '0.6.2', revision: 'a'.repeat(40), settingsReady: true }).ok, false);
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).phase, 'awaiting_health');
  assert.equal(invoke({ type: 'update_status', transactionId, extensionId }).state.transactionId, transactionId);

  const ack = invoke({ type: 'confirm_update', transactionId, extensionId, targetVersion: '0.6.3', revision: 'a'.repeat(40), settingsReady: true });
  assert.equal(ack.accepted, true);
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).phase, 'confirmed');
  assert.equal(invoke({ type: 'ping' }, 'p'.repeat(32)).extensionId, 'p'.repeat(32));
  assert.equal(invoke({ type: 'update_status', transactionId, extensionId }, 'p'.repeat(32)).ok, false);
  console.log('native-host ping, target-root, transaction, version, revision, and caller checks PASS');

  fs.copyFileSync(path.join(source, 'transaction-runner.mjs'), path.join(tools, 'transaction-runner.mjs'));
  fs.writeFileSync(path.join(tools, 'autoupdate.mjs'), `
    import fs from 'node:fs';
    import path from 'node:path';
    export async function runUpdateTransaction({ root, transactionId, extensionId }) {
      const flag = path.join(root, 'release-mock');
      const state = phase => fs.writeFileSync(path.join(root, '.update-state.json'), JSON.stringify({ transactionId, extensionId, phase }));
      fs.appendFileSync(path.join(root, 'mock-starts'), transactionId + '\\n');
      state('downloading');
      for (let attempt = 0; attempt < 300 && !fs.existsSync(flag); attempt++) await new Promise(resolve => setTimeout(resolve, 25));
      const action = fs.existsSync(flag) && fs.readFileSync(flag, 'utf8');
      fs.rmSync(flag, { force: true });
      if (action === 'crash') process.exit(17);
      state('complete');
    }
  `);
  const ids = ['12345678-1234-4234-8234-123456789001', '12345678-1234-4234-8234-123456789002', '12345678-1234-4234-8234-123456789003'];
  const lock = path.join(root, '.update-runner-lock');
  const starts = path.join(root, 'mock-starts');
  const release = path.join(root, 'release-mock');
  const [a, b] = await Promise.all([start(ids[0]), start(ids[1])]);
  assert.equal(a.started, true);
  assert.equal(b.started, true);
  assert.equal(a.transactionId, b.transactionId);
  assert.ok(ids.slice(0, 2).includes(a.transactionId));
  await until(() => fs.existsSync(starts));
  assert.equal(fs.readFileSync(starts, 'utf8'), a.transactionId + '\n');
  assert.equal((await start(ids[2], 'p'.repeat(32))).ok, false);
  fs.writeFileSync(release, 'crash');
  const marker = path.join(lock, fs.readdirSync(lock)[0]);
  const { pid } = JSON.parse(fs.readFileSync(marker, 'utf8'));
  await until(() => {
    try { process.kill(pid, 0); return false; }
    catch (error) { if (error.code === 'ESRCH') return true; throw error; }
  });
  assert.ok(fs.existsSync(marker));
  const retried = await start(ids[2]);
  assert.equal(retried.transactionId, ids[2]);
  fs.writeFileSync(release, 'complete');
  await until(() => !fs.existsSync(lock));
  assert.equal(fs.readFileSync(starts, 'utf8'), `${a.transactionId}\n${ids[2]}\n`);
  assert.equal(invoke({ type: 'update_status', transactionId: ids[2], extensionId }).state.phase, 'complete');
  console.log('native-host parallel ownership and abandoned lock recovery PASS');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
