import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [rootArg, transactionId, extensionId] = process.argv.slice(2);
const root = path.resolve(rootArg || '');
const runner = path.dirname(fileURLToPath(import.meta.url));
if (!process.send || path.dirname(runner) !== root || !/^\.update-runner-[\w-]+$/.test(path.basename(runner)) ||
    !/^[0-9a-f-]{36}$/i.test(transactionId || '') || !/^[a-p]{32}$/.test(extensionId || '')) process.exit(2);

const lock = path.join(root, '.update-runner-lock');
const stateFile = path.join(root, '.update-state.json');
const reply = result => new Promise((resolve, reject) => process.send(result, error => error ? reject(error) : resolve()));

function processExists(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

function removeEmptyLock() {
  try { fs.rmdirSync(lock); }
  catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
}

function acquireLock() {
  // 先在自己的目录写完整记录，再原子移入。标记文件名唯一，两个进程不能误删后来取得的锁。
  const claim = path.join(runner, 'claim');
  const marker = path.basename(runner) + '.json';
  fs.mkdirSync(claim);
  fs.writeFileSync(path.join(claim, marker), JSON.stringify({ pid: process.pid, extensionId, transactionId }));
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(claim, lock);
      return { marker };
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
    }
    try {
      const priorMarker = fs.readdirSync(lock)[0];
      if (priorMarker) {
        const priorPath = path.join(lock, priorMarker);
        const owner = JSON.parse(fs.readFileSync(priorPath, 'utf8'));
        if (processExists(owner.pid)) return { owner };
        fs.unlinkSync(priorPath);
      }
      removeEmptyLock();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error('暂时无法获取更新锁，请稍后重试');
}

let marker;
let started = false;
try {
  const claim = acquireLock();
  marker = claim.marker;
  if (claim.owner) {
    await reply(claim.owner.extensionId === extensionId
      ? { ok: true, started: true, transactionId: claim.owner.transactionId, phase: 'checking' }
      : { ok: false, error: '此安装目录已有另一浏览器正在更新' });
  } else {
    const updater = await import('./autoupdate.mjs');
    await reply({ ok: true, started: true, transactionId, phase: 'checking' });
    started = true;
    await updater.runUpdateTransaction({ root, transactionId, extensionId });
  }
} catch (error) {
  try {
    const message = String(error?.message || error);
    if (!started) await reply({ ok: false, error: '无法启动独立更新进程：' + message });
    else {
      const previous = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
      // 保留未完成事务的回滚信息，供下一轮恢复。
      if (!previous.transactionId || previous.transactionId === transactionId) {
        const state = { ...previous, ok: false, transactionId, extensionId, phase: previous.backup ? 'recovery_required' : 'failed', error: message };
        const temporary = path.join(runner, 'state.json');
        fs.writeFileSync(temporary, JSON.stringify(state, null, 2));
        fs.renameSync(temporary, stateFile);
      }
    }
  } catch { /* 未能写入状态时，由下一轮读取现有回滚记录。 */ }
} finally {
  if (marker) {
    fs.rmSync(path.join(lock, marker), { force: true });
    removeEmptyLock();
  }
  fs.rmSync(runner, { recursive: true, force: true });
}
