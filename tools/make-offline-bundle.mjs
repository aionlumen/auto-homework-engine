/* 打一个「完整离线包」：整个插件目录 + 一份 Node.js 压缩包。
 *
 * 用途：给没网/网络差的电脑用。对方解开这个 zip，里面就是可直接加载的插件目录；
 * 第一次点「运行」→ 双击 install-updater.cmd 时，安装器发现目录里已经有 Node 压缩包，
 * 就地解压，全程不联网。
 *
 * 用法：
 *   node tools/make-offline-bundle.mjs             # 输出到 dist/作业助手-<版本>-完整离线包.zip
 *   node tools/make-offline-bundle.mjs --out <路径>
 *   node tools/make-offline-bundle.mjs --no-node   # 不塞 Node（包很小，装的时候要联网）
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { formalSources, releaseFiles } from './release/formal-sources.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const NODE_VERSION = 'v24.21.0';
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x64';
const BUNDLE_NAME = `node-${NODE_VERSION}-win-${ARCH}.zip`;
const NODE_URL = `https://nodejs.org/download/release/${NODE_VERSION}/node-${NODE_VERSION}-win-${ARCH}.zip`;

const args = process.argv.slice(2);
const outArg = args.includes('--out') ? args[args.indexOf('--out') + 1] : '';
const withNode = !args.includes('--no-node');
const formal = formalSources(ROOT);

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const version = manifest.version;
const outPath = path.resolve(outArg || path.join(ROOT, 'dist', `作业助手-${version}-完整离线包.zip`));
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-offline-bundle-'));
const stageRoot = path.join(stage, `作业助手-${version}`);

const quote = value => `'${value.replace(/'/g, "''")}'`;
function compress(sourceDir, zipPath) {
  execFileSync('pwsh', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    `$ErrorActionPreference = 'Stop'; [IO.Compression.ZipFile]::CreateFromDirectory(${quote(sourceDir)}, ${quote(zipPath)}, 'Optimal', $true)`],
  { stdio: 'inherit' });
}

try {
  console.log('正在收集插件文件…');
  for (const file of releaseFiles(ROOT)) {
    const target = path.join(stageRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), target);
  }
  for (const [file, source] of formal) fs.writeFileSync(path.join(stageRoot, file), source, 'utf8');

  if (withNode) {
    const target = path.join(stageRoot, BUNDLE_NAME);
    const cached = path.join(ROOT, '.native-runtime', `${NODE_VERSION}-win-${ARCH}`, BUNDLE_NAME);
    if (fs.existsSync(cached)) {
      console.log('复用已有的 Node 压缩包：' + cached);
      fs.copyFileSync(cached, target);
    } else {
      const localNode = path.join(ROOT, '.native-runtime', `${NODE_VERSION}-win-${ARCH}`, 'node.exe');
      if (fs.existsSync(localNode)) {
        console.log('用本机 .native-runtime 里的 node.exe 打包（不打网络）…');
        const nodeStage = path.join(stage, `node-${NODE_VERSION}-win-${ARCH}`);
        fs.mkdirSync(nodeStage, { recursive: true });
        fs.copyFileSync(localNode, path.join(nodeStage, 'node.exe'));
        compress(nodeStage, target);
        fs.rmSync(nodeStage, { recursive: true, force: true });
      } else {
        console.log('正在下载 Node.js ' + NODE_VERSION + '（' + ARCH + '，约 36 MB）…');
        execFileSync('pwsh', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
          `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -Uri ${quote(NODE_URL)} -OutFile ${quote(target)}`],
        { stdio: 'inherit' });
        fs.mkdirSync(path.dirname(cached), { recursive: true });
        fs.copyFileSync(target, cached);
      }
    }
    console.log('Node 压缩包：' + (fs.statSync(target).size / 1048576).toFixed(1) + ' MB');
  } else {
    console.log('按要求不带 Node：安装时需要联网下载。');
  }

  console.log('正在压缩整包…');
  const outputStage = fs.mkdtempSync(path.join(path.dirname(outPath), '.hw-bundle-'));
  try {
    const candidate = path.join(outputStage, 'bundle.zip');
    compress(stageRoot, candidate);
    fs.renameSync(candidate, outPath);
  } finally {
    fs.rmSync(outputStage, { recursive: true, force: true });
  }
  const size = fs.statSync(outPath).size;
  console.log('\n完成：' + outPath);
  console.log('大小：' + (size / 1048576).toFixed(1) + ' MB');
  console.log('用法：把这个 zip 发给对方，解开后加载「作业助手-' + version + '」目录，' +
    '点设置页「运行」→ 双击里面的 install-updater.cmd' + (withNode ? '（不需要联网）' : ''));
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
