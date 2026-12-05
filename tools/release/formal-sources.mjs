import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const files = ['settings.html', 'options/options.js', 'content/homework/panel.js', 'content/course/task-follow.js', 'options/release-notes.js'];
const localBlock = /^[ \t]*(?:\/\* LOCAL_TASK_TEST_BEGIN \*\/|<!-- LOCAL_TASK_TEST_BEGIN -->)\r?\n[\s\S]*?^[ \t]*(?:\/\* LOCAL_TASK_TEST_END \*\/|<!-- LOCAL_TASK_TEST_END -->)\r?\n/gm;
const localCode = /LOCAL_TASK_TEST_|taskTestMode|tasktest|holdForTest|\btestMode\b|测试模式/;
const extensionRoots = new Set(['manifest.json', 'settings.html', 'settings.js']);
const githubRoots = new Set([
  '.gitattributes', '.gitignore', 'LICENSE', 'PRIVACY.md', 'README.md', 'package.json',
  'install-updater.cmd', 'repair-updater.cmd',
]);
const tooling = new Set([
  'autoupdate.mjs', 'build-font-map.mjs', 'cdp-eval.mjs', 'gen-icons.mjs', 'generate-updater-bootstrap.mjs',
  'install-native-host.mjs', 'make-edge-store-bundle.mjs', 'make-offline-bundle.mjs', 'native-host-install-core.mjs',
  'native-host.mjs', 'run-tests.mjs', 'serve-audit-fixtures.mjs', 'transaction-runner.mjs', 'updater-bootstrap.cmd',
  'updater-bootstrap.ps1', 'updater-network.mjs', 'updater-setup-core.mjs', 'watch.mjs',
  'release/browser-fixture.js', 'release/browser-regression.mjs', 'release/build-package.py',
  'release/ego-regression.mjs', 'release/formal-sources.mjs', 'release/push.mjs',
]);

export function releaseFiles(root, { edge = false } = {}) {
  const collect = (directory, rel, accepts) => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (!/^[\w.-]+$/.test(entry.name) || entry.name.startsWith('.')) return [];
    const file = `${rel}/${entry.name}`;
    if (entry.isDirectory()) return collect(path.join(directory, entry.name), file, accepts);
    return entry.isFile() && accepts(file) ? [file] : [];
  });
  const rules = {
    background: /^background\/[\w/-]+\.js$/,
    content: /^content\/(?:[\w/-]+\.js|homework\/fonts\/(?:glyph-map\.json|NOTICE\.txt|Apache-2\.0\.txt))$/,
    icons: /^icons\/icon\d+\.png$/,
    options: /^options\/[\w/-]+\.(?:js|html)$/,
    _locales: /^_locales\/[a-zA-Z_]+\/messages\.json$/,
  };
  const paths = readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const name = entry.name;
    if (entry.isFile() && (extensionRoots.has(name) || (!edge && githubRoots.has(name)))) return [name];
    if (!entry.isDirectory()) return [];
    if (Object.hasOwn(rules, name)) return collect(path.join(root, name), name, file => rules[name].test(file));
    if (edge || name !== 'tools') return [];
    return collect(path.join(root, name), name, file => tooling.has(file.slice(6)) || /^tools\/test-[\w-]+\.mjs$/.test(file));
  });
  return paths.sort();
}

export function formalSources(root) {
  return new Map(files.map(file => {
    const source = readFileSync(path.join(root, file), 'utf8').replace(localBlock, '');
    if (localCode.test(source)) throw new Error(`正式版仍包含本地任务测试模式：${file}`);
    return [file, source];
  }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  process.stdout.write(JSON.stringify({ files: releaseFiles(root), formal: Object.fromEntries(formalSources(root)) }));
}
